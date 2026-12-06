"""Validate all public policies at startup; configuration cannot dynamically load code."""

from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, model_validator


class Policy(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    schema_version: Literal[1]


class Provider(Policy):
    schema_version: Literal[1] = 1
    alias: str
    provider_model: Literal["mock-deterministic-v1"]
    capabilities: list[Literal["structured_output", "tool_calling"]]
    allowed_classifications: list[Literal["synthetic"]]
    max_input_tokens: int = Field(ge=1, le=8192)
    max_output_tokens: int = Field(ge=32, le=2000)


class Providers(Policy):
    models: list[Provider] = Field(min_length=1, max_length=3)


class Routing(Policy):
    model_alias: str
    fallback_allowed: Literal[False]
    max_model_calls: int = Field(ge=1, le=3)


class Tools(Policy):
    allowed_capabilities: list[Literal["knowledge.read", "policy.read"]]
    allowed_names: list[Literal["policy.read"]]
    max_result_bytes: Literal[8192]


class Retrieval(Policy):
    index_version: Literal["mock-index-v1"]
    strategy: Literal["bm25"]
    max_results: int = Field(ge=1, le=5)
    allowed_source_ids: list[Literal["demo-policy"]]


class PublicPolicies(BaseModel):
    providers: Providers
    routing: Routing
    tools: Tools
    retrieval: Retrieval

    @model_validator(mode="after")
    def known_route(self) -> "PublicPolicies":
        aliases = [model.alias for model in self.providers.models]
        if len(set(aliases)) != len(aliases) or self.routing.model_alias not in aliases:
            raise ValueError("unknown_or_duplicate_model_route")
        return self


def read_yaml(path: Path) -> dict[str, object]:
    if path.stat().st_size > 16384:
        raise ValueError("configuration_size_limit")
    data = yaml.safe_load(path.read_text())
    if not isinstance(data, dict) or not all(isinstance(key, str) for key in data):
        raise ValueError("invalid_configuration_mapping")
    return data


def load_policies(directory: Path) -> PublicPolicies:
    policy_files = {
        "providers": "model_catalog.yaml",
        "routing": "model_routing.yaml",
        "tools": "tool_policy.yaml",
        "retrieval": "retrieval_policy.yaml",
    }
    entries = {name: read_yaml(directory / filename) for name, filename in policy_files.items()}
    return PublicPolicies.model_validate(entries)
