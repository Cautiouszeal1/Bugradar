// Redaction for anything stored as evidence or written to logs. Errs on the
// side of removing too much.

import { truncate } from "./text";

const SENSITIVE_KEY =
  /(pass(word|wd|phrase)?|secret|token|api[-_]?key|apikey|auth|authorization|cookie|session|sessid|sid|jwt|bearer|signature|^sig$|credential|private[-_]?key|access[-_]?key|client[-_]?secret|^code$|otp|ssn|card|cvv|cvc|iban)/i;

const SENSITIVE_FRAGMENT = /(access_token|id_token|refresh_token|token|code|state)=/i;

const SAFE_HEADERS = new Set([
  "content-type",
  "content-length",
  "content-encoding",
  "cache-control",
  "location",
  "server",
  "x-powered-by",
  "strict-transport-security",
  "content-security-policy",
  "content-security-policy-report-only",
  "x-frame-options",
  "x-content-type-options",
  "referrer-policy",
  "permissions-policy",
  "retry-after",
  "age",
  "vary",
  "etag",
  "last-modified",
]);

type Replacement = string | ((match: string, ...groups: string[]) => string);

const TEXT_PATTERNS: ReadonlyArray<readonly [RegExp, Replacement]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[private key]"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "[jwt]"],
  [/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g, "[api key]"],
  [/\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{10,}/g, "[api key]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[api key]"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, "[api key]"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/g, "[api key]"],
  [/\bgithub_pat_[A-Za-z0-9_]{40,}/g, "[api key]"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, "[api key]"],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, (_m, scheme: string) => `${scheme} [redacted]`],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]"],
  [/\b(?:\d[ -]?){12,18}\d\b/g, (m) => (passesLuhn(m) ? "[card number]" : m)],
];

function passesLuhn(candidate: string): boolean {
  const digits = candidate.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Heuristic for opaque tokens appearing as URL path segments or values. */
export function looksLikeSecret(value: string): boolean {
  if (value.length < 24) return false;
  if (/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)) return true;
  if (value.length >= 32 && /^[A-Fa-f0-9]+$/.test(value)) return true;
  if (
    /^[A-Za-z0-9_-]+$/.test(value) &&
    /[A-Z]/.test(value) &&
    /[a-z]/.test(value) &&
    /[0-9]/.test(value) &&
    (value.match(/-/g)?.length ?? 0) <= 1
  ) {
    return true;
  }
  return false;
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function redactUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return truncate(raw, 2048);
  }
  u.username = "";
  u.password = "";
  for (const key of [...new Set(u.searchParams.keys())]) {
    const value = u.searchParams.get(key) ?? "";
    if (SENSITIVE_KEY.test(key) || looksLikeSecret(value)) u.searchParams.set(key, "REDACTED");
  }
  // Commit SHAs in GitHub links (…/blob/<sha>/file) are public identifiers, not secrets.
  const github = /^(?:www\.)?github\.com$/i.test(u.hostname);
  const segments = u.pathname.split("/");
  u.pathname = segments
    .map((segment, i) =>
      github &&
      /^[0-9a-f]{40}$/.test(segment) &&
      /^(?:blob|tree|commit|raw|blame)$/.test(segments[i - 1] ?? "")
        ? segment
        : looksLikeSecret(safeDecode(segment))
          ? "REDACTED"
          : segment,
    )
    .join("/");
  if (u.hash && SENSITIVE_FRAGMENT.test(u.hash)) u.hash = "#REDACTED";
  return truncate(u.toString(), 2048);
}

/** Redact secrets and personal data from free text (console messages, stacks…). */
export function redactText(text: string, maxLength = 2000): string {
  let out = text.replace(/\bhttps?:\/\/[^\s"'<>`)]+/gi, (url) => redactUrl(url));
  for (const [pattern, replacement] of TEXT_PATTERNS) {
    out =
      typeof replacement === "string"
        ? out.replace(pattern, replacement)
        : out.replace(pattern, replacement as (substring: string, ...args: string[]) => string);
  }
  return truncate(out, maxLength);
}

/** Deep-redact a JSON-like value: sensitive keys dropped, strings redacted. */
export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[truncated]";
  if (typeof value === "string") return redactText(value);
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redactValue(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>).slice(0, 50)) {
      out[key] = SENSITIVE_KEY.test(key) ? "[redacted]" : redactValue(v, depth + 1);
    }
    return out;
  }
  return undefined;
}

/** Keep only response headers that are useful as evidence and never secret. */
export function pickSafeHeaders(
  headers: Record<string, string | undefined>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const key = name.toLowerCase();
    if (!value || !SAFE_HEADERS.has(key)) continue;
    out[key] = key === "location" ? redactUrl(value) : truncate(value, 500);
  }
  return out;
}
