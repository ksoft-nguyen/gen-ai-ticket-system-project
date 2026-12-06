# File naming conventions

Application files use **snake_case** and identify both the subject and its role.
Standard Python entrypoints keep their conventional names: `main.py`, `settings.py`,
`__init__.py` and `__main__.py`.

| Pattern                           | Purpose                                     | Example                                      |
| --------------------------------- | ------------------------------------------- | -------------------------------------------- |
| `*_routes.py`                     | HTTP endpoints and authentication           | `api/workflow_routes.py`                     |
| `*_schemas.py`                    | Pydantic request, response and wire schemas | `schemas/copilot_schemas.py`                 |
| `*_contracts.py`                  | Domain types and typed interfaces           | `llm/completion_contracts.py`                |
| `*_service.py`                    | Application behavior                        | `llm/completion_service.py`                  |
| `*_provider.py`                   | Model or embedding implementation           | `llm/langchain_provider.py`                  |
| `*_repository.py` or `*_store.py` | Persistence                                 | `sdlc/step_run_repository.py`                |
| `*_client.py`                     | Calls to another service                    | `sdlc/business_api_client.py`                |
| `*_graph.py`                      | LangGraph orchestration                     | `plugins/employee_copilot/copilot_graph.py`  |
| `*_worker.py`                     | Long-running process                        | `workers/ingestion_worker.py`                |
| `*_evaluation.py`                 | Evaluation command                          | `cli/copilot_evaluation.py`                  |
| `*_policy.yaml`                   | Runtime policy                              | `config/retrieval_policy.yaml`               |
| `<purpose>_v1.yaml`               | Versioned model prompt                      | `prompts/templates/employee_copilot_v1.yaml` |

Other focused names describe their responsibility directly, for example
`source_ingestion.py`, `content_safety.py`, `trace_logging.py`, `dataset_loader.py`
and `prompt_registry.py`. The architecture tests in `tests/security/test_architecture.py` reject vague Python module
names such as `api.py`, `adapters.py`, `application.py` and `domain.py`.

## Consolidation and imports

Public feature exports live in package `__init__.py` files:

```python
from app.llm import CompletionRequest, CompletionService
from app.prompts import get_prompt
from app.shared import ActorScope
```

Internal implementations retain descriptive filenames. Package initializers only
export public names; demo construction remains with its mock implementation.
Cross-feature imports use package boundaries, while contract and application
modules retain their framework/environment restrictions.

The consolidation removed **nine Python files**, reducing application modules
from **112 to 103**:

- Eight re-export-only `api.py` files merged into package `__init__.py` files.
- MockSourceConnector and the ingestion demo combined in mock_ingestion.py.
- CopilotSettings moved into config/settings.py.
- Demo retrieval construction moved into in_memory_retriever.py.

No compatibility wrapper modules were left behind. `requirements.txt` and HTTP/event
contracts are unchanged. Prompt IDs, prompt contents, artifact output names and CLI
subcommand names are preserved. Worker module commands now use explicit names:

```bash
python -m app.workers.workflow_worker
python -m app.workers.ingestion_worker
python -m app.workers.triage_worker
```

## File rename reference

