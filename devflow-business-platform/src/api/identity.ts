import { createPublicKey, timingSafeEqual, verify } from "node:crypto";
import { z } from "zod";
const claimsSchema = z.object({
  sub: z.string().min(1),
  tenant_id: z.string().min(1),
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  exp: z.number(),
  nbf: z.number().optional(),
});
const jwkSchema = z.object({
  keys: z.array(
    z.object({
      kid: z.string(),
      kty: z.literal("RSA"),
      n: z.string(),
      e: z.string(),
      alg: z.string().optional(),
      use: z.string().optional(),
    }),
  ),
});
const equal = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cache = new Map<
  string,
  { expires: number; keys: z.infer<typeof jwkSchema>["keys"] }
>();
// Intentionally public credentials for the non-production synthetic demo only.
// These are separate from the configured bearer/service credentials.
export const DEMO_PASSWORD = "DevFlowDemo!2026";
export const passwordLoginSchema = z
  .object({
    identifier: z.string().trim().min(1).max(254),
    password: z.string().min(1).max(128),
  })
  .strict();
export function syntheticAccounts(cfg: {
  DEV_REQUESTER_TOKEN: string;
  DEV_REVIEWER_TOKEN: string;
  DEV_ADMIN_TOKEN?: string | undefined;
  DEV_SUPPORT_TOKEN?: string | undefined;
  DEV_QA_TOKEN?: string | undefined;
  DEV_ENGINEER_TOKEN?: string | undefined;
}) {
  return [
    { id: "demo-requester", username: "demo", token: cfg.DEV_REQUESTER_TOKEN },
    { id: "demo-reviewer", username: "taylor", token: cfg.DEV_REVIEWER_TOKEN },
    { id: "demo-admin", username: "casey", token: cfg.DEV_ADMIN_TOKEN },
    { id: "demo-support", username: "jamie", token: cfg.DEV_SUPPORT_TOKEN },
    { id: "demo-qa", username: "robin", token: cfg.DEV_QA_TOKEN },
    { id: "demo-engineer", username: "sam", token: cfg.DEV_ENGINEER_TOKEN },
  ]
    .filter(
      (account): account is { id: string; username: string; token: string } =>
        !!account.token,
    )
    .map((account) => ({
      ...account,
      email: `${account.username}@devflow.test`,
    }));
}
export async function verifiedIdentity(
  token: string,
  cfg: {
    AUTH_MODE: string;
    DEV_REQUESTER_TOKEN: string;
    DEV_REVIEWER_TOKEN: string;
    DEV_ADMIN_TOKEN?: string | undefined;
    DEV_SUPPORT_TOKEN?: string | undefined;
    DEV_QA_TOKEN?: string | undefined;
    DEV_ENGINEER_TOKEN?: string | undefined;
    OIDC_ISSUER?: string | undefined;
    OIDC_AUDIENCE?: string | undefined;
    OIDC_JWKS_URL?: string | undefined;
  },
): Promise<{ userId?: string; subject?: string; tenantId: string }> {
  if (cfg.AUTH_MODE === "synthetic") {
    const account = syntheticAccounts(cfg).find((a) => equal(token, a.token));
    if (account) return { userId: account.id, tenantId: "demo-tenant" };
    throw Error("Invalid credential");
  }
  if (!cfg.OIDC_ISSUER || !cfg.OIDC_AUDIENCE || !cfg.OIDC_JWKS_URL)
    throw Error("Identity provider configuration missing");
  const [h, p, signature, ...extra] = token.split(".");
  if (!h || !p || !signature || extra.length || token.length > 16000)
    throw Error("Invalid JWT");
  const header = z
    .object({ alg: z.literal("RS256"), kid: z.string().min(1) })
    .parse(JSON.parse(Buffer.from(h, "base64url").toString()));
  const claims = claimsSchema.parse(
    JSON.parse(Buffer.from(p, "base64url").toString()),
  );
  const now = Date.now() / 1000;
  if (
    claims.iss !== cfg.OIDC_ISSUER ||
    !(Array.isArray(claims.aud) ? claims.aud : [claims.aud]).includes(
      cfg.OIDC_AUDIENCE,
    ) ||
    claims.exp <= now ||
    (claims.nbf ?? 0) > now + 30
  )
    throw Error("Invalid JWT claims");
  if (!cfg.OIDC_JWKS_URL.startsWith("https://"))
    throw Error("JWKS requires HTTPS");
  let entry = cache.get(cfg.OIDC_JWKS_URL);
  if (!entry || entry.expires < Date.now()) {
    const response = await fetch(cfg.OIDC_JWKS_URL, {
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    });
    if (!response.ok) throw Error("JWKS unavailable");
    const jwks = jwkSchema.parse(await response.json());
    entry = { keys: jwks.keys, expires: Date.now() + 60000 };
    cache.set(cfg.OIDC_JWKS_URL, entry);
  }
  const jwk = entry.keys.find(
    (k) =>
      k.kid === header.kid &&
      (!k.alg || k.alg === "RS256") &&
      (!k.use || k.use === "sig"),
  );
  if (!jwk) throw Error("Signing key unavailable");
  const key = createPublicKey({ key: jwk, format: "jwk" });
  if (
    !verify(
      "RSA-SHA256",
      Buffer.from(h + "." + p),
      key,
      Buffer.from(signature, "base64url"),
    )
  )
    throw Error("Invalid JWT signature");
  return { subject: claims.sub, tenantId: claims.tenant_id };
}
