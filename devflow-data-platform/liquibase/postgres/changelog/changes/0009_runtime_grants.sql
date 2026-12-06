--liquibase formatted sql

--changeset devflow-data:0009
REVOKE ALL ON SCHEMA business, ai, knowledge, db_migration FROM PUBLIC;
GRANT USAGE ON SCHEMA business TO business_user, devflow_seed, devflow_introspector;
GRANT SELECT ON ALL TABLES IN SCHEMA business TO business_user, devflow_seed, devflow_introspector;
GRANT INSERT, UPDATE ON business.tickets, business.workflow_instances, business.workflow_step_attempts, business.outbox_events TO business_user;
GRANT INSERT ON business.processed_messages, business.review_decisions TO business_user;
GRANT USAGE ON SCHEMA ai TO ai_user;
GRANT SELECT, INSERT ON ai.runs TO ai_user;
GRANT USAGE ON SCHEMA knowledge, extensions TO knowledge_user, devflow_seed, devflow_readonly_eval;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA knowledge TO knowledge_user;
GRANT SELECT ON knowledge.retrievable_chunks TO devflow_readonly_eval;
GRANT USAGE ON SCHEMA db_migration TO business_user, ai_user, devflow_seed, devflow_introspector;
GRANT SELECT ON db_migration.schema_releases TO business_user, ai_user, devflow_seed, devflow_introspector;
GRANT SELECT, INSERT ON db_migration.dataset_runs, db_migration.dataset_records TO devflow_seed;
GRANT DELETE ON db_migration.dataset_records TO devflow_seed;
GRANT SELECT, INSERT, DELETE ON business.users, business.projects, business.memberships, business.tickets, business.workflow_template_versions TO devflow_seed;
GRANT SELECT, INSERT, DELETE ON knowledge.sources, knowledge.documents, knowledge.chunks TO devflow_seed;
GRANT SELECT ON ALL TABLES IN SCHEMA knowledge TO devflow_seed;
-- Do not grant schema ownership, CREATE, ALTER or DROP to runtime/seed/eval roles.
