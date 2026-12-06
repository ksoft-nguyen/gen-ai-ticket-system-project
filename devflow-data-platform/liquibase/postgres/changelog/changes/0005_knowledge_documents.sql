--liquibase formatted sql

--changeset devflow-data:0005
CREATE TABLE knowledge.sources (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  project_id text NOT NULL,
  source_version text NOT NULL,
  status text NOT NULL CHECK (status IN ('APPROVED', 'REVOKED')),
  classification text NOT NULL CHECK (classification IN ('SYNTHETIC', 'PUBLIC', 'INTERNAL', 'RESTRICTED')),
  checksum char(64) NOT NULL CHECK (checksum ~ '^[a-f0-9]{64}$'),
  UNIQUE (id, tenant_id, project_id)
);
CREATE TABLE knowledge.documents (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  project_id text NOT NULL,
  source_id text NOT NULL,
  source_version text NOT NULL,
  classification text NOT NULL,
  visibility_scope jsonb NOT NULL,
  content_sha256 char(64) NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  source_uri text NOT NULL,
  FOREIGN KEY (source_id, tenant_id, project_id) REFERENCES knowledge.sources(id, tenant_id, project_id),
  UNIQUE (tenant_id, source_id, source_version)
);
CREATE TABLE knowledge.chunks (
  id text PRIMARY KEY,
  document_id text NOT NULL REFERENCES knowledge.documents(id),
  chunk_number integer NOT NULL CHECK (chunk_number >= 0),
  chunk_text text NOT NULL,
  citation_locator text NOT NULL,
  chunk_sha256 char(64) NOT NULL CHECK (chunk_sha256 ~ '^[a-f0-9]{64}$'),
  UNIQUE (document_id, chunk_number)
);
CREATE VIEW knowledge.retrievable_chunks AS
SELECT c.*, d.tenant_id, d.project_id, d.source_id, d.classification, d.visibility_scope
FROM knowledge.chunks c
JOIN knowledge.documents d ON c.document_id = d.id
JOIN knowledge.sources s ON d.source_id = s.id
WHERE s.status = 'APPROVED' AND d.source_version = s.source_version;
