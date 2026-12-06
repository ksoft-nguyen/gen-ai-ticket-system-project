"""Use-case ports; transport, storage and graph frameworks are adapter concerns."""

from collections.abc import Awaitable, Callable
from typing import Any, Protocol, TypedDict

from app.schemas.workflow_schemas import Analysis, Evidence, Task


class Gateway(Protocol):
    async def generate(
        self, task: Task, *, repair: str = ""
    ) -> tuple[Analysis, dict[str, object]]: ...


class ArtifactStore(Protocol):
    async def publish(self, task: Task, files: dict[str, str]) -> dict[str, object]: ...


class RunRepository(Protocol):
    async def ready(self) -> None: ...
    async def cancel(self, attempt_id: str) -> bool: ...
    async def get(self, attempt_id: str) -> dict[str, Any] | None: ...
    async def claim(
        self, attempt_id: str, tenant: str, project: str, input_hash: str
    ) -> str | None: ...
    async def save_checkpoint(
        self,
        attempt_id: str,
        claim_id: str,
        report: Analysis,
        usage: dict[str, object],
        task: Task,
        retrieval_mode: str,
    ) -> None: ...
    async def is_cancelled(self, attempt_id: str) -> bool: ...
    async def invocation(self, attempt_id: str, usage: dict[str, object]) -> None: ...
    async def finish(
        self, attempt_id: str, claim_id: str, result: dict[str, object], manifest: dict[str, object]
    ) -> None: ...
    async def fail(self, attempt_id: str, claim_id: str, code: str) -> None: ...
    async def submitted(self, attempt_id: str) -> None: ...


class ToolClient(Protocol):
    async def context(self, project: str, attempt: str) -> Task: ...
    async def tool(self, name: str, task: Task, query: str = "") -> dict[str, Any]: ...
    async def submit(self, task: Task, result: dict[str, object]) -> None: ...
    async def failed(self, task: Task, code: str) -> None: ...


class Retriever(Protocol):
    async def retrieve(self, task: Task, query: str) -> tuple[list[Evidence], str]: ...
    async def related(self, task: Task) -> list[dict[str, object]]: ...


class State(TypedDict):
    task: Task
    report: Analysis | None
    usage: dict[str, object]
    mode: str
    documents: dict[str, str]
    manifest: dict[str, object]


Stage = Callable[[State], Awaitable[dict[str, object]]]


class ExecutionGraph(Protocol):
    async def execute(self, state: State, stages: list[tuple[str, Stage]]) -> State: ...
