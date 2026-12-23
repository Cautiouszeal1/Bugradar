// Known-vulnerability lookup against OSV.dev (free, no key, Apache-2.0 data
// from GitHub Security Advisories, PyPA, RustSec, Go and others).
// POST /v1/querybatch returns vulnerability IDs per package version;
// GET /v1/vulns/{id} returns the advisory.

import type { Severity } from "@bugradar/shared";
import { type NetworkPolicy, safeFetch } from "@bugradar/shared/server";

import { cvss3BaseScore, severityFromScore } from "./cvss";
import { type Dependency, depKey } from "./dependencies";

export interface Advisory {
  id: string;
  aliases: string[];
  summary: string;
  severity: Severity;
  /** CVSS base score when one was available. */
  score: number | null;
  /** Versions that fix it, per package name. */
  fixed: Map<string, string[]>;
  url: string;
}

export interface OsvResult {
  status: "ok" | "unavailable" | "no-dependencies";
  /** depKey → advisory IDs */
  matches: Map<string, string[]>;
  advisories: Map<string, Advisory>;
  /** Advisories whose details couldn't be fetched (still reported, with less detail). */
  missingDetails: number;
}

interface OsvOptions {
  apiUrl: string;
  policy: NetworkPolicy;
  userAgent: string;
  signal?: AbortSignal;
  maxAdvisories?: number;
}

interface OsvVuln {
  id: string;
  aliases?: string[];
  summary?: string;
  details?: string;
  severity?: Array<{ type?: string; score?: string }>;
  database_specific?: { severity?: string };
  affected?: Array<{
    package?: { name?: string; ecosystem?: string };
    ranges?: Array<{ events?: Array<{ fixed?: string }> }>;
    database_specific?: { severity?: string };
    ecosystem_specific?: { severity?: string };
  }>;
  references?: Array<{ type?: string; url?: string }>;
}

const GHSA_SEVERITY: Record<string, Severity> = {
  CRITICAL: "critical",
  HIGH: "high",
  MODERATE: "medium",
  MEDIUM: "medium",
  LOW: "low",
};

export function advisoryFromOsv(vuln: OsvVuln): Advisory {
  let score: number | null = null;
  for (const entry of vuln.severity ?? []) {
    if (entry.type === "CVSS_V3" && entry.score) {
      score = cvss3BaseScore(entry.score);
      if (score !== null) break;
    }
  }
  const labelled =
    GHSA_SEVERITY[(vuln.database_specific?.severity ?? "").toUpperCase()] ??
    GHSA_SEVERITY[
      (
        vuln.affected?.[0]?.database_specific?.severity ??
        vuln.affected?.[0]?.ecosystem_specific?.severity ??
        ""
      ).toUpperCase()
    ];
  // The advisory database's own rating wins; a CVSS vector is the fallback.
  const severity: Severity = labelled ?? (score !== null ? severityFromScore(score) : "medium");
  const fixed = new Map<string, string[]>();
  for (const affected of vuln.affected ?? []) {
    const name = affected.package?.name;
    if (!name) continue;
    for (const range of affected.ranges ?? [])
      for (const event of range.events ?? [])
        if (event.fixed) {
          const list = fixed.get(name) ?? [];
          if (!list.includes(event.fixed) && list.length < 10) list.push(event.fixed);
          fixed.set(name, list);
        }
  }
  const advisoryUrl =
    vuln.references?.find((r) => r.type === "ADVISORY" && r.url?.startsWith("https://"))?.url ??
    `https://osv.dev/vulnerability/${encodeURIComponent(vuln.id)}`;
  return {
    id: vuln.id,
    aliases: (vuln.aliases ?? []).filter((a) => /^[A-Z]+-[\w-]+$/.test(a)).slice(0, 5),
    summary: (vuln.summary ?? vuln.details ?? "").replace(/\s+/g, " ").trim().slice(0, 300),
    severity,
    score,
    fixed,
    url: advisoryUrl,
  };
}

const SEVERITY_RANK: Record<Severity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};
export const maxSeverity = (list: Severity[]): Severity =>
  list.reduce<Severity>((best, s) => (SEVERITY_RANK[s] > SEVERITY_RANK[best] ? s : best), "info");

async function postJson(url: string, body: unknown, options: OsvOptions): Promise<unknown> {
  const response = await safeFetch(url, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", accept: "application/json" },
    policy: options.policy,
    userAgent: options.userAgent,
    signal: options.signal,
    maxBytes: 32 * 1_048_576,
    maxRedirects: 0,
    timeoutMs: 60_000,
  });
  if (response.status !== 200 || response.truncated)
    throw new Error(`OSV returned HTTP ${response.status}`);
  return JSON.parse(response.body.toString("utf8"));
}

async function getJson(url: string, options: OsvOptions): Promise<unknown> {
  const response = await safeFetch(url, {
    headers: { accept: "application/json" },
    policy: options.policy,
    userAgent: options.userAgent,
    signal: options.signal,
    maxBytes: 2 * 1_048_576,
    maxRedirects: 0,
    timeoutMs: 20_000,
  });
  if (response.status !== 200) throw new Error(`OSV returned HTTP ${response.status}`);
  return JSON.parse(response.body.toString("utf8"));
}

export async function lookupVulnerabilities(
  deps: readonly Dependency[],
  options: OsvOptions,
): Promise<OsvResult> {
  const result: OsvResult = {
    status: "ok",
    matches: new Map(),
    advisories: new Map(),
    missingDetails: 0,
  };
  if (deps.length === 0) return { ...result, status: "no-dependencies" };
  try {
    for (let i = 0; i < deps.length; i += 1000) {
      const chunk = deps.slice(i, i + 1000);
      const data = (await postJson(
        `${options.apiUrl}/v1/querybatch`,
        {
          queries: chunk.map((d) => ({
            package: { name: d.name, ecosystem: d.ecosystem },
            version: d.version,
          })),
        },
        options,
      )) as { results?: Array<{ vulns?: Array<{ id?: string }> }> };
      const results = data.results ?? [];
      if (results.length !== chunk.length)
        throw new Error("OSV returned an unexpected number of results");
      results.forEach((entry, index) => {
        const ids = (entry.vulns ?? [])
          .map((v) => v.id)
          .filter((id): id is string => typeof id === "string");
        if (ids.length > 0) result.matches.set(depKey(chunk[index]!), ids.slice(0, 50));
      });
    }
  } catch {
    return { ...result, status: "unavailable", matches: new Map() };
  }

  const ids = [...new Set([...result.matches.values()].flat())];
  const limit = options.maxAdvisories ?? 200;
  const queue = ids.slice(0, limit);
  result.missingDetails = Math.max(0, ids.length - limit);
  const workers = Array.from({ length: Math.min(6, queue.length) }, async () => {
    while (queue.length > 0 && !options.signal?.aborted) {
      const id = queue.shift()!;
      try {
        const vuln = (await getJson(
          `${options.apiUrl}/v1/vulns/${encodeURIComponent(id)}`,
          options,
        )) as OsvVuln;
        if (vuln?.id) result.advisories.set(id, advisoryFromOsv(vuln));
        else result.missingDetails += 1;
      } catch {
        result.missingDetails += 1;
      }
    }
  });
  await Promise.all(workers);
  return result;
}
