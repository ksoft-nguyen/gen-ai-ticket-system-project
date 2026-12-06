--liquibase formatted sql

--changeset devflow-data:0006
--preconditions onFail:HALT onError:HALT
--precondition-sql-check expectedResult:1 SELECT count(*) FROM pg_extension WHERE extname = 'vector';
CREATE TABLE knowledge.chunk_embeddings (
  chunk_id text NOT NULL REFERENCES knowledge.chunks(id),
  embedding_model text NOT NULL,
  embedding_dimension integer NOT NULL CHECK (embedding_dimension = 1536),
  vector_version text NOT NULL,
  embedding extensions.vector(1536) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chunk_id, embedding_model, vector_version)
);
-- No ANN index until measured retrieval volume justifies one.
