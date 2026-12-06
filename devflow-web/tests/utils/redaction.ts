import { readFileSync } from "node:fs";
export function configuredSecrets(): string[] {
  const names = new Set(
    Object.keys(process.env).filter((name) =>
      /^E2E_.*(?:TOKEN|PASSWORD|SECRET)$/.test(name),
    ),
  );
  if (process.env.E2E_ACTORS_FILE) {
    try {
      const walk = (value: unknown) => {
        if (Array.isArray(value)) value.forEach(walk);
        else if (value && typeof value === "object") {
          const data = value as Record<string, unknown>;
          if (typeof data.tokenEnv === "string") names.add(data.tokenEnv);
          Object.values(data).forEach(walk);
        }
      };
      walk(JSON.parse(readFileSync(process.env.E2E_ACTORS_FILE, "utf8")));
    } catch {
      /* Invalid configuration fails in the fixture before authentication. */
    }
  }
  return [...names]
    .map((name) => process.env[name])
    .filter((value): value is string => !!value && value.length >= 12);
}
export function redact(value: string, secrets: string[]): string {
  for (const secret of [...secrets].sort((a, b) => b.length - a.length))
    value = value.replaceAll(secret, "[REDACTED]");
  return value
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]{12,}/gi, "Bearer [REDACTED]")
    .replace(/(postgres(?:ql)?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[REDACTED]@");
}
