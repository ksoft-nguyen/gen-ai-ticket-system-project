--liquibase formatted sql
--changeset devflow-data:0023-unified-user-role splitStatements:false
-- Human permissions now follow active project membership. Keep identities and history.
ALTER TABLE business.memberships DROP CONSTRAINT membership_role;
UPDATE business.memberships SET role='USER', version=version+1 WHERE role<>'USER';
ALTER TABLE business.memberships ALTER COLUMN role SET DEFAULT 'USER';
ALTER TABLE business.memberships ADD CONSTRAINT membership_role CHECK(role='USER');
ALTER TABLE business.review_requests ALTER COLUMN expected_role SET DEFAULT 'USER';
INSERT INTO db_migration.schema_capabilities(name) VALUES ('unified-user-role-v1');
