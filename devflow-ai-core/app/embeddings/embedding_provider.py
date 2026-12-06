"""Bounded LangChain embeddings and explicitly synthetic offline vectors."""

import hashlib
import math
import re

import httpx
from langchain_openai import OpenAIEmbeddings
from langsmith import tracing_context
from pydantic import SecretStr

from app.safety import redact
from app.schemas.workflow_schemas import AiFailure


class Embedder:
    def __init__(
        self,
        *,
        key: str | None = None,
        model: str = "text-embedding-3-small",
        base_url: str = "https://api.openai.com/v1",
        mock: bool = False,
        http_client: httpx.AsyncClient | None = None,
    ):
        self.key, self.model, self.base_url, self.mock = key, model, base_url, mock
        if mock:
            self.model = "synthetic-hash-1536-v1"
        self._provider: OpenAIEmbeddings | None = None
        self._sync: httpx.Client | None = None
        self._async: httpx.AsyncClient | None = None
        self._owns_async = http_client is None
        if not mock and key:
            self._sync = httpx.Client(timeout=30, follow_redirects=False)
            self._async = http_client or httpx.AsyncClient(timeout=30, follow_redirects=False)
            self._provider = OpenAIEmbeddings(
                api_key=SecretStr(key),
                model=self.model,
                base_url=self.base_url,
                dimensions=1536,
                timeout=30,
                max_retries=2,
                check_embedding_ctx_length=False,
                http_client=self._sync,
                http_async_client=self._async,
            )

    async def embed(self, texts: list[str]) -> list[list[float]]:
        if len(texts) > 50 or any(len(t.encode()) > 40000 for t in texts):
            raise AiFailure("EMBEDDING_BUDGET_EXCEEDED")
        texts = [redact(t) for t in texts]
        if self.mock:
            result = []
            for text in texts:
                vector = [0.0] * 1536
                for token in re.findall(r"\w+", text.lower()):
                    vector[int(hashlib.sha256(token.encode()).hexdigest()[:8], 16) % 1536] += 1
                norm = math.sqrt(sum(v * v for v in vector)) or 1
                result.append([v / norm for v in vector])
            return result
        if self._provider is None:
            raise AiFailure("RETRIEVAL_UNAVAILABLE")
        try:
            # Disable hidden tokenization requests: the caller already bounds UTF-8 bytes.
            # API keys and provider calls stay inside the server-side adapter.
            with tracing_context(enabled=False):
                result = await self._provider.aembed_documents(texts)
            if len(result) != len(texts) or any(
                len(vector) != 1536 or any(not math.isfinite(n) for n in vector)
                for vector in result
            ):
                raise ValueError("invalid_embedding_shape")
            return result
        except Exception:
            raise AiFailure("RETRIEVAL_UNAVAILABLE", retryable=True) from None

    async def aclose(self) -> None:
        if self._async is not None and self._owns_async:
            await self._async.aclose()
        if self._sync is not None:
            self._sync.close()
