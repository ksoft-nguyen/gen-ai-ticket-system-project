import { describe, expect, it, vi, afterEach } from "vitest";
import { generateKeyPairSync, sign } from "node:crypto";
import { validateLinearDefinition } from "../../dist/workspace/workspace.service.js";
import { verifiedIdentity } from "../../dist/api/identity.js";
const linear = {
  nodes: [
    { id: "s", kind: "start" },
    { id: "a", kind: "ai", config: { operation: "investigate" } },
    { id: "e", kind: "end" },
  ],
  edges: [
    { from: "s", to: "a" },
    { from: "a", to: "e" },
  ],
};
describe("v12 policies", () => {
  it("rejects executable cycles, gateways and arbitrary operation names", () => {
    expect(validateLinearDefinition(linear)).toEqual([]);
    expect(
      validateLinearDefinition({
        ...linear,
        edges: [...linear.edges, { from: "a", to: "a" }],
      }).length,
    ).toBeGreaterThan(0);
    expect(
      validateLinearDefinition({
        ...linear,
        nodes: linear.nodes.map((n) =>
          n.id === "a" ? { ...n, kind: "gateway" } : n,
        ),
      }),
    ).toContain("Gateways are not executable in the MVP");
    expect(
      validateLinearDefinition({
        ...linear,
        nodes: linear.nodes.map((n) =>
          n.id === "a" ? { ...n, config: { operation: "shell-command" } } : n,
        ),
      }),
    ).toContain("Unsupported executor operation");
  });
  afterEach(() => vi.unstubAllGlobals());
  it("verifies OIDC signature, issuer, audience and expiry without trusting role claims", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });
    const jwk = {
      ...publicKey.export({ format: "jwk" }),
      kid: "test-key",
      use: "sig",
      alg: "RS256",
    };
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(JSON.stringify({ keys: [jwk] }), { status: 200 }),
    );
    const cfg = {
      AUTH_MODE: "oidc",
      DEV_REQUESTER_TOKEN: "unused",
      DEV_REVIEWER_TOKEN: "unused-reviewer",
      OIDC_ISSUER: "https://identity.example/",
      OIDC_AUDIENCE: "devflow",
      OIDC_JWKS_URL: "https://identity.example/keys",
    };
    const jwt = (extra: Record<string, unknown> = {}) => {
      const h = Buffer.from(
          JSON.stringify({ alg: "RS256", kid: "test-key" }),
        ).toString("base64url"),
        p = Buffer.from(
          JSON.stringify({
            iss: cfg.OIDC_ISSUER,
            aud: "devflow",
            sub: "user-subject",
            tenant_id: "tenant-a",
            exp: Date.now() / 1000 + 60,
            ...extra,
          }),
        ).toString("base64url");
      return (
        h +
        "." +
        p +
        "." +
        sign("RSA-SHA256", Buffer.from(h + "." + p), privateKey).toString(
          "base64url",
        )
      );
    };
    expect(await verifiedIdentity(jwt({ role: "ADMIN" }), cfg)).toEqual({
      subject: "user-subject",
      tenantId: "tenant-a",
    });
    await expect(verifiedIdentity(jwt({ exp: 1 }), cfg)).rejects.toThrow();
    await expect(
      verifiedIdentity(jwt({ aud: "other" }), cfg),
    ).rejects.toThrow();
    const invalid = jwt().split(".");
    invalid[2] = Buffer.from("invalid").toString("base64url");
    await expect(verifiedIdentity(invalid.join("."), cfg)).rejects.toThrow();
  });
});
