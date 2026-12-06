--liquibase formatted sql
--changeset devflow-data:0013-v12-backfill splitStatements:false
INSERT INTO business.checklist_versions VALUES ('legacy-quality-v1','quality',1,'["input_understood","evidence_verified","output_complete"]'),('quality-v2','quality',2,'["answers_request","evidence_verified","uncertainty_clear","action_safe"]');
INSERT INTO business.workflow_template_versions(id,name,version,status,definition)
SELECT DISTINCT "templateVersion",'Legacy incident triage','1.0.0','PUBLISHED','{"step_keys":["incident-triage"]}'::jsonb FROM business.workflow_instances ON CONFLICT DO NOTHING;
INSERT INTO business.workflow_templates(id,tenant_id,project_id,name,category,owner_id)
SELECT DISTINCT 'legacy-template:'||w."templateVersion", t."tenantId",t."projectId",w."templateVersion",'SOFTWARE_SUPPORT',t."requesterId" FROM business.workflow_instances w JOIN business.tickets t ON t.id=w."ticketId" ON CONFLICT DO NOTHING;
UPDATE business.workflow_template_versions v SET template_id='legacy-template:'||v.id WHERE EXISTS(SELECT 1 FROM business.workflow_templates t WHERE t.id='legacy-template:'||v.id);
INSERT INTO business.workflow_nodes(id,template_version_id,node_key,name,kind,config)
SELECT 'legacy-node:'||v.id,v.id,'incident-triage','INCIDENT TRIAGE','ai','{"operation":"incident-triage"}'::jsonb FROM business.workflow_template_versions v WHERE v.template_id IS NOT NULL;
UPDATE business.workflow_instances w SET template_version_id=w."templateVersion", tenant_id=t."tenantId",project_id=t."projectId",status=CASE WHEN t.status='CLOSED' THEN 'COMPLETED' WHEN t.status='REJECTED' THEN 'REJECTED' WHEN t.status='PENDING_APPROVAL' THEN 'WAITING_REVIEW' ELSE 'RUNNING' END FROM business.tickets t WHERE t.id=w."ticketId";
INSERT INTO business.workflow_steps(id,tenant_id,project_id,instance_id,node_id,sequence_index,state,current_attempt_id)
SELECT 'legacy-step:'||w.id,w.tenant_id,w.project_id,w.id,'legacy-node:'||w.template_version_id,0,CASE WHEN w.status='COMPLETED' THEN 'APPROVED' ELSE w.status END,w."currentAttemptId" FROM business.workflow_instances w;
UPDATE business.workflow_step_attempts a SET step_id='legacy-step:'||a."workflowId",operation='incident-triage';
UPDATE business.workflow_instances SET current_step_id='legacy-step:'||id;
INSERT INTO business.workflow_artifacts(id,attempt_id,kind,content_hash,markdown)
SELECT a.id||':'||d.key,a.id,d.key,'sha256:'||encode(sha256(convert_to(d.value,'UTF8')),'hex'),d.value FROM business.workflow_step_attempts a CROSS JOIN LATERAL jsonb_each_text(a.result->'documents') d WHERE a.result IS NOT NULL;
INSERT INTO business.review_requests(id,tenant_id,project_id,attempt_id,target_hash,target_snapshot,checklist_version_id,status,requester_id)
SELECT a."reviewId",t."tenantId",t."projectId",a.id,a."artifactHash",a.result,'legacy-quality-v1',CASE WHEN a.state='WAITING_REVIEW' THEN 'PENDING' WHEN a.state IN ('APPROVED','REWORK_REQUESTED','REJECTED') THEN a.state ELSE 'SUPERSEDED' END,t."requesterId" FROM business.workflow_step_attempts a JOIN business.workflow_instances w ON w.id=a."workflowId" JOIN business.tickets t ON t.id=w."ticketId" WHERE a."reviewId" IS NOT NULL;
-- Link historical decisions without rewriting their signed/hashed evidence payload.
ALTER TABLE business.review_decisions DISABLE TRIGGER immutable_review_decisions;
UPDATE business.review_decisions d SET review_request_id=a."reviewId",decision=d.payload->>'decision',target_hash=a."artifactHash" FROM business.workflow_step_attempts a WHERE d."attemptId"=a.id;
ALTER TABLE business.review_decisions ENABLE TRIGGER immutable_review_decisions;
INSERT INTO knowledge.source_versions(id,tenant_id,project_id,source_id,source_version,status,classification,scope_hash,processing_authorized)
SELECT id||':'||source_version,tenant_id,project_id,id,source_version,CASE WHEN status='APPROVED' THEN 'PUBLISHED' ELSE 'REVOKED' END,classification,checksum,true FROM knowledge.sources;
INSERT INTO knowledge.document_versions(id,document_id,source_version_id,content_hash,source_uri,visibility_scope)
SELECT d.id||':'||d.source_version,d.id,d.source_id||':'||d.source_version,d.content_sha256,d.source_uri,d.visibility_scope FROM knowledge.documents d JOIN knowledge.source_versions s ON s.id=d.source_id||':'||d.source_version;
UPDATE knowledge.chunks c SET document_version_id=v.id FROM knowledge.document_versions v WHERE v.document_id=c.document_id;
-- Original projections retain their public column order and legacy approved-source behavior.
CREATE OR REPLACE VIEW knowledge.retrievable_chunks AS
SELECT c.id,c.document_id,c.chunk_number,c.chunk_text,c.citation_locator,c.chunk_sha256,d.tenant_id,d.project_id,d.source_id,d.classification,d.visibility_scope
FROM knowledge.chunks c JOIN knowledge.documents d ON d.id=c.document_id JOIN knowledge.sources s ON s.id=d.source_id
LEFT JOIN knowledge.document_versions dv ON dv.id=c.document_version_id
LEFT JOIN knowledge.source_versions sv ON sv.id=dv.source_version_id
WHERE s.status='APPROVED' AND ((c.document_version_id IS NULL AND d.source_version=s.source_version) OR sv.status='PUBLISHED');
