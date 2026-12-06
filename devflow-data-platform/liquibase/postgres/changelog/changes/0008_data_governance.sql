--liquibase formatted sql

--changeset devflow-data:0008
CREATE TABLE business.users (
  id text PRIMARY KEY,
  display_name text NOT NULL,
  classification text NOT NULL CHECK (classification = 'SYNTHETIC')
);
CREATE TABLE business.workflow_template_versions (
  id text PRIMARY KEY,
  name text NOT NULL,
  version text NOT NULL,
  status text NOT NULL CHECK (status IN ('DRAFT', 'PUBLISHED')),
  definition jsonb NOT NULL
);
CREATE TABLE db_migration.schema_releases (
  release text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE db_migration.dataset_runs (
  seed_run_id uuid PRIMARY KEY,
  dataset_id text NOT NULL,
  dataset_version text NOT NULL,
  manifest_sha256 char(64) NOT NULL,
  environment text NOT NULL CHECK (environment IN ('local', 'ci', 'demo')),
  actor text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('APPLIED', 'RESET')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE db_migration.dataset_records (
  dataset_id text NOT NULL,
  dataset_version text NOT NULL,
  table_name text NOT NULL,
  record_key text NOT NULL,
  record_sha256 char(64) NOT NULL,
  owned boolean NOT NULL,
  seed_run_id uuid NOT NULL REFERENCES db_migration.dataset_runs(seed_run_id),
  PRIMARY KEY (dataset_id, dataset_version, table_name, record_key)
);
