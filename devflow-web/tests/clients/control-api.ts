import { request, type APIRequestContext } from "@playwright/test";
import {
  object,
  text,
  type Environment,
  type Json,
  type Actor,
} from "../fixtures/environment";

export type Fault =
  | "model.invalid-json"
  | "model.timeout"
  | "model.outage"
  | "retrieval.timeout"
  | "retrieval.outage"
  | "worker.restart"
  | "broker.duplicate"
  | "response.loss-after-commit"
  | "processing.dead-letter"
  | "jira.transient";
export interface Scenario {
  id: string;
  resources: Json;
  expected: Json;
}
/** Private nonproduction adapter contract. No matching public service endpoint is assumed. */
export class ControlApi {
  private context?: APIRequestContext;
  private leaseId = "";
  private faults: string[] = [];
  constructor(
    readonly env: Environment,
    readonly testId: string,
    readonly namespace: string,
  ) {}
  private async call(
    method: string,
    path: string,
    data?: Json,
    actor?: Actor,
  ): Promise<Json> {
    if (
      !this.env.controlURL ||
      !this.env.controlToken ||
      this.env.controlToken.length < 24
    )
      throw Error(
        "Protected scoped control adapter URL/token required; see docs/e2e/control-contract.md",
      );
    if (process.env.E2E_ALLOW_TEST_MUTATIONS !== "true")
      throw Error("Explicit isolated mutation opt-in required");
    this.context ??= await request.newContext({
      baseURL: this.env.controlURL,
      extraHTTPHeaders: { Authorization: "Bearer " + this.env.controlToken },
      timeout: 30000,
    });
    const response = await this.context.fetch(path, {
      method,
      data,
      maxRedirects: 0,
      ...(actor
        ? { headers: { "X-Test-Actor-Authorization": "Bearer " + actor.token } }
        : {}),
    });
    if (!response.ok())
      throw Error(
        `Scoped control adapter returned ${response.status()}; no response body recorded`,
      );
    return response.status() === 204 ? {} : object(await response.json());
  }
  async provision(kind: string, input: Json = {}): Promise<Scenario> {
    if (!this.leaseId) {
      const lease = await this.call("POST", "/v1/leases", {
        testRunId: this.env.runId,
        namespace: this.namespace,
        testId: this.testId,
        tenantId: this.env.tenantId,
        dataset: this.env.dataset,
      });
      if (
        lease.tenantId !== this.env.tenantId ||
        lease.namespace !== this.namespace ||
        lease.datasetSha256 !== this.env.dataset.sha256 ||
        lease.schemaRevision !== this.env.schemaRevision ||
        !Number.isFinite(Date.parse(text(lease.expiresAt))) ||
        Date.parse(text(lease.expiresAt)) <= Date.now()
      )
        throw Error("Invalid or expired scoped control lease");
      this.leaseId = text(lease.id);
    }
    const value = await this.call("POST", this.path("scenarios"), {
      kind,
      input,
    });
    return {
      id: text(value.id),
      resources: object(value.resources),
      expected: object(value.expected),
    };
  }
  private path(suffix: string) {
    return "/v1/leases/" + encodeURIComponent(this.leaseId) + "/" + suffix;
  }
  async inject(fault: Fault, resources: Json) {
    const result = await this.call("POST", this.path("faults"), {
      fault,
      resources,
    });
    this.faults.push(text(result.id));
    return result;
  }
  async act(action: string, resources: Json, actor?: Actor) {
    if (
      [
        "dispatch-jira-execution",
        "execute-approved-simulated-action",
        "fetch-untrusted-evidence-url",
      ].includes(action) &&
      !actor
    )
      throw Error(
        "Business commands require the real actor credential; an actorId is not authorization",
      );
    return this.call(
      "POST",
      this.path("actions"),
      { action, resources },
      actor,
    );
  }
  async inspect(resources: Json) {
    return this.call("POST", this.path("observations"), { resources });
  }
  async dispose() {
    const errors: unknown[] = [];
    try {
      for (const fault of this.faults.reverse())
        await this.call(
          "DELETE",
          this.path("faults/" + encodeURIComponent(fault)),
        ).catch((error) => errors.push(error));
      if (this.leaseId)
        await this.call(
          "DELETE",
          "/v1/leases/" + encodeURIComponent(this.leaseId),
        ).catch((error) => errors.push(error));
    } finally {
      await this.context?.dispose();
    }
    if (errors.length)
      throw Error(
        "Scoped fault cleanup failed; the private environment owner must reconcile this test namespace",
      );
  }
}
