--liquibase formatted sql

--changeset devflow-data:0001
CREATE SCHEMA IF NOT EXISTS business AUTHORIZATION devflow_migrator;
CREATE SCHEMA IF NOT EXISTS ai AUTHORIZATION devflow_migrator;
CREATE SCHEMA IF NOT EXISTS knowledge AUTHORIZATION devflow_migrator;
