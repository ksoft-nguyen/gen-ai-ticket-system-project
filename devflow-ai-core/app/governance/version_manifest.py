"""Immutable execution version provenance, independent of business approvals."""

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class VersionManifest:
    prompt_id: str
    prompt_version: str
    prompt_hash: str
    tool_policy_version: str
    retrieval_index_version: str
    plugin_version: str
    model_alias: str | None = None

    def __post_init__(self) -> None:
        if not all(
            (
                self.prompt_id,
                self.prompt_version,
                self.tool_policy_version,
                self.retrieval_index_version,
                self.plugin_version,
            )
        ) or not re.fullmatch(r"[0-9a-f]{64}", self.prompt_hash):
            raise ValueError("Version manifest requires immutable IDs and a SHA-256 prompt hash")
