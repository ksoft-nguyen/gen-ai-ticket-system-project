import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { DomainError } from "../common.js";
import { object, text, type Row } from "../workspace/types.js";
export function evidencePath(id: string): string {
  if (!/^[a-f0-9-]{36}$/.test(id))
    throw new DomainError("INVALID_OBJECT", "Invalid evidence object", 400);
  return resolve(process.env.EVIDENCE_DIRECTORY ?? "/tmp/devflow-evidence", id);
}
export async function uploadEvidence(
  id: string,
  content: Buffer,
  metadata: Row,
): Promise<void> {
  if (
    content.length < 1 ||
    content.length > 10485760 ||
    (metadata.size_bytes && Number(metadata.size_bytes) !== content.length)
  )
    throw new DomainError(
      "INVALID_SIZE",
      "Evidence size does not match authorized metadata",
      422,
    );
  const path = evidencePath(id);
  await mkdir(resolve(path, ".."), { recursive: true, mode: 0o700 });
  try {
    await writeFile(path, content, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (object(error).code !== "EEXIST") throw error;
    const previous = await readFile(path);
    if (!previous.equals(content))
      throw new DomainError(
        "OBJECT_CONFLICT",
        "An immutable upload already exists",
        409,
      );
  }
}
export async function inspectEvidence(id: string, metadata: Row): Promise<Row> {
  let content: Buffer;
  try {
    content = await readFile(evidencePath(id));
  } catch {
    throw new DomainError(
      "UPLOAD_INCOMPLETE",
      "Upload the content before completing evidence",
      409,
    );
  }
  const hash = "sha256:" + createHash("sha256").update(content).digest("hex");
  const type = text(metadata.media_type);
  let valid = false;
  if (type === "text/plain") {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(content);
      valid = !content.includes(0);
    } catch {
      valid = false;
    }
  } else if (type === "image/png")
    valid = content
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  else if (type === "image/jpeg")
    valid = content[0] === 255 && content[1] === 216 && content[2] === 255;
  else if (type === "application/pdf")
    valid = content.subarray(0, 5).toString() === "%PDF-";
  if (!valid)
    throw new DomainError(
      "INVALID_MEDIA",
      "The content does not match the declared type",
      422,
    );
  if (type !== "text/plain") {
    if (!process.env.EVIDENCE_SCAN_URL)
      throw new DomainError(
        "SCANNER_UNAVAILABLE",
        "Configure a malware scanner before accepting binary evidence",
        503,
      );
    const response = await fetch(process.env.EVIDENCE_SCAN_URL, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/octet-stream",
        Authorization: "Bearer " + (process.env.EVIDENCE_SCAN_TOKEN ?? ""),
      },
      body: new Uint8Array(content),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok || object(await response.json()).clean !== true)
      throw new DomainError(
        "UNSAFE_CONTENT",
        "Evidence scanner did not approve the object",
        422,
      );
  }
  return {
    contentHash: hash,
    sizeBytes: content.length,
    scanState: "VERIFIED",
  };
}
