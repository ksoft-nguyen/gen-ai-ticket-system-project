--liquibase formatted sql

--changeset devflow-data:0004
CREATE TABLE ai.runs (
  attempt_id text PRIMARY KEY,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
