--liquibase formatted sql

--changeset devflow-data:0007 splitStatements:false
CREATE TABLE business."outbox_events" (
    "id" TEXT NOT NULL,
    "envelope" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedAt" TIMESTAMP(3),
    "lockedUntil" TIMESTAMP(3),
    "claimId" TEXT,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE business."processed_messages" (
    "id" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_messages_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "outbox_events_publishedAt_lockedUntil_createdAt_idx" ON business."outbox_events"("publishedAt", "lockedUntil", "createdAt");
