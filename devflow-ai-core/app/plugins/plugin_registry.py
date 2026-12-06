from importlib.resources import files
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict

from app.agents import AnalysisPlugin
from app.plugins.generic_analysis.analysis_plugin import GenericAnalysisPlugin


class PluginManifest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    schema_version: Literal[1]
    plugin_id: str
    plugin_version: str
    entrypoint: str
    input_schema: Literal["devflow.ai.generic-analysis-input.v1"]
    output_schema: Literal["devflow.ai.generic-analysis-output.v1"]
    allowed_tool_capabilities: list[str]
    risk_classification: Literal["low"]
    requires_business_review: Literal[True]
    max_agent_steps: int
    max_tool_calls: int
    max_elapsed_seconds: int
    max_output_tokens: int


class PluginRegistry:
    def __init__(self, plugins: tuple[AnalysisPlugin, ...] | None = None) -> None:
        self.plugins: dict[tuple[str, str], AnalysisPlugin] = {}
        for plugin in plugins if plugins is not None else (GenericAnalysisPlugin(),):
            key = (plugin.spec.plugin_id, plugin.spec.plugin_version)
            if key in self.plugins:
                raise ValueError("duplicate_plugin")
            self.plugins[key] = plugin
        # Only the shipped manifest is loadable; entrypoint strings never become dynamic imports.
        if plugins is None:
            raw = yaml.safe_load(
                files("app.plugins")
                .joinpath("manifests", "generic_analysis_plugin.yaml")
                .read_text()
            )
            manifest = PluginManifest.model_validate(raw)
            plugin = self.require(manifest.plugin_id, manifest.plugin_version)
            if (
                manifest.entrypoint
                != ("app.plugins.generic_analysis.analysis_plugin:GenericAnalysisPlugin")
                or frozenset(manifest.allowed_tool_capabilities)
                != plugin.spec.allowed_tool_capabilities
                or manifest.max_agent_steps != plugin.spec.max_agent_steps
                or manifest.max_tool_calls != plugin.spec.max_tool_calls
                or manifest.max_elapsed_seconds != plugin.spec.max_elapsed_seconds
                or manifest.max_output_tokens != plugin.spec.max_output_tokens
            ):
                raise ValueError("plugin_manifest_mismatch")

    def require(self, plugin_id: str, version: str) -> AnalysisPlugin:
        try:
            return self.plugins[(plugin_id, version)]
        except KeyError:
            raise ValueError("plugin_not_registered") from None

    def catalog(self) -> tuple[tuple[str, str], ...]:
        return tuple(sorted(self.plugins))