| Previous file                                    | Current file                                         |
| ------------------------------------------------ | ---------------------------------------------------- |
| `app/agents/api.py`                              | `app/agents/__init__.py`                             |
| `app/agents/graph.py`                            | `app/agents/analysis_graph.py`                       |
| `app/agents/models.py`                           | `app/agents/analysis_contracts.py`                   |
| `app/agents/runner.py`                           | `app/agents/analysis_runner.py`                      |
| `app/api/copilot.py`                             | `app/api/copilot_routes.py`                          |
| `app/api/limits.py`                              | `app/api/request_limits.py`                          |
| `app/api/sdlc.py`                                | `app/api/workflow_routes.py`                         |
| `app/artifacts/api.py`                           | `app/artifacts/__init__.py`                          |
| `app/artifacts/domain.py`                        | `app/artifacts/artifact_contracts.py`                |
| `app/artifacts/local_fs.py`                      | `app/artifacts/local_artifact_store.py`              |
| `app/artifacts/review.py`                        | `app/artifacts/review_package_service.py`            |
| `app/cli/contracts.py`                           | `app/cli/schema_export.py`                           |
| `app/cli/copilot.py`                             | `app/cli/copilot_evaluation.py`                      |
| `app/cli/retrieval.py`                           | `app/cli/retrieval_evaluation.py`                    |
| `app/cli/sdlc.py`                                | `app/cli/workflow_evaluation.py`                     |
| `app/config/base.yaml`                           | `app/config/runtime_defaults.yaml`                   |
| `app/config/policies.py`                         | `app/config/runtime_policies.py`                     |
| `app/config/providers.yaml`                      | `app/config/model_catalog.yaml`                      |
| `app/config/retrieval.yaml`                      | `app/config/retrieval_policy.yaml`                   |
| `app/config/routing.yaml`                        | `app/config/model_routing.yaml`                      |
| `app/config/tools.yaml`                          | `app/config/tool_policy.yaml`                        |
| `app/container.py`                               | `app/dependencies.py`                                |
| `app/embeddings/embedder.py`                     | `app/embeddings/embedding_provider.py`               |
| `app/evaluation/api.py`                          | `app/evaluation/__init__.py`                         |
| `app/evaluation/datasets.py`                     | `app/evaluation/dataset_loader.py`                   |
| `app/evaluation/domain.py`                       | `app/evaluation/evaluation_contracts.py`             |
| `app/evaluation/metrics.py`                      | `app/evaluation/retrieval_metrics.py`                |
| `app/governance/api.py`                          | `app/governance/version_manifest.py`                 |
| `app/graph_knowledge/api.py`                     | `app/graph_knowledge/graph_reader.py`                |
| `app/ingestion/adapters.py`                      | `app/ingestion/mock_ingestion.py`                    |
| `app/ingestion/api.py`                           | `app/ingestion/__init__.py`                          |
| `app/ingestion/application.py`                   | `app/ingestion/source_ingestion.py`                  |
| `app/ingestion/demo.py`                          | `app/ingestion/mock_ingestion.py`                    |
| `app/ingestion/domain.py`                        | `app/ingestion/ingestion_contracts.py`               |
| `app/legacy/artifacts.py`                        | `app/legacy/triage_documents.py`                     |
| `app/legacy/business_client.py`                  | `app/legacy/business_api_client.py`                  |
| `app/legacy/graph.py`                            | `app/legacy/triage_graph.py`                         |
| `app/legacy/repository.py`                       | `app/legacy/triage_run_repository.py`                |
| `app/legacy/triage.py`                           | `app/legacy/triage_service.py`                       |
| `app/llm/adapters.py`                            | `app/llm/mock_provider.py`                           |
| `app/llm/api.py`                                 | `app/llm/__init__.py`                                |
| `app/llm/application.py`                         | `app/llm/completion_service.py`                      |
| `app/llm/client.py`                              | `app/llm/langchain_provider.py`                      |
| `app/llm/domain.py`                              | `app/llm/completion_contracts.py`                    |
| `app/memory/api.py`                              | `app/memory/context_memory.py`                       |
| `app/observability/api.py`                       | `app/observability/trace_logging.py`                 |
| `app/pipelines/index_pipeline.py`                | `app/pipelines/knowledge_index_pipeline.py`          |
| `app/plugins/employee_copilot/adapters.py`       | `app/plugins/employee_copilot/checkpoint_store.py`   |
| `app/plugins/employee_copilot/graph.py`          | `app/plugins/employee_copilot/copilot_graph.py`      |
| `app/plugins/employee_copilot/manifest.yaml`     | `app/plugins/employee_copilot/copilot_plugin.yaml`   |
| `app/plugins/generic_analysis/plugin.py`         | `app/plugins/generic_analysis/analysis_plugin.py`    |
| `app/plugins/manifests/generic_analysis.yaml`    | `app/plugins/manifests/generic_analysis_plugin.yaml` |
| `app/plugins/registry.py`                        | `app/plugins/plugin_registry.py`                     |
| `app/prompts/api.py`                             | `app/prompts/prompt_registry.py`                     |
| `app/prompts/artifacts/input_v1.j2`              | `app/prompts/artifacts/analysis_input_v1.j2`         |
| `app/prompts/artifacts/output_v1.j2`             | `app/prompts/artifacts/analysis_output_v1.j2`        |
| `app/prompts/templates/employee-copilot-v1.yaml` | `app/prompts/templates/employee_copilot_v1.yaml`     |
| `app/prompts/templates/generic-analysis-v1.yaml` | `app/prompts/templates/generic_analysis_v1.yaml`     |
| `app/prompts/templates/grounded-answer-v1.yaml`  | `app/prompts/templates/grounded_answer_v1.yaml`      |
| `app/prompts/templates/sdlc-evidence-v1.yaml`    | `app/prompts/templates/sdlc_evidence_v1.yaml`        |
| `app/resilience/api.py`                          | `app/resilience/circuit_breaker.py`                  |
| `app/retrieval/adapters.py`                      | `app/retrieval/in_memory_retriever.py`               |
| `app/retrieval/api.py`                           | `app/retrieval/__init__.py`                          |
| `app/retrieval/application.py`                   | `app/retrieval/grounding_service.py`                 |
| `app/retrieval/domain.py`                        | `app/retrieval/retrieval_contracts.py`               |
| `app/retrieval/postgres.py`                      | `app/retrieval/postgres_retriever.py`                |
| `app/safety/api.py`                              | `app/safety/content_safety.py`                       |
| `app/schemas/api.py`                             | `app/schemas/http_schemas.py`                        |
| `app/schemas/contracts.py`                       | `app/schemas/agent_schemas.py`                       |
| `app/schemas/copilot.py`                         | `app/schemas/copilot_schemas.py`                     |
| `app/schemas/sdlc.py`                            | `app/schemas/workflow_schemas.py`                    |
| `app/schemas/triage.py`                          | `app/schemas/legacy_triage_schemas.py`               |
| `app/sdlc/artifacts.py`                          | `app/sdlc/workflow_artifacts.py`                     |
| `app/sdlc/capabilities.py`                       | `app/sdlc/workflow_capabilities.py`                  |
| `app/sdlc/client.py`                             | `app/sdlc/business_api_client.py`                    |
| `app/sdlc/factory.py`                            | `app/sdlc/workflow_factory.py`                       |
| `app/sdlc/gateway.py`                            | `app/sdlc/model_gateway.py`                          |
| `app/sdlc/graph.py`                              | `app/sdlc/workflow_graph.py`                         |
| `app/sdlc/ports.py`                              | `app/sdlc/workflow_contracts.py`                     |
| `app/sdlc/repository.py`                         | `app/sdlc/step_run_repository.py`                    |
| `app/sdlc/runner.py`                             | `app/sdlc/workflow_runner.py`                        |
| `app/sdlc/validation.py`                         | `app/sdlc/workflow_validation.py`                    |
| `app/shared/api.py`                              | `app/shared/__init__.py`                             |
| `app/shared/context.py`                          | `app/shared/scope_contracts.py`                      |
| `app/tools/adapters.py`                          | `app/tools/synthetic_tools.py`                       |
| `app/tools/api.py`                               | `app/tools/__init__.py`                              |
| `app/tools/application.py`                       | `app/tools/tool_dispatcher.py`                       |
| `app/tools/domain.py`                            | `app/tools/tool_contracts.py`                        |
| `app/workers/health.py`                          | `app/workers/health_server.py`                       |
| `app/workers/ingestion.py`                       | `app/workers/ingestion_worker.py`                    |
| `app/workers/sdlc.py`                            | `app/workers/workflow_worker.py`                     |
| `app/workers/triage.py`                          | `app/workers/triage_worker.py`                       |

