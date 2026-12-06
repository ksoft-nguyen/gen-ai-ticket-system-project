from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class EvaluationCase:
    case_id: str
    relevant_ids: frozenset[str]
    retrieved_ids: tuple[str, ...]
    schema_valid: bool | None = None
    artifacts_complete: bool | None = None
    citations_valid: bool | None = None


class Metric(Protocol):
    @property
    def name(self) -> str: ...

    def score(self, case: EvaluationCase) -> float: ...


@dataclass(frozen=True)
class EvaluationReport:
    suite_id: str
    case_count: int
    metrics: dict[str, float]
    evidence_kind: str = "offline-deterministic-fixtures"
    judge_used: bool = False
    human_approval_granted: bool = False


@dataclass(frozen=True)
class DatasetPin:
    dataset_id: str
    data_release: str
    relative_path: str
    sha256: str
    expected_rows: int


@dataclass(frozen=True)
class PinnedDataset:
    pin: DatasetPin
    records: tuple[dict[str, object], ...]
