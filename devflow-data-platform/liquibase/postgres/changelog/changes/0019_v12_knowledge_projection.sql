--liquibase formatted sql
--changeset devflow-data:0019-v12-knowledge-projection splitStatements:false
-- Preserve the legacy view contract, but resolve permissions/classification from the cited version.
CREATE OR REPLACE VIEW knowledge.retrievable_chunks AS
SELECT c.id,c.document_id,c.chunk_number,c.chunk_text,c.citation_locator,c.chunk_sha256,d.tenant_id,d.project_id,d.source_id,COALESCE(sv.classification,d.classification) AS classification,COALESCE(dv.visibility_scope,d.visibility_scope) AS visibility_scope
FROM knowledge.chunks c JOIN knowledge.documents d ON d.id=c.document_id JOIN knowledge.sources s ON s.id=d.source_id
LEFT JOIN knowledge.document_versions dv ON dv.id=c.document_version_id
LEFT JOIN knowledge.source_versions sv ON sv.id=dv.source_version_id
WHERE s.status='APPROVED' AND ((c.document_version_id IS NULL AND d.source_version=s.source_version) OR sv.status='PUBLISHED');
