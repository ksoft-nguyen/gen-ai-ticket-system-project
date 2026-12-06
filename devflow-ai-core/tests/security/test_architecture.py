"""Repository architecture and negative boundary tests; no runtime tooling is required."""

from __future__ import annotations

import ast
import re
from pathlib import Path

import pytest

VENDOR_MODULES = frozenset(
    {
        "aio_pika",
        "aioboto3",
        "asyncpg",
        "boto3",
        "botocore",
        "fastapi",
        "httpx",
        "jinja2",
        "langchain",
        "langchain_core",
        "langchain_openai",
        "langgraph",
        "neo4j",
        "openai",
        "opentelemetry",
        "pgvector",
        "psycopg",
        "psycopg2",
        "pydantic",
        "pydantic_settings",
        "redis",
        "requests",
        "sqlalchemy",
        "starlette",
        "uvicorn",
    }
)
FEATURES = frozenset(
    {
        "shared",
        "llm",
        "prompts",
        "agents",
        "tools",
        "ingestion",
        "retrieval",
        "graph_knowledge",
        "memory",
        "artifacts",
        "safety",
        "resilience",
        "evaluation",
        "observability",
        "governance",
        "plugins",
    }
)
APPLICATION_MODULES = frozenset(
    {
        "app.agents.analysis_runner",
        "app.ingestion.source_ingestion",
        "app.llm.completion_service",
        "app.retrieval.grounding_service",
        "app.tools.tool_dispatcher",
    }
)
IMPLEMENTATION_MODULES = frozenset(
    {
        "analysis_graph",
        "analysis_runner",
        "checkpoint_store",
        "completion_service",
        "copilot_graph",
        "grounding_service",
        "in_memory_retriever",
        "langchain_provider",
        "local_artifact_store",
        "mock_ingestion",
        "mock_provider",
        "postgres_retriever",
        "review_package_service",
        "source_ingestion",
        "synthetic_tools",
        "tool_dispatcher",
    }
)
AMBIGUOUS_FILENAMES = frozenset(
    {
        "adapters.py",
        "api.py",
        "application.py",
        "client.py",
        "domain.py",
        "factory.py",
        "graph.py",
        "models.py",
        "plugin.py",
        "repository.py",
        "runner.py",
    }
)
DDL_PATTERN = re.compile(
    r"\b(?:CREATE|ALTER|DROP)\s+(?:TABLE|SCHEMA|INDEX|EXTENSION|TRIGGER|FUNCTION)\b"
    r"|\.create_all\s*\(|\.setup\s*\(",
    re.I,
)


def _package_parts(relative_path: str | Path) -> tuple[str, ...]:
    parts = Path(relative_path).with_suffix("").parts
    if "app" in parts:
        return parts[parts.index("app") :]
    return parts


