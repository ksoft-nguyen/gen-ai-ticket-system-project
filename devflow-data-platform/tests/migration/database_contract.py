"""Executed in a disposable migrated database; real services, no production access."""

import json
import os

import psycopg
from devflow_data.catalog import assert_inventory
from devflow_data.relational_loader import operate


def denied(variable, query):
    with psycopg.connect(os.environ[variable]) as connection:
        try:
            connection.execute(query)
        except psycopg.errors.InsufficientPrivilege:
            connection.rollback()
        else:
            connection.rollback()
            raise AssertionError(f"Forbidden operation was accepted for {variable}")


def main():
    assert_inventory()
    first = operate("apply", "ci", "synthetic-baseline-v1")
    second = operate("apply", "ci", "synthetic-baseline-v1")
    assert first["inserted"] == second["inserted"] == 0
    operate("verify", "ci", "synthetic-baseline-v1")
    for variable in [
        "BUSINESS_DATABASE_URL",
        "AI_DATABASE_URL",
        "KNOWLEDGE_DATABASE_URL",
        "DATA_DATABASE_URL",
        "INTROSPECTOR_DATABASE_URL",
        "EVAL_DATABASE_URL",
    ]:
        denied(variable, "CREATE SCHEMA unauthorized_probe")
        denied(variable, "CREATE TEMP TABLE unauthorized_probe(id int)")
    denied("BUSINESS_DATABASE_URL", "CREATE TABLE business.unauthorized_probe(id int)")
    denied(
        "BUSINESS_DATABASE_URL", "ALTER TABLE business.tickets ADD COLUMN unauthorized_probe text"
    )
    denied("BUSINESS_DATABASE_URL", "DROP TABLE business.tickets")
    denied(
        "AI_DATABASE_URL", "UPDATE business.review_decisions SET payload='{}'::jsonb WHERE false"
    )
    denied("AI_DATABASE_URL", "CREATE TABLE ai.unauthorized_probe(id int)")
    denied("AI_DATABASE_URL", "UPDATE business.tickets SET status='RESOLVED' WHERE false")
    denied("AI_DATABASE_URL", "UPDATE knowledge.chunks SET chunk_text='' WHERE false")
    denied("BUSINESS_DATABASE_URL", "UPDATE ai.step_runs SET state='REVIEW_READY' WHERE false")
    with psycopg.connect(os.environ["AI_DATABASE_URL"]) as connection:
        assert connection.execute(
            "SELECT name FROM db_migration.schema_capabilities WHERE name='ai-mvp-v1'"
        ).fetchone() == ("ai-mvp-v1",)
        connection.execute("SELECT id FROM knowledge.ai_search_chunks LIMIT 1")
        connection.execute(
            "INSERT INTO ai.step_runs(attempt_id,tenant_id,project_id,input_hash,state,result,manifest) "
            "VALUES ('ai-contract-probe','tenant','project','hash','REVIEW_READY','{}','{}')"
        )
        try:
            with connection.transaction():
                connection.execute(
                    "UPDATE ai.step_runs SET result='{}'::jsonb || '{\"changed\":true}'::jsonb "
                    "WHERE attempt_id='ai-contract-probe'"
                )
        except psycopg.errors.RaiseException:
            pass
        else:
            raise AssertionError("Completed AI package was mutable")
        connection.execute(
            "UPDATE ai.step_runs SET submitted_at=now() WHERE attempt_id='ai-contract-probe'"
        )
        connection.rollback()  # No probe rows persist and no DELETE privilege is needed.
    denied("EVAL_DATABASE_URL", "SELECT * FROM knowledge.chunks")
    with psycopg.connect(os.environ["KNOWLEDGE_DATABASE_URL"]) as connection:
        chunk = connection.execute(
            "SELECT id,document_id FROM knowledge.chunks ORDER BY id LIMIT 1"
        ).fetchone()
        assert chunk
        vector = "[" + ",".join(["1"] + ["0"] * 1535) + "]"
        connection.execute(
            "INSERT INTO knowledge.chunk_embeddings(chunk_id,embedding_model,embedding_dimension,vector_version,embedding) VALUES (%s,%s,1536,'test',%s::extensions.vector) ON CONFLICT DO NOTHING",
            (chunk[0], "synthetic-test-1536", vector),
        )
        assert connection.execute(
            "SELECT extensions.vector_dims(embedding) FROM knowledge.chunk_embeddings WHERE chunk_id=%s",
            (chunk[0],),
        ).fetchone() == (1536,)
        source = connection.execute(
            "SELECT source_id FROM knowledge.documents WHERE id=%s", (chunk[1],)
        ).fetchone()[0]
        connection.execute("UPDATE knowledge.sources SET status='REVOKED' WHERE id=%s", (source,))
    try:
        with psycopg.connect(os.environ["EVAL_DATABASE_URL"]) as connection:
            assert connection.execute(
                "SELECT count(*) FROM knowledge.retrievable_chunks WHERE source_id=%s", (source,)
            ).fetchone() == (0,)
    finally:
        with psycopg.connect(os.environ["KNOWLEDGE_DATABASE_URL"]) as connection:
            connection.execute(
                "UPDATE knowledge.sources SET status='APPROVED' WHERE id=%s", (source,)
            )
            connection.execute(
                "DELETE FROM knowledge.chunk_embeddings WHERE embedding_model='synthetic-test-1536'"
            )
    print(
        json.dumps(
            {
                "status": "passed",
                "checks": [
                    "schema-inventory",
                    "seed-repeat",
                    "runtime-no-ddl",
                    "cross-domain-denied",
                    "vector-1536",
                    "revocation-view",
                    "ai-mvp-permissions-and-immutability",
                ],
            }
        )
    )


if __name__ == "__main__":
    main()
