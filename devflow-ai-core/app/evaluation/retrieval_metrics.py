from dataclasses import dataclass

from app.evaluation.evaluation_contracts import EvaluationCase, EvaluationReport, Metric


@dataclass(frozen=True)
class RecallAtK:
    k: int

    def __post_init__(self) -> None:
        if self.k < 1:
            raise ValueError("metric_k_invalid")

    @property
    def name(self) -> str:
        return f"recall@{self.k}"

    def score(self, case: EvaluationCase) -> float:
        # Conventional item recall. No relevant labels -> undefined, fail explicitly.
        if not case.relevant_ids:
            raise ValueError("recall_requires_relevance_labels")
        return len(set(case.retrieved_ids[: self.k]) & case.relevant_ids) / len(case.relevant_ids)


@dataclass(frozen=True)
class QueryHitRateAtK:
    """Fraction of labeled queries with any relevant top-K item (guide's query Recall@K)."""

    k: int

    def __post_init__(self) -> None:
        if self.k < 1:
            raise ValueError("metric_k_invalid")

    @property
    def name(self) -> str:
        return f"query_hit_rate@{self.k}"

    def score(self, case: EvaluationCase) -> float:
        if not case.relevant_ids:
            raise ValueError("hit_rate_requires_relevance_labels")
        return float(bool(set(case.retrieved_ids[: self.k]) & case.relevant_ids))


@dataclass(frozen=True)
class PrecisionAtK:
    k: int

    def __post_init__(self) -> None:
        if self.k < 1:
            raise ValueError("metric_k_invalid")

    @property
    def name(self) -> str:
        return f"precision@{self.k}"

    def score(self, case: EvaluationCase) -> float:
        return len(set(case.retrieved_ids[: self.k]) & case.relevant_ids) / self.k


class EvaluationSuite:
    def __init__(self, suite_id: str, metrics: tuple[Metric, ...]) -> None:
        if not suite_id or not metrics or len({metric.name for metric in metrics}) != len(metrics):
            raise ValueError("evaluation_suite_invalid")
        self._suite_id = suite_id
        self._metrics = metrics

    def run(self, cases: tuple[EvaluationCase, ...]) -> EvaluationReport:
        if not cases or len({case.case_id for case in cases}) != len(cases):
            raise ValueError("evaluation_cases_empty_or_duplicate")
        values = {
            metric.name: sum(metric.score(case) for case in cases) / len(cases)
            for metric in self._metrics
        }
        observations = {
            "schema_pass_rate": [case.schema_valid for case in cases],
            "artifact_completeness": [case.artifacts_complete for case in cases],
            "citation_existence": [case.citations_valid for case in cases],
        }
        for name, observed in observations.items():
            measured = [value for value in observed if value is not None]
            if measured:
                values[name] = sum(measured) / len(measured)
                values[f"{name}_coverage"] = len(measured) / len(cases)
        return EvaluationReport(self._suite_id, len(cases), values)
