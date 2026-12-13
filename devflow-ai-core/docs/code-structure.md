# Application structure and LangChain integration

The importable runtime package is `app/`. Commands run from the repository root;
an editable installation and custom `PYTHONPATH` are unnecessary. All application
code, settings, policies, schemas, model prompts and artifact templates are under
this package. `requirements.txt` remains the sole dependency authority.

## Module locations

| Responsibility                                 | Location                                               |
| ---------------------------------------------- | ------------------------------------------------------ |
| FastAPI factory and lifecycle                  | `app/main.py`                                          |
| Generic dependency wiring                      | `app/dependencies.py`                                  |
| Settings and runtime policies                  | `app/config/`                                          |
| Wire schemas                                   | `app/schemas/`                                         |
| Reviewed SDLC composition                      | `app/sdlc/workflow_factory.py`                         |
| Shared LangChain provider                      | `app/llm/langchain_provider.py`                        |
| Provider-independent budgets and circuit state | `app/llm/{completion_contracts,completion_service}.py` |
| Prompt versions and registry                   | `app/prompts/{templates,prompt_registry.py}`           |
| Markdown rendering templates                   | `app/prompts/artifacts/`                               |
| LangChain embedding adapter                    | `app/embeddings/embedding_provider.py`                 |
| Online lexical/vector retrieval                | `app/retrieval/postgres_retriever.py`                  |
| Offline published-chunk indexing               | `app/pipelines/knowledge_index_pipeline.py`            |
| Grounded answer generation                     | `app/generation/grounded_answer.py`                    |
| Runtime process entrypoints                    | `app/main.py`, `app/workers/`                          |
| Developer evaluations and schema checks        | `tests/evaluation/`                                   |

The previous `devflow_ai/` package and root `config/` directory were moved without
compatibility wrappers. Imports, package resources, plugin manifests, Docker
commands, tool configuration, tests and active runbooks use the new paths.
Legacy incident code remains because persisted incidents and its broker consumer
still depend on it. Unimplemented RAG features have no empty placeholder folders.

## Prompt and inference path

```text
Authorized request/evidence
  -> registered prompt ID and version
  -> ChatPromptTemplate: literal system message and JSON user payload
  -> existing budget/policy checks where applicable
  -> LangChain ChatOpenAI: bounded async call and strict output schema
  -> schema, refusal, truncation and unapproved tool-call checks
  -> existing grounding, action-safety and independent human review
```

Only shipped template IDs and the `payload` variable are accepted. User content
cannot change message roles, select a file or switch template engines. Existing
generic and SDLC prompt identities and system instruction contents are preserved.
Workflow and Copilot metadata identify their prompt versions.

Retries and network timeouts are explicit. The default permits two SDK retries;
executor schema-repair behavior retains its existing bound. No second HTTP retry
loop or automatic provider/model fallback is added. The requested registered model
is used for admission; its returned snapshot is recorded separately. Provider usage
is measured when supplied. Unknown usage/pricing is not reported as measured zero.

LangChain OpenAIEmbeddings retains the existing 1536-dimensional projection,
batch and byte limits, redaction, shape checks and lexical fallback. Bounded text
is sent directly, avoiding tokenizer downloads during offline indexing. API,
worker and evaluation lifecycle hooks close owned chat/embedding connections.
Automatic external LangSmith tracing and HTTP redirect following are disabled.

The standalone generic foundation remains a synthetic mock demo. The existing
`DEVFLOW_AI_SDLC_PROVIDER` flag controls live SDLC, Copilot and grounded answers.
`DEVFLOW_AI_PROVIDER_KEY` or `OPENAI_API_KEY` supplies the server-side key.

## Contracts and verification

Runtime code creates no database DDL. Migrations, canonical datasets, evaluation
pins and wire-schema copies remain in Data Platform. Business Platform continues
to own authorization, ticket state, approval and external actions.

Verification covers the existing regression suite and actual LangChain SDK
requests through controlled HTTP transports: schema/token bounds, usage, retries,
safe error classification, refusal/truncation, redirects, embedding shape, Copilot
reasoning and exact-quote validation. Public API and exported SDLC schemas are
compared against their previous/canonical versions. Offline evaluation modules and all
four non-root Docker targets exercise the new package paths. These checks do not
measure paid-model semantic quality.

The root setup has been simplified: `pyproject.toml`, `Makefile`, `LICENSE`,
`.python-version` and `scripts/` were removed. `requirements.txt` remains the only
installation file. `pytest.ini` preserves async test settings; architecture and
naming rules now run in `tests/security/test_architecture.py`. Ruff and strict mypy
options are explicit in the README and CI commands. Docker and CI pin Python
without a separate version file. GitHub Actions and Infrastructure's AI Jenkins
pipeline use the same pip-based workflow. Developer commands run as
`python -m tests.evaluation.<module>` and are excluded from runtime images.

The test suite includes the repository architecture check; strict mypy covers
the application and `tests/evaluation`. Runtime files and
OpenAPI schemas are compared to the cleanup baseline. The offline evaluations,
Docker targets and live mock smoke checks remain part of verification. Evidence
is saved in ignored `.local/evidence/root-cleanup/verification.json`.

The [file naming guide](file-naming.md) lists every rename and the current tree.
Nine redundant files were consolidated in the earlier naming cleanup. Moving developer
commands to tests and removing the dispatcher leaves 97 application Python modules.
Public feature imports now use package exports rather than `api.py`
wrappers. All settings, including Copilot admission prices, live in `config/settings.py`.
