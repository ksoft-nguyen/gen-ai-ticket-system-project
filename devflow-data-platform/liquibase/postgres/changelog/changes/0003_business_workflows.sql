--liquibase formatted sql

--changeset devflow-data:0003 splitStatements:false
CREATE TABLE business."workflow_instances" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "templateVersion" TEXT NOT NULL,
    "bindingVersion" TEXT NOT NULL,
    "currentAttemptId" TEXT NOT NULL,

    CONSTRAINT "workflow_instances_pkey" PRIMARY KEY ("id")
);

CREATE TABLE business."workflow_step_attempts" (
    "id" TEXT NOT NULL,
    "workflowId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "state" TEXT NOT NULL,
    "feedback" TEXT NOT NULL,
    "result" JSONB,
    "artifactHash" TEXT,
    "reviewId" TEXT,

    CONSTRAINT "workflow_step_attempts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE business."review_decisions" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_decisions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "workflow_instances_ticketId_key" ON business."workflow_instances"("ticketId");

CREATE UNIQUE INDEX "workflow_step_attempts_reviewId_key" ON business."workflow_step_attempts"("reviewId");

CREATE UNIQUE INDEX "workflow_step_attempts_workflowId_number_key" ON business."workflow_step_attempts"("workflowId", "number");

CREATE UNIQUE INDEX "review_decisions_attemptId_key" ON business."review_decisions"("attemptId");

ALTER TABLE business."workflow_instances" ADD CONSTRAINT "workflow_instances_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES business."tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE business."workflow_step_attempts" ADD CONSTRAINT "workflow_step_attempts_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES business."workflow_instances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE business."review_decisions" ADD CONSTRAINT "review_decisions_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES business."workflow_step_attempts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Defense in depth: completed evidence and decisions are append-only.
CREATE FUNCTION business.protect_attempt_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.result IS NOT NULL AND
    (NEW.result IS DISTINCT FROM OLD.result OR NEW."artifactHash" IS DISTINCT FROM OLD."artifactHash" OR NEW."reviewId" IS DISTINCT FROM OLD."reviewId") THEN
    RAISE EXCEPTION 'Completed attempt evidence is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER immutable_attempt_evidence BEFORE UPDATE ON business.workflow_step_attempts
FOR EACH ROW EXECUTE FUNCTION business.protect_attempt_evidence();
CREATE FUNCTION business.protect_review_decision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Review decisions are append-only';
END;
$$;
CREATE TRIGGER immutable_review_decisions BEFORE UPDATE OR DELETE ON business.review_decisions
FOR EACH ROW EXECUTE FUNCTION business.protect_review_decision();
