# DevFlow AI Core

Internal AI API, workflow workers and Employee Copilot. Business Platform owns ticket
state and approvals; Data Platform owns schemas and canonical datasets.

All runtime code, configuration, prompts and rendering templates live in **`app/`**.
Dependency/build files, documentation and developer checks stay at the repository root.

## Install and run

Use Python **3.13**. `requirements.txt` is the only dependency file, with pinned
runtime libraries and validation tools. Installation uses plain pip.

```bash
python3.13 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt

export DEVFLOW_AI_INTERNAL_API_TOKEN=local-synthetic-token-at-least-24-characters
python -m uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8000
```

Open [Swagger UI](http://127.0.0.1:8000/docs). Internal routes require the service
bearer token; enter it through **Authorize**. Health routes are public. Settings
come from process environment; `.env.example` documents the supported variables.
Infrastructure injects them for Docker Compose.

The standalone generic demo uses mock inference without a database or broker.
Durable SDLC execution, Copilot persistence and workers use the integrated stack:
`../devflow-infrastructure/scripts/compose-up.sh`. Mock mode remains the default.

## Structure

See the [file naming guide](docs/file-naming.md) for conventions, consolidation details
and a complete before/after file reference.

```text
app/
  main.py          FastAPI factory and lifecycle
  dependencies.py  Generic dependency wiring
  config/          Typed settings and runtime YAML policies
  api/             Authenticated HTTP routes and request limits
  schemas/         Pydantic HTTP, SDLC, Copilot and legacy wire models
  llm/             LangChain provider, pure contracts, budgets and circuit breaker
  prompts/         Versioned chat templates and Markdown artifact templates
  embeddings/      LangChain embeddings and synthetic offline vectors
  ingestion/       Authorized loading, chunking and ingestion use cases
  retrieval/       PostgreSQL-authorized lexical + Chroma vector search, RRF fusion
  graph_knowledge/ Scoped Neo4j graph traversal and graph contracts
  pipelines/       Offline published-chunk projection into Chroma
  generation/      Grounded answers and citation validation
  agents/          Bounded generic agent graph and use cases
  plugins/         Employee Copilot and generic analysis
  sdlc/            Reviewed workflow execution, checkpoints and artifacts
  workers/         Broker consumers and ingestion process
  artifacts/       Immutable stores and review package rendering
  safety/          Input guards, redaction and safe Markdown
  ...              Shared contracts, evaluation, observability and resilience
```

Offline indexing and online query execution remain separate. Canonical documents,
evaluation fixtures and migrations stay in Data Platform. Generated reports and
local artifacts go under ignored `.local/`, separately from application source.
Developer evaluation and schema-check commands live in `tests/evaluation/`, outside
the runtime package and Docker images. There is no `app/cli` dispatcher.

## LangChain provider

SDLC analysis, Employee Copilot and grounded answers share `app/llm/langchain_provider.py`, which
uses LangChain **ChatOpenAI**. Embeddings use **OpenAIEmbeddings**. Direct chat and
embedding HTTP implementations have been removed. OpenAI-compatible endpoints can
use the configurable base URL.

Configure live inference in the server environment:

```bash
export DEVFLOW_AI_SDLC_PROVIDER=openai
export OPENAI_API_KEY=your-provider-key
export DEVFLOW_AI_MODEL=gpt-4.1-mini
# Optional OpenAI-compatible endpoint:
export DEVFLOW_AI_PROVIDER_URL=https://api.openai.com/v1
```

`DEVFLOW_AI_PROVIDER_KEY` takes precedence over `OPENAI_API_KEY`. Compose uses
`AI_PROVIDER`, `OPENAI_API_KEY`, `AI_MODEL`, `AI_PROVIDER_URL` and `AI_EMBEDDING_MODEL`
from Infrastructure, along with its database, broker and private artifact storage
credentials. Live Copilot requires explicitly reviewed input/output prices before
budget admission. See `.env.example` and the
[Copilot runbook](../devflow-infrastructure/docs/employee-copilot-v14-runbook.md).
The standalone generic demo's `DEVFLOW_AI_PROVIDER=mock` is a separate setting.

## Vector and graph retrieval

The integrated SDLC retriever uses PostgreSQL for its governed published-chunk view and
lexical search, Chroma for persisted cosine-vector candidates, and reciprocal-rank fusion
to combine both lists. The index worker embeds published chunks and upserts them into the
`published_knowledge_chunks` Chroma collection. At query time it filters by tenant and
project, intersects Chroma IDs with the task's approved evidence IDs, and reloads final
text and citation metadata from PostgreSQL. If Chroma is unavailable, retrieval reports a
lexical fallback; it never treats Chroma metadata as authorization. Existing pgvector
migrations remain for schema compatibility, but the AI Core retrieval/index path no longer
reads or writes `knowledge.chunk_embeddings`.

Neo4j stores the curated engineering graph used for dependency and ownership questions.
The authenticated `POST /internal/v1/graph/neighbors` route supports one to three hops and
only traverses verified relationships within the request's trusted tenant/project scope.
In local profiles the Data Platform's synthetic graph fixture is loaded idempotently at API
startup (`demo-sdlc` maps to `project-pay`; `demo-platform` maps to `project-city`). For
example, querying `service-01-demo` with depth 2 returns its owning team along with the
`DEPENDS_ON`/`OWNED_BY` relationship path and fixture provenance. Unverified relationships
are not traversed. Both stores are persistent local services in Docker Compose and the
Helm/K3s profile; configure `DEVFLOW_AI_CHROMA_HOST/PORT` and `DEVFLOW_AI_NEO4J_URI`,
`DEVFLOW_AI_NEO4J_USER`, and `DEVFLOW_AI_NEO4J_PASSWORD` for other environments.

The provider uses async calls, strict JSON schemas, bounded output tokens,
timeouts and SDK retries. It rejects malformed, refused, truncated and unapproved
tool-call responses. Errors exclude provider bodies and credentials. The registered
model identity and returned model snapshot are separate audit fields. Clients are
reused and closed at shutdown. Redirects and automatic LangSmith payload tracing
are disabled. Business authorization, grounding and human review still apply.

## Prompt templates

`app/prompts/prompt_registry.py` loads registered YAML resources and builds LangChain
**ChatPromptTemplate** messages. The system instruction is fixed; request, history,
evidence and feedback are serialized as JSON in the user message. Braces and
template syntax inside user values remain data.

The shipped versions cover generic analysis, SDLC evidence, Employee Copilot and
grounded answers. Select a registered ID such as `sdlc-evidence-v1`; arbitrary paths
and template engines are not accepted. Add a new version and registry entry when
changing a prompt. Markdown rendering templates are in `app/prompts/artifacts/`.

Employee Copilot uses `employee-copilot-v2` for answers that follow the current
question and preserve reported details in follow-ups. Mock mode provides an
extractive preview of relevant published sources, with separate policy,
troubleshooting and documentation responses. It does not provide open-ended
model reasoning. Live Copilot uses the provider configuration and reviewed
pricing described above. Ticket status remains an authoritative business read.

## Commands and checks

```bash
python -m app.workers.workflow_worker
python -m app.workers.ingestion_worker
python -m app.workers.triage_worker

python -m tests.evaluation.retrieval_evaluation
python -m tests.evaluation.copilot_evaluation --data-root ../devflow-data-platform
python -m tests.evaluation.workflow_evaluation --data-root ../devflow-data-platform --output .local/evaluation/sdlc.mock.json
python -m tests.evaluation.schema_export --directory ../devflow-data-platform/schemas/contracts/ai-mvp-v1 --check

python -m pytest -q
python -m ruff check --isolated --target-version py313 --line-length 100 --select E,F,I,UP,B,ASYNC app tests
python -m ruff format --isolated --target-version py313 --line-length 100 --check app tests
python -m mypy --strict --python-version 3.13 app tests/evaluation
python -m pip_audit -r requirements.txt
```

`pytest.ini` keeps async test discovery consistent, so `python -m pytest -q` works
without extra flags. Architecture and naming checks run inside
`tests/security/test_architecture.py`, including checks against the actual repository.
Run evaluation modules from this directory with `python -m tests.evaluation.<module>`.
The ingestion demo remains covered by `tests/retrieval/test_authorized_bm25.py`.
Ruff and mypy options are explicit in the commands above and CI. There is no
Makefile, project metadata file or separate scripts directory to maintain.
Python is pinned directly in Docker and CI. Provider tests exercise the actual
LangChain/OpenAI SDK through an isolated HTTP transport; they do not call a paid
model or establish live-model answer quality.

The full Đề 03 suite uses real Business HTTP and an isolated disposable PostgreSQL
database. See the [Task 3 evaluation runbook](../devflow-data-platform/datasets/evaluation/task3-v1/README.md)
for setup, output fields, redaction and human-review steps. The no-flag mode uses a
deterministic mock; `--real-model` is an explicit paid-provider opt-in.

The API, triage worker, SDLC worker and ingestion Docker target names are preserved.
Each installs only `requirements.txt` and runs as an unprivileged user. HTTP/event
contracts and Compose service names remain unchanged. See
[code structure](docs/code-structure.md), [SDLC execution](docs/ai-mvp.md) and the
[official LangChain guide](https://docs.langchain.com/oss/python/integrations/chat/openai).
