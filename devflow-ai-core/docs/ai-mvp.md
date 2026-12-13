# Durable SDLC AI capabilities

The `app.sdlc` package implements the eight P0 functions as independently callable capabilities and a single bounded execution graph. `SdlcRunner` depends on protocols for graph execution, model generation, retrieval, Node tools, durable runs and artifact storage; `app.sdlc.workflow_factory` supplies the concrete adapters. No application startup creates database tables or imports a sibling repository.

- Strict Pydantic wire contracts and OpenAI structured output; deterministic mock mode is explicitly labeled.
- Ticket summary, classification, missing fields, authorized related-ticket suggestions, approved lexical/vector RRF retrieval, quoted observations, falsifiable hypotheses, safe proposed steps and substantive feedback rework.
- HMAC scope binding, fixed read-only tool names, budget/timeout bounds, redaction, unsupported citation/entity rejection, and current-source reauthorization.
- Durable attempt claims/checkpoints, actual provider usage summaries, cancellation, immutable Markdown bundles and result replay without repeating completed inference.
- PostgreSQL approved-source projection and separately credentialed ingestion; mock vectors are labeled synthetic and real embeddings use the configured embedding model.

The canonical SQL, wire schema copies, corpus and frozen forty-case split belong to Data Platform. The contract export is an explicit build-time operation:

```bash
python -m tests.evaluation.schema_export --directory ../devflow-data-platform/schemas/contracts/ai-mvp-v1 --check
python -m ruff check --isolated --target-version py313 --line-length 100 --select E,F,I,UP,B,ASYNC app tests
python -m ruff format --isolated --target-version py313 --line-length 100 --check app tests
python -m mypy --strict --python-version 3.13 app tests/evaluation
python -m pytest -q
python -m tests.evaluation.workflow_evaluation --data-root ../devflow-data-platform --output .local/evidence/mvp-ai-v1.mock.json
```

The evaluator verifies all pins and split separation. It compares one ticket-only pass with one pass using an approved fixture lexical top-five corpus, reports classification/field/document contract counts and local latency/tokens, and calculates an **offline lexical reference** retrieval count. It is not the PostgreSQL hybrid benchmark, a workflow success score or human semantic review. Tuning cases are excluded from independent functional counts. Eleven backend/security/recovery cases remain `NOT_MEASURED` by this model runner. `releaseReady` remains false. `--real-model` explicitly opts into billable provider calls using `DEVFLOW_AI_PROVIDER_KEY`; no real-provider calls were made in this implementation session.

New service-authenticated endpoints are `POST /internal/v1/ai/steps`, `GET /internal/v1/ai/steps/{attempt_id}?projectId=...`, `POST /internal/v1/ai/steps/{attempt_id}/cancel`, and `POST /internal/v1/ai/answers`. The broker SDLC worker is the primary durable delivery path. The answer endpoint accepts already authorized evidence from Node and rechecks grounding before returning an answer. These are private service APIs; browsers call Node APIs.

Infrastructure provides the startup/failure/recovery runbook. Local integrated checks establish functional behavior; paid-provider semantic quality remains a separate evaluation. P1 live owner/Jira connectors, Neo4j and production deployment are outside the enabled P0 runtime.
