import {
  expect,
  request as playwrightRequest,
  type APIRequestContext,
  type APIResponse,
} from "@playwright/test";
import {
  operations,
  type Operation,
} from "../../src/shared/api/generated/workspace-operations";
import {
  object,
  rows,
  type Actor,
  type Environment,
  type Json,
} from "../fixtures/environment";

export const id = (value: unknown) => encodeURIComponent(String(value));
export interface Call {
  params?: Record<string, string>;
  query?: Record<string, string | number>;
  body?: Json;
  key?: string;
  version?: unknown;
  expected?: number[];
}
export class WorkspaceApi {
  constructor(
    readonly context: APIRequestContext,
    readonly env: Environment,
    readonly actor: Actor,
    readonly correlationId: string,
  ) {}
  static async create(
    env: Environment,
    actor: Actor,
    correlationId = env.runId,
  ) {
    const context = await playwrightRequest.newContext({
      baseURL: env.apiURL,
      extraHTTPHeaders: { Authorization: "Bearer " + actor.token },
      ignoreHTTPSErrors: false,
      timeout: 20000,
    });
    const client = new WorkspaceApi(context, env, actor, correlationId);
    const me = await client.get("me");
    expect(
      me.userId,
      "Backend must authenticate the configured principal",
    ).toBe(actor.userId);
    expect(me.tenantId).toBe(env.tenantId);
    expect(
      rows(me.projects)
        .map((p) => p.id)
        .sort(),
    ).toEqual([...actor.projectIds].sort());
    for (const project of rows(me.projects))
      expect(project.role).toBe(actor.role);
    return client;
  }
  async send(operation: Operation, options: Call = {}): Promise<APIResponse> {
    const spec = operations[operation];
    const path = spec.path.replace(/:([A-Za-z]+)/g, (_, name: string) => {
      const value = options.params?.[name];
      if (!value) throw Error("Missing API resource parameter: " + name);
      return id(value);
    });
    const write =
      !["GET", "HEAD"].includes(spec.method) && operation !== "knowledgeSearch";
    if (write && process.env.E2E_ALLOW_TEST_MUTATIONS !== "true")
      throw Error(
        "E2E_ALLOW_TEST_MUTATIONS=true required for isolated test mutations",
      );
    const response = await this.context.fetch("/api/v1" + path, {
      method: spec.method,
      params: options.query,
      maxRedirects: 0,
      headers: {
        "x-correlation-id": this.correlationId,
        ...(write
          ? { "Idempotency-Key": options.key ?? crypto.randomUUID() }
          : {}),
        ...(options.version == null
          ? {}
          : { "If-Match": String(options.version) }),
      },
      ...(["GET", "HEAD"].includes(spec.method)
        ? {}
        : { data: options.body ?? {} }),
    });
    const allowed = options.expected ?? [200, 201, 202, 204];
    if (!allowed.includes(response.status()))
      throw Error(
        `API ${operation} returned ${response.status()} (expected ${allowed.join("/")}); inspect the scoped server correlation`,
      );
    return response;
  }
  async get(operation: Operation, options: Call = {}): Promise<Json> {
    return object(await (await this.send(operation, options)).json());
  }
  async list(operation: Operation, options: Call = {}): Promise<Json[]> {
    return rows((await this.get(operation, options)).items);
  }
  async artifact(attemptId: string, kind: string) {
    return (
      await this.send("artifact", { params: { attemptId, kind } })
    ).text();
  }
  async dispose() {
    await this.context.dispose();
  }
}