## Current application tree

```text
app/
├── agents/
│   ├── __init__.py
│   ├── analysis_contracts.py
│   ├── analysis_graph.py
│   └── analysis_runner.py
├── api/
│   ├── __init__.py
│   ├── copilot_routes.py
│   ├── request_limits.py
│   └── workflow_routes.py
├── artifacts/
│   ├── __init__.py
│   ├── artifact_contracts.py
│   ├── local_artifact_store.py
│   └── review_package_service.py
├── cli/
│   ├── __init__.py
│   ├── __main__.py
│   ├── copilot_evaluation.py
│   ├── retrieval_evaluation.py
│   ├── schema_export.py
│   └── workflow_evaluation.py
├── config/
│   ├── __init__.py
│   ├── model_catalog.yaml
│   ├── model_routing.yaml
│   ├── retrieval_policy.yaml
│   ├── runtime_defaults.yaml
│   ├── runtime_policies.py
│   ├── settings.py
│   └── tool_policy.yaml
├── embeddings/
│   ├── __init__.py
│   └── embedding_provider.py
├── evaluation/
│   ├── __init__.py
│   ├── dataset_loader.py
│   ├── evaluation_contracts.py
│   └── retrieval_metrics.py
├── generation/
│   ├── __init__.py
│   └── grounded_answer.py
├── governance/
│   ├── __init__.py
│   └── version_manifest.py
├── graph_knowledge/
│   ├── __init__.py
│   └── graph_reader.py
├── ingestion/
│   ├── __init__.py
│   ├── ingestion_contracts.py
│   ├── mock_ingestion.py
│   └── source_ingestion.py
├── legacy/
│   ├── __init__.py
│   ├── business_api_client.py
│   ├── triage_documents.py
│   ├── triage_graph.py
│   ├── triage_run_repository.py
│   └── triage_service.py
├── llm/
│   ├── __init__.py
│   ├── completion_contracts.py
│   ├── completion_service.py
│   ├── langchain_provider.py
│   └── mock_provider.py
├── memory/
│   ├── __init__.py
│   └── context_memory.py
├── observability/
│   ├── __init__.py
│   └── trace_logging.py
├── pipelines/
│   ├── __init__.py
│   └── knowledge_index_pipeline.py
├── plugins/
│   ├── employee_copilot/
│   │   ├── __init__.py
│   │   ├── checkpoint_store.py
│   │   ├── copilot_graph.py
│   │   └── copilot_plugin.yaml
│   ├── generic_analysis/
│   │   ├── __init__.py
│   │   └── analysis_plugin.py
│   ├── manifests/
│   │   └── generic_analysis_plugin.yaml
│   ├── __init__.py
│   └── plugin_registry.py
├── prompts/
│   ├── artifacts/
│   │   ├── analysis_input_v1.j2
│   │   ├── analysis_output_v1.j2
│   │   └── review_package_v1.j2
│   ├── templates/
│   │   ├── employee_copilot_v1.yaml
│   │   ├── generic_analysis_v1.yaml
│   │   ├── grounded_answer_v1.yaml
│   │   └── sdlc_evidence_v1.yaml
│   ├── __init__.py
│   └── prompt_registry.py
├── resilience/
│   ├── __init__.py
│   └── circuit_breaker.py
├── retrieval/
│   ├── __init__.py
│   ├── grounding_service.py
│   ├── in_memory_retriever.py
│   ├── postgres_retriever.py
│   └── retrieval_contracts.py
├── safety/
│   ├── __init__.py
│   └── content_safety.py
├── schemas/
│   ├── __init__.py
│   ├── agent_schemas.py
│   ├── copilot_schemas.py
│   ├── http_schemas.py
│   ├── legacy_triage_schemas.py
│   └── workflow_schemas.py
├── sdlc/
│   ├── __init__.py
│   ├── business_api_client.py
│   ├── model_gateway.py
│   ├── step_run_repository.py
│   ├── workflow_artifacts.py
│   ├── workflow_capabilities.py
│   ├── workflow_contracts.py
│   ├── workflow_factory.py
│   ├── workflow_graph.py
│   ├── workflow_runner.py
│   └── workflow_validation.py
├── shared/
│   ├── __init__.py
│   └── scope_contracts.py
├── tools/
│   ├── __init__.py
│   ├── synthetic_tools.py
│   ├── tool_contracts.py
│   └── tool_dispatcher.py
├── workers/
│   ├── __init__.py
│   ├── health_server.py
│   ├── ingestion_worker.py
│   ├── triage_worker.py
│   └── workflow_worker.py
├── __init__.py
├── dependencies.py
└── main.py
```
