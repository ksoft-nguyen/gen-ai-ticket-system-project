from app.agents import AgentSpec, AnalysisResult
from app.llm import Message
from app.prompts import get_prompt
from app.schemas.agent_schemas import GenericAnalysisOutput
from app.shared import EvidenceReference


class GenericAnalysisPlugin:
    spec = AgentSpec("generic_analysis", "0.1.0", frozenset({"knowledge.read", "policy.read"}))
    prompt_version = "generic-analysis/1.0.0"

    @property
    def prompt_text(self) -> str:
        return get_prompt(self.prompt_version).system

    def render_prompt(self, payload: dict[str, object]) -> tuple[Message, ...]:
        return get_prompt(self.prompt_version).render(payload)

    def parse_output(self, text: str) -> AnalysisResult:
        value = GenericAnalysisOutput.model_validate_json(text)
        return AnalysisResult(
            value.summary,
            tuple(value.findings),
            tuple(EvidenceReference(**ref.model_dump()) for ref in value.evidence),
            tuple(value.recommendations),
            tuple(value.uncertainties),
            value.requires_human_review,
        )
