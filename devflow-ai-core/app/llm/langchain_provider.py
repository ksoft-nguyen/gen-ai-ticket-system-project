"""LangChain provider adapter shared by workflow, Copilot and answer generation."""

import json

import httpx
import openai
from jsonschema import ValidationError, validate
from langchain_core.exceptions import OutputParserException
from langchain_core.messages import AIMessage
from langchain_openai import ChatOpenAI
from langsmith import tracing_context
from pydantic import SecretStr

from app.llm.completion_contracts import CompletionRequest, CompletionResult, GatewayError


class ProviderFailure(GatewayError):
    """Safe public classification; SDK exceptions may contain private request/response data."""

    def __init__(self, code: str, *, retryable: bool = False) -> None:
        super().__init__(code)
        self.code, self.retryable = code, retryable


class LangChainChatModel:
    def __init__(
        self,
        *,
        key: str,
        model: str,
        base_url: str = "https://api.openai.com/v1",
        timeout: float = 45,
        max_retries: int = 2,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self.model = model
        self._owns_async = http_client is None
        self._http_async = http_client or httpx.AsyncClient(timeout=timeout, follow_redirects=False)
        self._http_sync = httpx.Client(timeout=timeout, follow_redirects=False)
        self._client = ChatOpenAI(
            api_key=SecretStr(key),
            model=model,
            base_url=base_url,
            timeout=timeout,
            max_retries=max_retries,
            http_client=self._http_sync,
            http_async_client=self._http_async,
            use_responses_api=False,
        )

    async def complete(self, request: CompletionRequest) -> CompletionResult:
        messages = [(message.role, message.content) for message in request.messages]
        try:
            # Preserve existing local-only telemetry. LangSmith environment flags must not
            # silently export employee text, retrieved evidence or private model responses.
            with tracing_context(enabled=False):
                if request.response_schema is not None:
                    chain = self._client.with_structured_output(
                        request.response_schema,
                        method="json_schema",
                        strict=True,
                        include_raw=True,
                        max_completion_tokens=request.max_output_tokens,
                    )
                    output = await chain.ainvoke(messages)
                    raw = output["raw"]
                    self._check_message(raw)
                    if output.get("parsing_error") is not None or not isinstance(
                        output.get("parsed"), dict
                    ):
                        raise ProviderFailure("LLM_OUTPUT_INVALID")
                    validate(output["parsed"], request.response_schema)
                    text = json.dumps(output["parsed"], ensure_ascii=False)
                else:
                    raw = await self._client.ainvoke(
                        messages, max_completion_tokens=request.max_output_tokens
                    )
                    self._check_message(raw)
                    if not isinstance(raw.content, str) or not raw.content.strip():
                        raise ProviderFailure("LLM_OUTPUT_INVALID")
                    text = raw.content
        except openai.RateLimitError:
            raise ProviderFailure("LLM_RATE_LIMITED", retryable=True) from None
        except (openai.APITimeoutError, openai.APIConnectionError):
            raise ProviderFailure("MODEL_UNAVAILABLE", retryable=True) from None
        except (openai.LengthFinishReasonError, openai.ContentFilterFinishReasonError):
            raise ProviderFailure("MODEL_REFUSED_OR_TRUNCATED") from None
        except openai.APIStatusError as error:
            raise ProviderFailure("MODEL_UNAVAILABLE", retryable=error.status_code >= 500) from None
        except openai.OpenAIError:
            raise ProviderFailure("MODEL_UNAVAILABLE") from None
        except (ValidationError, OutputParserException, ValueError, KeyError, TypeError):
            raise ProviderFailure("LLM_OUTPUT_INVALID") from None
        usage = raw.usage_metadata or {}
        return CompletionResult(
            text=text,
            provider_model=self.model,
            resolved_model=str(raw.response_metadata.get("model_name") or self.model),
            input_tokens=usage.get("input_tokens"),
            output_tokens=usage.get("output_tokens"),
        )

    @staticmethod
    def _check_message(message: AIMessage) -> None:
        if (
            message.additional_kwargs.get("refusal")
            or message.response_metadata.get("finish_reason") != "stop"
            or message.tool_calls
            or message.invalid_tool_calls
        ):
            raise ProviderFailure("MODEL_REFUSED_OR_TRUNCATED")

    async def aclose(self) -> None:
        """Release SDK connections when the owning process/application closes."""
        if self._owns_async:
            await self._http_async.aclose()
        self._http_sync.close()