def _imports(tree: ast.AST, module: tuple[str, ...]) -> list[str]:
    names: list[str] = []
    package = module[:-1]
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names.extend(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            if node.level:
                base = package[: len(package) - node.level + 1]
                suffix = tuple(node.module.split(".")) if node.module else ()
                resolved = ".".join((*base, *suffix))
            else:
                resolved = node.module or ""
            names.append(resolved)
            # Importing a private module through its package still crosses its boundary.
            names.extend(
                f"{resolved}.{alias.name}"
                for alias in node.names
                if alias.name != "*"
                and (alias.name in IMPLEMENTATION_MODULES or alias.name in FEATURES)
            )
    return names


def validate_source(source: str, relative_path: str | Path) -> list[str]:
    """Return violations for one Python source, without reading files or exiting."""
    errors: list[str] = []
    module = _package_parts(relative_path)
    feature = module[1] if len(module) > 1 and module[0] == "app" else None
    is_composition = feature in {"api", "config", "dependencies", "main", "workers", "cli"}
    own_module = ".".join(module)
    is_legacy = feature == "legacy"
    is_generic = feature in FEATURES and feature != "plugins" and not is_legacy
    is_domain = feature in FEATURES and module[-1].endswith("_contracts")
    is_application = own_module in APPLICATION_MODULES
    if DDL_PATTERN.search(source):
        errors.append("runtime DDL/checkpoint setup belongs to Data Platform")
    try:
        tree = ast.parse(source)
    except SyntaxError as exc:
        return [*errors, f"invalid Python source at line {exc.lineno}"]
    for name in _imports(tree, module):
        imported = name.split(".")
        vendor = imported[0] if imported else ""
        if is_domain and vendor in VENDOR_MODULES:
            errors.append(f"domain must use pure contracts, forbidden vendor import: {name}")
        if is_domain and name.startswith("app."):
            if imported[1] == "schemas" or any(
                part in IMPLEMENTATION_MODULES for part in imported[2:]
            ):
                errors.append(
                    f"domain cannot depend on framework/application implementation: {name}"
                )
        if is_application and not is_composition:
            if vendor in VENDOR_MODULES or name.startswith(
                (
                    "app.legacy",
                    "app.workers",
                    "app.api",
                    "app.integration",
                    "app.config",
                    "app.dependencies",
                    "app.main",
                    "app.schemas",
                    "app.cli",
                )
            ):
                errors.append(f"application must use abstract ports, forbidden import: {name}")
            if any(part in IMPLEMENTATION_MODULES for part in imported[2:]):
                errors.append(f"application cannot construct/import adapters: {name}")
        if is_generic and not is_composition:
            if name.startswith(("app.plugins", "app.legacy")):
                errors.append(f"generic modules cannot import plugins or incident triage: {name}")
        if feature in FEATURES and not is_composition and not is_legacy:
            if len(imported) >= 2 and imported[0] == "app":
                other = imported[1]
                if other in FEATURES and other != feature:
                    if len(imported) > 2:
                        errors.append(f"cross-feature dependency must use its public API: {name}")
    if is_domain or is_application:
        os_names = {"os"}
        environment_names = {"getenv", "load_dotenv"}
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                os_names.update(
                    alias.asname or alias.name for alias in node.names if alias.name == "os"
                )
            if isinstance(node, ast.ImportFrom) and node.module in {"os", "dotenv"}:
                environment_names.update(
                    alias.asname or alias.name
                    for alias in node.names
                    if alias.name in {"getenv", "putenv", "environ", "load_dotenv"}
                )
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Attribute)
                and isinstance(node.value, ast.Name)
                and node.value.id in os_names
                and node.attr in {"getenv", "putenv", "environ"}
            ) or (isinstance(node, ast.Name) and node.id in environment_names):
                errors.append("domain/application receives typed settings; no environment lookup")
    return sorted(set(errors))


def check_repository(repository: Path) -> list[str]:
    errors: list[str] = []
    package = repository / "app"
    if not package.is_dir():
        errors.append("app: application package is missing")
    for base in (package,):
        for path in sorted(base.rglob("*.py")):
            relative = path.relative_to(repository)
            if path.name in AMBIGUOUS_FILENAMES:
                errors.append(f"{relative}: use a purpose-specific module name")
            if path.stem not in {"__init__", "__main__"} and not re.fullmatch(
                r"[a-z][a-z0-9_]*", path.stem
            ):
                errors.append(f"{relative}: Python modules use snake_case")
            errors.extend(
                f"{relative}: {error}" for error in validate_source(path.read_text(), relative)
            )
    for removed in ("migrations", "datasets/synthetic", "datasets/golden", "liquibase"):
        if (repository / removed).exists():
            errors.append(f"{removed}: canonical migrations/datasets belong to Data Platform")
    return errors


