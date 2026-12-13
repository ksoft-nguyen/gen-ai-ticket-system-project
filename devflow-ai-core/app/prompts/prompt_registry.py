"""Versioned, packaged chat prompts; user content is formatted only as data."""

import json
from functools import lru_cache
from importlib.resources import files
from typing import Literal

import yaml
from langchain_core.messages import SystemMessage
from langchain_core.prompts import ChatPromptTemplate
from pydantic import BaseModel, ConfigDict, Field

from app.llm import Message

PROMPT_FILES = {
    "generic-analysis/1.0.0": "generic_analysis_v1.yaml",
    "sdlc-evidence-v1": "sdlc_evidence_v1.yaml",
    "employee-copilot-v1": "employee_copilot_v1.yaml",
    "employee-copilot-v2": "employee_copilot_v2.yaml",
    "grounded-answer-v1": "grounded_answer_v1.yaml",
}


class VersionedPrompt(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)
    schema_version: Literal[1]
    id: str = Field(min_length=1, max_length=100)
    system: str = Field(min_length=1, max_length=16000)
    user: str = Field(min_length=1, max_length=4000)

    def chat_template(self) -> ChatPromptTemplate:
        # Static system text is a literal message: braces in it are never variables.
        template = ChatPromptTemplate.from_messages(
            [SystemMessage(content=self.system), ("human", self.user)],
            template_format="f-string",
        )
        if template.input_variables != ["payload"]:
            raise ValueError("prompt_requires_only_payload")
        return template

    def render(self, payload: dict[str, object]) -> tuple[Message, ...]:
        value = self.chat_template().invoke(
            {"payload": json.dumps(payload, ensure_ascii=False, sort_keys=True)}
        )
        return tuple(
            Message("system" if message.type == "system" else "user", str(message.content))
            for message in value.to_messages()
        )


@lru_cache(maxsize=len(PROMPT_FILES))
def get_prompt(identity: str) -> VersionedPrompt:
    """Only shipped IDs are accepted; callers cannot select a file or template engine."""
    if identity not in PROMPT_FILES:
        raise ValueError("prompt_not_registered")
    source = files("app.prompts").joinpath("templates", PROMPT_FILES[identity]).read_text()
    prompt = VersionedPrompt.model_validate(yaml.safe_load(source))
    if prompt.id != identity:
        raise ValueError("prompt_identity_mismatch")
    prompt.chat_template()
    return prompt
