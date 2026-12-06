from pydantic import Field

from app.llm import CompletionRequest, LangChainChatModel, ProviderFailure
from app.prompts import get_prompt
from app.safety import InputGuard, OutputGuard
from app.schemas.workflow_schemas import AiFailure, WireModel


class AnswerCitation(WireModel):
    chunk_id: str
    quote: str = Field(min_length=1, max_length=1000)


class GroundedAnswer(WireModel):
    answer: str = Field(min_length=1, max_length=12000)
    citations: list[AnswerCitation] = Field(min_length=1, max_length=20)


async def answer(
    *,
    query: str,
    evidence: list[dict[str, object]],
    key: str | None,
    model: str,
    base_url: str,
    mock: bool,
) -> dict[str, object]:
    query = InputGuard().check(query, 8000)
    sources = {
        str(e["id"]): InputGuard().check(str(e["chunk_text"])[:4000], 20000) for e in evidence
    }
    if not sources:
        raise AiFailure("NO_APPROVED_EVIDENCE")
    if mock:
        identity = next(iter(sources))
        result = GroundedAnswer(
            answer="Synthetic grounded-reference preview; independently verify applicability.\n\n"
            + sources[identity][:1000],
            citations=[AnswerCitation(chunk_id=identity, quote=sources[identity][:300])],
        )
    else:
        provider = LangChainChatModel(key=key or "", model=model, base_url=base_url, timeout=25)
        try:
            completion = await provider.complete(
                CompletionRequest(
                    messages=get_prompt("grounded-answer-v1").render(
                        {"query": query, "sources": sources}
                    ),
                    model_alias="grounded-answer",
                    max_output_tokens=3000,
                    response_schema=GroundedAnswer.model_json_schema(),
                )
            )
            result = GroundedAnswer.model_validate_json(completion.text)
        except ProviderFailure as error:
            raise AiFailure(error.code, retryable=error.retryable) from None
        except ValueError:
            raise AiFailure("LLM_OUTPUT_INVALID") from None
        finally:
            await provider.aclose()
    OutputGuard().check(result.model_dump())
    if any(
        c.chunk_id not in sources or c.quote not in sources[c.chunk_id] for c in result.citations
    ):
        raise AiFailure("LLM_OUTPUT_INVALID")
    return {
        "answer": result.answer,
        "citations": [{"chunkId": c.chunk_id} for c in result.citations],
    }
