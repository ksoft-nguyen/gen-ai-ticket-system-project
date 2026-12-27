import asyncio
import json
import signal
from typing import Any

import aio_pika
from aio_pika.abc import AbstractIncomingMessage

from app.config.settings import MvpSettings, Settings
from app.schemas.workflow_schemas import AiFailure
from app.sdlc.workflow_factory import build_sdlc
from app.workers.health_server import start_health_server


async def main() -> None:
    cfg = Settings()
    mvp = MvpSettings()
    database, broker_url, token = cfg.require_legacy_dependencies()
    runner = build_sdlc(
        database_url=database, business_url=cfg.business_api_url, token=token, cfg=mvp
    )
    await runner.store.ready()
    connection = await aio_pika.connect_robust(broker_url)
    channel = await connection.channel(publisher_confirms=True, on_return_raises=True)
    await channel.set_qos(prefetch_count=mvp.max_concurrency)
    exchange = await channel.declare_exchange("devflow.commands", "topic", durable=True)
    dead = await channel.declare_exchange("devflow.dead", "topic", durable=True)
    dlq = await channel.declare_queue(
        "devflow.dead.q", durable=True, arguments={"x-queue-type": "quorum"}
    )
    await dlq.bind(dead, "#")
    queue = await channel.declare_queue(
        "ai.step.q",
        durable=True,
        arguments={
            "x-queue-type": "quorum",
            "x-dead-letter-exchange": "devflow.dead",
            "x-delivery-limit": 5,
        },
    )
    await queue.bind(exchange, "workflow.step.requested.v2")
    retry_queue = await channel.declare_queue(
        "ai.step.retry.q",
        durable=True,
        arguments={
            "x-queue-type": "quorum",
            "x-message-ttl": 5000,
            "x-dead-letter-exchange": "devflow.commands",
            "x-dead-letter-routing-key": "workflow.step.requested.v2",
        },
    )
    await retry_queue.bind(exchange, "ai.step.retry.v2")
    stop = asyncio.Event()
    active: set[asyncio.Task[None]] = set()
    for sig in [signal.SIGINT, signal.SIGTERM]:
        asyncio.get_running_loop().add_signal_handler(sig, stop.set)

    async def handle(message: AbstractIncomingMessage) -> None:
        current = asyncio.current_task()
        if current:
            active.add(current)
        event: dict[str, Any] = {}
        try:
            event = json.loads(message.body)
            if (
                event["schema_version"] != "2.0"
                or event["event_type"] != "workflow.step.requested.v2"
                or event["tenant_id"] != mvp.tenant_id
                or event["project_id"] not in mvp.allowed_projects.split(",")
            ):
                raise AiFailure("SCOPE_DENIED")
            await runner.execute(event["project_id"], event["payload"]["attempt_id"])
            await message.ack()
        except Exception as error:
            code = error.code if isinstance(error, AiFailure) else "DEPENDENCY_FAILURE"
            retryable = error.retryable if isinstance(error, AiFailure) else True
            retries = int(str((message.headers or {}).get("ai-retry-count", 0)))
            if retryable and retries < 4:
                # Confirm republish before acknowledging the original delivery.
                await exchange.publish(
                    aio_pika.Message(
                        body=message.body,
                        delivery_mode=aio_pika.DeliveryMode.PERSISTENT,
                        message_id=message.message_id,
                        correlation_id=message.correlation_id,
                        headers={"ai-retry-count": retries + 1},
                    ),
                    routing_key="ai.step.retry.v2",
                    mandatory=True,
                )
                await message.ack()
            else:
                if retryable and code not in {"ATTEMPT_BUSY", "CLAIM_LOST"}:
                    try:
                        if event.get("tenant_id") == mvp.tenant_id and event.get(
                            "project_id"
                        ) in mvp.allowed_projects.split(","):
                            task = await runner.client.context(
                                event["project_id"], event["payload"]["attempt_id"]
                            )
                            await runner.client.failed(task, "RETRY_EXHAUSTED")
                    except Exception:
                        print(
                            json.dumps(
                                {
                                    "service": "ai-worker",
                                    "code": "RECONCILIATION_REQUIRED",
                                }
                            ),
                            flush=True,
                        )
                print(
                    json.dumps(
                        {
                            "service": "ai-worker",
                            "span": "ai.step.failed",
                            "code": code,
                            "reason": error.detail[:180]
                            if isinstance(error, AiFailure) and error.detail
                            else None,
                        }
                    ),
                    flush=True,
                )
                await message.reject(requeue=False)
        finally:
            if current:
                active.discard(current)

    async def ready() -> None:
        if connection.is_closed or not connection.connected.is_set():
            raise RuntimeError("Broker unavailable")
        await runner.store.ready()
        if runner.retriever and hasattr(runner.retriever, "ready"):
            await runner.retriever.ready()

    health = await start_health_server(ready)
    tag = await queue.consume(handle)
    try:
        await stop.wait()
    finally:
        await queue.cancel(tag)
        if active:
            await asyncio.gather(*active)
        health.close()
        await health.wait_closed()
        await connection.close()
        await runner.aclose()


if __name__ == "__main__":
    asyncio.run(main())
