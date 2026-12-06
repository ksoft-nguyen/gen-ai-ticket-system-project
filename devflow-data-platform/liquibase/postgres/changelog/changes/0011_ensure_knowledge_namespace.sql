--liquibase formatted sql

--changeset devflow-data:0011
-- Additive adoption preflight: v1 installations may have only business and ai namespaces.
CREATE SCHEMA IF NOT EXISTS knowledge AUTHORIZATION devflow_migrator;