@pytest.mark.parametrize(
    "source",
    [
        "import fastapi",
        "import langgraph.graph",
        "from pydantic import BaseModel",
        "from app.tools.synthetic_tools import SyntheticReadTool",
        "from app.tools.tool_dispatcher import ToolDispatcher",
        "from app.schemas.agent_schemas import GenericAnalysisInput",
        "import os\nos.getenv('SECRET')",
        "import os as system\nsystem.getenv('SECRET')",
        "from os import environ as runtime_env\nruntime_env['SECRET']",
    ],
)
def test_domain_rejects_frameworks_implementations_and_environment(source: str) -> None:
    assert validate_source(source, "app/tools/tool_contracts.py")


@pytest.mark.parametrize(
    "source",
    [
        "from httpx import AsyncClient",
        "from app.legacy.triage_run_repository import RunRepository",
        "from app.tools.synthetic_tools import SyntheticReadTool",
        "from app.retrieval.grounding_service import GroundingService",
        "from app.retrieval.retrieval_contracts import RetrieverPort",
        "from app.schemas.agent_schemas import GenericAnalysisInput",
        "from .synthetic_tools import SyntheticReadTool",
    ],
)
def test_application_uses_ports_and_public_feature_apis(source: str) -> None:
    assert validate_source(source, "app/tools/tool_dispatcher.py")


@pytest.mark.parametrize(
    "source",
    [
        "import app.plugins",
        "from app.plugins.generic_analysis import build_plugin",
        "from app.legacy.triage_service import Proposal",
        "from app.legacy.triage_graph import MockGraphClassifier",
    ],
)
def test_generic_kernel_cannot_depend_on_plugins_or_legacy_triage(source: str) -> None:
    assert validate_source(source, "app/agents/analysis_runner.py")


@pytest.mark.parametrize(
    "source,path",
    [
        ("from dataclasses import dataclass", "app/tools/tool_contracts.py"),
        ("from app.shared import ActorScope", "app/tools/tool_contracts.py"),
        ("from app.tools import ReadToolPort", "app/agents/analysis_runner.py"),
        (
            "from app.retrieval import RetrieverPort",
            "app/agents/analysis_runner.py",
        ),
        ("from .tool_contracts import ToolSpec", "app/tools/tool_dispatcher.py"),
        (
            "from app.plugins.generic_analysis import build_plugin",
            "app/dependencies.py",
        ),
        ("from app.tools.synthetic_tools import SyntheticReadTool", "app/main.py"),
        (
            "from app.schemas.agent_schemas import GenericAnalysisInput",
            "app/plugins/generic_analysis/analysis_plugin.py",
        ),
        (
            "from app.legacy.triage_service import Proposal",
            "app/legacy/triage_service.py",
        ),
    ],
)
def test_pure_contracts_own_internals_and_composition_are_allowed(source: str, path: str) -> None:
    assert validate_source(source, Path(path)) == []


@pytest.mark.parametrize(
    "source",
    [
        'sql = "CREATE TABLE ai.bad (id text)"',
        'sql = "ALTER SCHEMA ai OWNER TO runtime"',
        "metadata.create_all(engine)",
        "checkpointer.setup()",
    ],
)
def test_schema_authority_applies_even_to_composition_roots(source: str) -> None:
    assert validate_source(source, "app/dependencies.py")


@pytest.mark.parametrize(
    "source,path",
    [
        ("from pydantic import BaseModel", "app/agents/analysis_contracts.py"),
        ("import httpx", "app/shared/scope_contracts.py"),
        ("import aio_pika", "app/agents/analysis_runner.py"),
        (
            "from app.legacy.triage_graph import MockGraphClassifier",
            "app/agents/analysis_runner.py",
        ),
    ],
)
def test_flattened_models_and_runner_preserve_dependency_boundaries(source: str, path: str) -> None:
    assert validate_source(source, path)


def test_repository_respects_architecture_and_data_platform_ownership() -> None:
    repository = Path(__file__).resolve().parents[2]
    errors = check_repository(repository)
    assert not errors, "\n".join(errors)
