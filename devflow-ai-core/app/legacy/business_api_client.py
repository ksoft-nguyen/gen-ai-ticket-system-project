import httpx

from app.schemas.legacy_triage_schemas import AiResult, Command, TicketContext


class BusinessClient:
    def __init__(self, url: str, token: str) -> None:
        self.client = httpx.AsyncClient(
            base_url=url,
            timeout=10,
            headers={"Authorization": f"Bearer {token}"},
        )

    async def context(self, command: Command) -> TicketContext:
        response = await self.client.post(
            "/internal/v1/ai/context",
            json=command.model_dump(),
            headers={"x-correlation-id": command.correlation_id},
        )
        response.raise_for_status()
        context = TicketContext.model_validate(response.json())
        if (
            context.tenant_id,
            context.project_id,
            context.ticket_id,
            context.workflow_instance_id,
            context.step_attempt_id,
            context.correlation_id,
        ) != (
            command.tenant_id,
            command.project_id,
            command.payload.ticket_id,
            command.workflow_instance_id,
            command.step_attempt_id,
            command.correlation_id,
        ):
            raise ValueError("Context scope mismatch")
        return context

    async def send_result(self, result: AiResult) -> None:
        response = await self.client.post(
            "/internal/v1/ai/results",
            json=result.model_dump(),
            headers={"x-correlation-id": result.correlation_id},
        )
        response.raise_for_status()

    async def close(self) -> None:
        await self.client.aclose()
