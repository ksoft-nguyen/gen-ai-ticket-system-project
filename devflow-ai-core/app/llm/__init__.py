"""Stable model gateway public boundary."""

from app.llm.completion_contracts import (
    ChatModelPort,
    CompletionRequest,
    CompletionResult,
    GatewayError,
    Message,
    ModelAdmission,
    ModelBudget,
    ModelBudgetExceeded,
    ModelCircuitOpen,
    ModelPolicyDenied,
    ModelSpec,
    ToolCall,
)
from app.llm.completion_service import CompletionService
from app.llm.langchain_provider import LangChainChatModel, ProviderFailure
from app.llm.mock_provider import MockChatModel

__all__ = [
    "ChatModelPort",
    "CompletionRequest",
    "CompletionResult",
    "CompletionService",
    "GatewayError",
    "Message",
    "MockChatModel",
    "LangChainChatModel",
    "ProviderFailure",
    "ModelAdmission",
    "ModelBudget",
    "ModelBudgetExceeded",
    "ModelCircuitOpen",
    "ModelPolicyDenied",
    "ModelSpec",
    "ToolCall",
]
