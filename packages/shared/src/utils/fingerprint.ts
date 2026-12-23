import { createHash } from "node:crypto";

/**
 * Stable 40-hex-character fingerprint used for deduplication. Parts are joined
 * with a unit separator so ("a","bc") and ("ab","c") differ.
 */
export function fingerprint(...parts: Array<string | number | null | undefined>): string {
  return createHash("sha256")
    .update(parts.map((p) => (p === null || p === undefined ? "" : String(p))).join("\u001f"))
    .digest("hex")
    .slice(0, 40);
}

export function sha1Hex(data: Uint8Array | string): string {
  return createHash("sha1").update(data).digest("hex");
}
