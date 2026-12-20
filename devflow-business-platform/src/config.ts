import { type createDatabase } from "./database/database.js";
import { z } from "zod";

export const DB = Symbol("database");
export const CONFIG = Symbol("configuration");
export type Database = ReturnType<typeof createDatabase>;
export type Config = ReturnType<typeof config>;

export function config() {
  const value = z
    .object({
      NODE_ENV: z
        .enum(["development", "test", "production"])
        .default("development"),
      AUTH_MODE: z.enum(["synthetic", "oidc"]),
      OIDC_ISSUER: z.string().url().optional(),
      OIDC_AUDIENCE: z.string().optional(),
      OIDC_JWKS_URL: z.string().url().optional(),
      PORT: z.coerce.number().int().min(1).max(65535).default(4000),
      HOST: z.enum(["127.0.0.1", "0.0.0.0"]).default("0.0.0.0"),
      DATABASE_URL: z.string().min(1),
      RABBITMQ_URL: z.string().min(1),
      INTERNAL_SERVICE_TOKEN: z.string().min(24),
      DEV_ADMIN_TOKEN: z.string().min(12).optional(),
      DEV_SUPPORT_TOKEN: z.string().min(12).optional(),
      DEV_QA_TOKEN: z.string().min(12).optional(),
      DEV_ENGINEER_TOKEN: z.string().min(12).optional(),
      DEV_REQUESTER_TOKEN: z.string().min(12),
      DEV_REVIEWER_TOKEN: z.string().min(12),
    })
    .parse(process.env);
  if (value.NODE_ENV === "production" && value.AUTH_MODE === "synthetic")
    throw new Error(
      "Synthetic auth is forbidden in production; implement verified OIDC before deployment",
    );
  if (
    value.AUTH_MODE === "oidc" &&
    (!value.OIDC_ISSUER || !value.OIDC_AUDIENCE || !value.OIDC_JWKS_URL)
  )
    throw new Error("OIDC issuer, audience and JWKS URL required");
  if (
    value.DEV_REQUESTER_TOKEN === value.DEV_REVIEWER_TOKEN ||
    value.INTERNAL_SERVICE_TOKEN === value.DEV_REQUESTER_TOKEN ||
    value.INTERNAL_SERVICE_TOKEN === value.DEV_REVIEWER_TOKEN
  )
    throw new Error("Identity credentials must be distinct");
  const credentials = [
    value.INTERNAL_SERVICE_TOKEN,
    value.DEV_REQUESTER_TOKEN,
    value.DEV_REVIEWER_TOKEN,
    value.DEV_ADMIN_TOKEN,
    value.DEV_SUPPORT_TOKEN,
    value.DEV_QA_TOKEN,
    value.DEV_ENGINEER_TOKEN,
  ].filter(Boolean);
  if (new Set(credentials).size !== credentials.length)
    throw new Error("Identity credentials must be distinct");
  return value;
}
export function log(
  service: string,
  event: string,
  context: Record<string, unknown> = {},
): void {
  process.stdout.write(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      service,
      event,
      ...context,
    }) + "\n",
  );
}
