from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import AliasChoices, Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="DEVFLOW_AI_",
        env_file=None,
        extra="ignore",
        populate_by_name=True,
        hide_input_in_errors=True,
    )

    environment: Literal["local", "ci", "demo", "production"] = "local"
    provider: Literal["mock"] = "mock"
    ai_mode: Literal["mock"] = Field(
        default="mock", validation_alias=AliasChoices("DEVFLOW_AI_MODE", "AI_MODE")
    )
    ai_database_url: str | None = Field(
        default=None,
        repr=False,
        exclude=True,
        validation_alias=AliasChoices("DEVFLOW_AI_DATABASE_URL", "AI_DATABASE_URL"),
    )
    neo4j_uri: str | None = Field(
        default=None,
        repr=False,
        exclude=True,
        validation_alias=AliasChoices("DEVFLOW_AI_NEO4J_URI", "NEO4J_URI"),
    )
    neo4j_user: str = Field(
        default="neo4j",
        validation_alias=AliasChoices("DEVFLOW_AI_NEO4J_USER", "NEO4J_USER"),
    )
    neo4j_password: SecretStr | None = Field(
        default=None,
        repr=False,
        exclude=True,
        validation_alias=AliasChoices("DEVFLOW_AI_NEO4J_PASSWORD", "NEO4J_PASSWORD"),
    )
    neo4j_database: str = Field(
        default="neo4j",
        validation_alias=AliasChoices("DEVFLOW_AI_NEO4J_DATABASE", "NEO4J_DATABASE"),
    )
    graph_fixture_directory: Path = Field(
        default=Path("/app/graph-fixtures"),
        validation_alias="DEVFLOW_AI_GRAPH_FIXTURE_DIRECTORY",
    )
    graph_project_map: str = Field(
        default="demo-sdlc:project-pay,demo-platform:project-city",
        validation_alias="DEVFLOW_AI_GRAPH_PROJECT_MAP",
    )
    rabbitmq_url: str | None = Field(
        default=None,
        repr=False,
        exclude=True,
        validation_alias=AliasChoices("DEVFLOW_AI_RABBITMQ_URL", "RABBITMQ_URL"),
    )
    business_api_url: str = Field(
        default="http://127.0.0.1:4000",
        validation_alias=AliasChoices("DEVFLOW_AI_BUSINESS_API_URL", "BUSINESS_API_URL"),
    )
    internal_service_token: str | None = Field(
        default=None,
        min_length=24,
        repr=False,
        exclude=True,
        validation_alias=AliasChoices("DEVFLOW_AI_INTERNAL_API_TOKEN", "INTERNAL_SERVICE_TOKEN"),
    )
    artifact_root: Path = Path(".local/artifacts")
    config_dir: Path = Path(__file__).resolve().parent
    max_agent_steps: int = Field(default=6, ge=1, le=30)
    max_tool_calls: int = Field(default=5, ge=0, le=30)
    request_timeout_seconds: float = Field(default=90, gt=0, le=600)
    max_input_bytes: int = Field(default=65536, ge=128, le=262144)
    max_output_tokens: int = Field(default=2000, ge=32, le=8192)
    max_retries: int = Field(default=1, ge=0, le=2)
    worker_prefetch: int = Field(default=4, ge=1, le=32)
    emergency_stop: bool = False
    local_tenant_id: str = "tenant-demo"
    local_project_id: str = "project-demo"
    local_actor_id: str = "local-service"
    local_scope_id: str = "synthetic-scope"

    @model_validator(mode="after")
    def safe_config(self) -> "Settings":
        if self.neo4j_uri:
            graph = urlsplit(self.neo4j_uri)
            if (
                graph.username
                or graph.password
                or graph.query
                or graph.fragment
                or not graph.hostname
            ):
                raise ValueError("invalid_graph_store_target")
            allowed_schemes = (
                {"neo4j+s", "bolt+s"}
                if self.environment == "production"
                else {"neo4j", "neo4j+s", "bolt", "bolt+s"}
            )
            if graph.scheme not in allowed_schemes:
                raise ValueError("invalid_graph_store_scheme")
        parsed = urlsplit(self.business_api_url)
        if (
            parsed.username
            or parsed.password
            or not parsed.hostname
            or parsed.query
            or parsed.fragment
        ):
            raise ValueError("invalid_business_api_target")
        if parsed.scheme == "http" and parsed.hostname in {
            "127.0.0.1",
            "localhost",
            "business-api",
        }:
            return self
        if parsed.scheme != "https":
            raise ValueError("local_http_target_not_allowed")
        return self

    def require_legacy_dependencies(self) -> tuple[str, str, str]:
        if not self.ai_database_url or not self.rabbitmq_url or not self.internal_service_token:
            raise ValueError("legacy_worker_requires_database_broker_and_service_auth")
        return self.ai_database_url, self.rabbitmq_url, self.internal_service_token


class MvpSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="DEVFLOW_AI_",
        extra="ignore",
        hide_input_in_errors=True,
        populate_by_name=True,
    )
    environment: Literal["local", "ci", "demo", "production"] = "local"
    sdlc_provider: Literal["mock", "openai"] = "mock"
    model: str = "gpt-4.1-mini"
    provider_key: SecretStr | None = Field(
        default=None,
        repr=False,
        exclude=True,
        validation_alias=AliasChoices("DEVFLOW_AI_PROVIDER_KEY", "OPENAI_API_KEY"),
    )
    provider_url: str = "https://api.openai.com/v1"
    provider_timeout_seconds: float = Field(default=45, gt=0, le=120)
    provider_max_retries: int = Field(default=2, ge=0, le=2)
    embedding_model: str = "text-embedding-3-small"
    chroma_host: str = Field(
        default="chroma",
        validation_alias=AliasChoices("DEVFLOW_AI_CHROMA_HOST", "CHROMA_HOST"),
    )
    chroma_port: int = Field(
        default=8000,
        ge=1,
        le=65535,
        validation_alias=AliasChoices("DEVFLOW_AI_CHROMA_PORT", "CHROMA_PORT"),
    )
    neo4j_uri: str = Field(
        default="bolt://neo4j:7687",
        validation_alias=AliasChoices("DEVFLOW_AI_NEO4J_URI", "NEO4J_URI"),
    )
    neo4j_user: str = Field(
        default="neo4j",
        validation_alias=AliasChoices("DEVFLOW_AI_NEO4J_USER", "NEO4J_USER"),
    )
    neo4j_password: SecretStr | None = Field(
        default=None,
        repr=False,
        exclude=True,
        validation_alias=AliasChoices("DEVFLOW_AI_NEO4J_PASSWORD", "NEO4J_PASSWORD"),
    )
    neo4j_database: str = "neo4j"
    allowed_projects: str = "project-pay,project-city"
    tenant_id: str = "demo-tenant"
    artifact_backend: Literal["local", "s3"] = "local"
    artifact_root: Path = Path(".local/sdlc-artifacts")
    artifact_bucket: str = "devflow-artifacts"
    s3_endpoint: str | None = None
    max_concurrency: int = Field(default=2, ge=1, le=8)

    @model_validator(mode="after")
    def approved_targets(self) -> "MvpSettings":
        graph = urlsplit(self.neo4j_uri)
        if graph.username or graph.password or graph.query or graph.fragment or not graph.hostname:
            raise ValueError("invalid_graph_store_target")
        if self.environment == "production" and graph.scheme not in {
            "neo4j+s",
            "bolt+s",
        }:
            raise ValueError("production_requires_tls_graph_store")
        if self.environment != "production" and graph.scheme not in {
            "neo4j",
            "neo4j+s",
            "bolt",
            "bolt+s",
        }:
            raise ValueError("invalid_graph_store_scheme")
        for target in [self.provider_url, self.s3_endpoint]:
            if not target:
                continue
            parsed = urlsplit(target)
            if (
                parsed.username
                or parsed.password
                or parsed.query
                or parsed.fragment
                or not parsed.hostname
            ):
                raise ValueError("invalid_adapter_target")
            if parsed.scheme != "https" and (
                self.environment == "production"
                or parsed.scheme != "http"
                or parsed.hostname not in {"localhost", "127.0.0.1", "minio", "object-store"}
            ):
                raise ValueError("insecure_adapter_target")
        if self.sdlc_provider == "openai" and (
            not self.provider_key or not self.provider_key.get_secret_value().strip()
        ):
            raise ValueError("real_provider_key_required")
        if self.environment == "production" and (
            self.sdlc_provider == "mock" or self.artifact_backend != "s3"
        ):
            raise ValueError("production_requires_real_provider_and_private_s3")
        return self


class CopilotSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="DEVFLOW_AI_COPILOT_",
        extra="ignore",
        hide_input_in_errors=True,
        env_ignore_empty=True,
    )
    input_usd_per_million: float | None = Field(default=None, ge=0)
    output_usd_per_million: float | None = Field(default=None, ge=0)
    max_cost_usd: float = Field(default=0.05, ge=0)
