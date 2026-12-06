from dataclasses import dataclass

from app.agents.analysis_graph import GenericAnalysisGraph
from app.agents.analysis_runner import AgentRunner, RunnerPolicy
from app.artifacts.local_artifact_store import LocalArtifactStore
from app.artifacts.review_package_service import ReviewPackageService
from app.config.runtime_policies import load_policies, read_yaml
from app.config.settings import Settings
from app.llm import ChatModelPort, CompletionService, MockChatModel, ModelBudget, ModelSpec
from app.observability import JsonTraceSink, TraceSink
from app.plugins.plugin_registry import PluginRegistry
from app.retrieval import RetrieverPort, demo_retriever
from app.shared import ActorScope
from app.tools import demo_dispatcher


def load_settings() -> Settings:
    environment = Settings()
    base = read_yaml(environment.config_dir / "runtime_defaults.yaml")
    if base.pop("schema_version", None) != 1:
        raise ValueError("unsupported_base_policy")
    unknown = set(base) - {
        "environment",
        "provider",
        "max_agent_steps",
        "max_tool_calls",
        "request_timeout_seconds",
        "max_input_bytes",
        "max_output_tokens",
        "max_retries",
    }
    if unknown:
        raise ValueError("unknown_base_setting")
    # Environment-derived fields override approved YAML; defaults fill remaining fields.
    return Settings(
        **{**base, **{name: getattr(environment, name) for name in environment.model_fields_set}}
    )


@dataclass
class Container:
    settings: Settings
    scope: ActorScope
    runner: AgentRunner
    plugins: PluginRegistry


def build_container(
    settings: Settings,
    *,
    provider: ChatModelPort | None = None,
    retriever: RetrieverPort | None = None,
    trace: TraceSink | None = None,
) -> Container:
    config = load_policies(settings.config_dir)
    scope = ActorScope(
        settings.local_tenant_id,
        settings.local_project_id,
        settings.local_actor_id,
        settings.local_scope_id,
        frozenset(config.tools.allowed_capabilities),
        frozenset(config.retrieval.allowed_source_ids),
        "synthetic",
    )
    models = tuple(
        ModelSpec(
            model.alias,
            model.provider_model,
            frozenset(model.capabilities),
            frozenset(model.allowed_classifications),
            model.max_input_tokens,
            model.max_output_tokens,
        )
        for model in config.providers.models
    )
    completion = CompletionService(
        provider or MockChatModel(),
        catalog=models,
        budget=ModelBudget(
            max_output_tokens=settings.max_output_tokens,
            timeout_seconds=min(10, settings.request_timeout_seconds),
            max_input_bytes=settings.max_input_bytes,
        ),
    )
    policy = RunnerPolicy(
        allowed_capabilities=frozenset(config.tools.allowed_capabilities),
        allowed_tools=tuple(config.tools.allowed_names),
        max_steps=settings.max_agent_steps,
        max_tool_calls=settings.max_tool_calls,
        timeout_seconds=settings.request_timeout_seconds,
        max_input_bytes=settings.max_input_bytes,
        max_output_tokens=settings.max_output_tokens,
        max_retries=settings.max_retries,
        max_model_calls=config.routing.max_model_calls,
        retrieval_max_results=config.retrieval.max_results,
        retrieval_index_version=config.retrieval.index_version,
        model_alias=config.routing.model_alias,
        emergency_stop=settings.emergency_stop,
    )
    runner = AgentRunner(
        graph=GenericAnalysisGraph(),
        completion=completion,
        tools=demo_dispatcher(),
        retriever=retriever or demo_retriever(scope),
        artifacts=ReviewPackageService(LocalArtifactStore(settings.artifact_root)),
        trace=trace or JsonTraceSink(),
        policy=policy,
    )
    return Container(settings, scope, runner, PluginRegistry())
