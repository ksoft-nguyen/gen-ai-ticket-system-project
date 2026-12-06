import { readFileSync } from "node:fs";

export type Role =
  | "requester"
  | "support"
  | "reviewer"
  | "reviewer2"
  | "approver"
  | "cityRequester"
  | "cityReviewer"
  | "admin";
export type Json = Record<string, unknown>;
export const object = (value: unknown): Json => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Expected a JSON object");
  return value as Json;
};
export const rows = (value: unknown): Json[] => {
  if (!Array.isArray(value)) throw Error("Expected a JSON array");
  return value.map(object);
};
export const text = (value: unknown): string => {
  if (typeof value !== "string" || !value)
    throw Error("Missing required string in test contract");
  return value;
};
export interface Actor {
  userId: string;
  tenantId: string;
  token: string;
  projectIds: string[];
  role: string;
}
export interface Environment {
  aiMode: "deterministic-stub" | "real-model";
  mode: "integration" | "staging" | "fault-injection";
  baseURL: string;
  apiURL: string;
  runId: string;
  tenantId: string;
  dataset: { id: string; sha256: string };
  schemaRevision: string;
  repositories: Record<string, string>;
  capabilities: string[];
  fixture: {
    payProject: string;
    cityProject: string;
    templates: Record<string, string>;
    publishedTemplateCount: number;
    seedTicket: string;
    seedTicketTitle: string;
    knowledge: {
      query: string;
      sourceId: string;
      documentId: string;
      versionId: string;
      title: string;
      payCanary: string;
      restrictedCanary: string;
    };
  };
  actorPool: Partial<Record<Role, Actor>>;
  controlURL?: string;
  controlToken?: string;
}
export function safeOrigin(value: string, staging = false): string {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw Error("Test URLs must be origins without credentials or paths");
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (
    url.protocol !== "https:" &&
    !(local && url.protocol === "http:" && !staging)
  )
    throw Error("HTTPS or a local HTTP test origin required");
  return url.origin;
}
export function loadEnvironment(workerIndex: number): Environment {
  const filename = process.env.E2E_ENV_MANIFEST;
  if (!filename)
    throw Error(
      "E2E_ENV_MANIFEST required: configure an isolated synthetic environment (see docs/e2e/README.md)",
    );
  const raw = object(JSON.parse(readFileSync(filename, "utf8")));
  const mode = process.env.E2E_ENVIRONMENT ?? "integration";
  if (
    !["integration", "staging", "fault-injection"].includes(mode) ||
    raw.environment !== mode ||
    raw.classification !== "SYNTHETIC" ||
    raw.isolated !== true
  )
    throw Error(
      "Only an explicitly isolated synthetic integration/staging environment is allowed",
    );
  const baseURL = safeOrigin(
    process.env.E2E_BASE_URL ?? text(raw.webOrigin),
    mode === "staging",
  );
  const apiURL = safeOrigin(
    process.env.E2E_API_URL ?? text(raw.apiOrigin),
    mode === "staging",
  );
  if (
    baseURL !== safeOrigin(text(raw.webOrigin), mode === "staging") ||
    apiURL !== safeOrigin(text(raw.apiOrigin), mode === "staging")
  )
    throw Error("Target origin differs from the reviewed environment manifest");
  const runId = process.env.E2E_TEST_RUN_ID ?? text(raw.testRunId);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/.test(runId))
    throw Error("Use a unique safe test-run ID, 3–80 characters");
  const dataset = object(raw.dataset);
  if (
    !/^[a-f0-9]{64}$/.test(text(dataset.sha256)) ||
    /^0+$/.test(text(dataset.sha256))
  )
    throw Error("Pinned canonical dataset SHA-256 required");
  const repositories = object(raw.repositories);
  for (const name of [
    "devflow-web",
    "devflow-business-platform",
    "devflow-ai-core",
    "devflow-data-platform",
    "devflow-infrastructure",
  ]) {
    const revision = text(repositories[name]);
    if (
      !/^[a-f0-9]{40}$/.test(revision) &&
      (process.env.CI ||
        mode === "staging" ||
        revision !== "working-tree:local")
    )
      throw Error("Reviewed repository commits required in CI/staging");
  }
  const fixture = {
      ...object(raw.fixture),
      ...(Array.isArray(raw.workerFixtures) && raw.workerFixtures[workerIndex]
        ? object(raw.workerFixtures[workerIndex])
        : {}),
    },
    knowledge = object(fixture.knowledge),
    templates = object(fixture.templates);
  const actorFile = process.env.E2E_ACTORS_FILE;
  if (!actorFile)
    throw Error(
      "E2E_ACTORS_FILE required; actor tokens are never read from the public fixture manifest",
    );
  const pools = object(JSON.parse(readFileSync(actorFile, "utf8"))).workers;
  if (!Array.isArray(pools) || !pools[workerIndex])
    throw Error("Missing isolated account pool for this parallel worker");
  const pool = object(pools[workerIndex]),
    actorPool: Partial<Record<Role, Actor>> = {};
  for (const [name, value] of Object.entries(pool)) {
    const account = object(value),
      token = process.env[text(account.tokenEnv)];
    if (!token || token.length < 12)
      throw Error("Missing secret for configured test actor");
    if (
      !Array.isArray(account.projectIds) ||
      !account.projectIds.every((p) => typeof p === "string")
    )
      throw Error("Expected explicit actor project scope");
    actorPool[name as Role] = {
      userId: text(account.userId),
      tenantId: text(account.tenantId),
      role: text(account.role),
      token,
      projectIds: account.projectIds as string[],
    };
  }
  const ids = Object.values(actorPool).map((a) => a.userId);
  if (new Set(ids).size !== ids.length)
    throw Error("Requester/reviewers must be independent actors");
  const otherIds = pools
    .filter((_, index) => index !== workerIndex)
    .flatMap((p) =>
      Object.values(object(p)).map((v) => text(object(v).userId)),
    );
  if (ids.some((id) => otherIds.includes(id)))
    throw Error("Parallel worker identities must not overlap");
  const tenantId = text(raw.tenantId);
  if (Object.values(actorPool).some((a) => a.tenantId !== tenantId))
    throw Error("Test actor tenant does not match the isolated manifest");
  if (
    !Array.isArray(raw.capabilities) ||
    !raw.capabilities.every((c) => typeof c === "string")
  )
    throw Error("Expected advertised test capabilities");
  const aiMode = process.env.E2E_AI_MODE ?? raw.aiMode;
  if (
    !["deterministic-stub", "real-model"].includes(String(aiMode)) ||
    raw.aiMode !== aiMode
  )
    throw Error(
      "AI execution mode must match the reviewed environment manifest",
    );
  if (
    aiMode === "real-model" &&
    (mode !== "staging" || process.env.E2E_ALLOW_REAL_MODEL !== "true")
  )
    throw Error(
      "Real model sanity requires staging and explicit provider-use opt-in",
    );
  const controlURL = process.env.E2E_CONTROL_URL
    ? safeOrigin(process.env.E2E_CONTROL_URL, mode === "staging")
    : undefined;
  return {
    aiMode: aiMode as Environment["aiMode"],
    mode: mode as Environment["mode"],
    baseURL,
    apiURL,
    runId,
    tenantId,
    dataset: { id: text(dataset.id), sha256: text(dataset.sha256) },
    schemaRevision: text(raw.schemaRevision),
    repositories: Object.fromEntries(
      Object.entries(repositories).map(([k, v]) => [k, text(v)]),
    ),
    capabilities: raw.capabilities as string[],
    actorPool,
    controlURL,
    controlToken: process.env.E2E_CONTROL_TOKEN,
    fixture: {
      payProject: text(fixture.payProject),
      cityProject: text(fixture.cityProject),
      templates: Object.fromEntries(
        Object.entries(templates).map(([k, v]) => [k, text(v)]),
      ),
      publishedTemplateCount: Number(fixture.publishedTemplateCount),
      seedTicket: text(fixture.seedTicket),
      seedTicketTitle: text(fixture.seedTicketTitle),
      knowledge: {
        query: text(knowledge.query),
        sourceId: text(knowledge.sourceId),
        documentId: text(knowledge.documentId),
        versionId: text(knowledge.versionId),
        title: text(knowledge.title),
        payCanary: text(knowledge.payCanary),
        restrictedCanary: text(knowledge.restrictedCanary),
      },
    },
  };
}
