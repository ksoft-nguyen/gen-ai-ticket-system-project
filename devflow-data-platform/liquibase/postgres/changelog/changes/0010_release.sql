--liquibase formatted sql

--changeset devflow-data:0010
INSERT INTO db_migration.schema_releases(release) VALUES ('data-v0.1.0');
