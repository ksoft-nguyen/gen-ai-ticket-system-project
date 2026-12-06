import asyncio
import json
import signal
from typing import cast

import aio_pika
from aio_pika.abc import AbstractIncomingMessage

from app.config.settings import Settings
from app.legacy.business_api_client import BusinessClient
from app.legacy.triage_documents import render
from app.legacy.triage_graph import MockGraphClassifier
from app.legacy.triage_run_repository import RunRepository
from app.legacy.triage_service import TriageInput, TriageService
from app.schemas.legacy_triage_schemas import AiResult, Command, TriageResult
from app.workers.health_server import start_health_server


async def main() -> None:
    cfg = Settings()
    database_url, rabbitmq_url, service_token = cfg.require_legacy_dependencies()
    runs = RunRepository(database_url)
    await runs.ready()
    client = BusinessClient(cfg.business_api_url, service_token)
    triage = TriageService(MockGraphClassifier())
    stop = asyncio.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        asyncio.get_running_loop().add_signal_handler(sig, stop.set)
    connection = await aio_pika.connect_robust(rabbitmq_url)
    channel = await connection.channel(publisher_confirms=True)
    await channel.set_qos(prefetch_count=cfg.worker_prefetch)
    exchange = await channel.declare_exchange("devflow.commands", "topic", durable=True)
    dead = await channel.declare_exchange("devflow.dead", "topic", durable=True)
    dlq = await channel.declare_queue(
        "devflow.dead.q",
        durable=True,
        arguments={"x-queue-type": "quorum"},
    )
    await dlq.bind(dead, "#")
    queue = await channel.declare_queue(
        "ai.triage.q",
        durable=True,
        arguments={
            "x-queue-type": "quorum",
            "x-dead-letter-exchange": "devflow.dead",
            "x-delivery-limit": 5,
        },
    )
    await queue.bind(exchange, "ai.triage.requested.v1")

    async def handle(message: AbstractIncomingMessage) -> None:
        try:
            command = Command.model_validate_json(message.body)
            if command.event_type != "ai.triage.requested.v1":
                raise ValueError("Unexpected command type")
            for retry in range(3):
                try:
                    # Revalidate scope even for a durable replay.
                    context = await client.context(command)
                    result = await runs.get(command.step_attempt_id)
                    if result is None:
                        proposal = triage.execute(
                            TriageInput(
                                context.title,
                                context.description,
                                context.category,
                            )
                        )
                        structured = TriageResult.model_validate(
                            {
                                "category": proposal.category,
                                "impact": proposal.impact,
                                "urgency": proposal.urgency,
                                "summary": proposal.summary,
                                "missing_fields": list(proposal.missing_fields),
                                "evidence_refs": list(proposal.evidence_refs),
                            }
                        )
                        result = AiResult(
                            contract_version="ai-result.v1",
                            prompt_version="triage-prompt@1",
                            model_id="mock-classifier-v1",
                            tenant_id=context.tenant_id,
                            project_id=context.project_id,
                            ticket_id=context.ticket_id,
                            workflow_instance_id=context.workflow_instance_id,
                            step_attempt_id=context.step_attempt_id,
                            correlation_id=context.correlation_id,
                            result=structured,
                            documents=render(context, structured),
                        )
                        result = await runs.save(command.step_attempt_id, result)
                    await client.send_result(result)
                    break
                except Exception:
                    if retry == 2:
                        raise
                    await asyncio.sleep(0.5 * 2**retry)
            await message.ack()
            print(
                json.dumps(
                    {
                        "service": "ai-worker",
                        "event": "result_saved",
                        "correlation_id": command.correlation_id,
                        "step_attempt_id": command.step_attempt_id,
                    }
                ),
                flush=True,
            )
        except Exception:
            # Sanitized diagnostics; payloads and credentials stay out of logs.
            print(json.dumps({"service": "ai-worker", "event": "dead_lettered"}), flush=True)
            await message.reject(requeue=False)

    # Explicitly track callbacks so SIGTERM drains in-flight bounded work before closing.
    tasks: set[asyncio.Task[None]] = set()

    async def tracked(message: AbstractIncomingMessage) -> None:
        task = cast(asyncio.Task[None], asyncio.current_task())
        tasks.add(task)
        try:
            await handle(message)
        finally:
            tasks.discard(task)

    async def ready() -> None:
        if connection.is_closed or not connection.connected.is_set():
            raise RuntimeError("Broker unavailable")
        await runs.ready()

    health = await start_health_server(ready)
    tag = await queue.consume(tracked, no_ack=False)
    try:
        await stop.wait()
    finally:
        health.close()
        await health.wait_closed()
        await queue.cancel(tag)
        if tasks:
            await asyncio.gather(*tasks)
        await client.close()
        await connection.close()


if __name__ == "__main__":
    asyncio.run(main())
