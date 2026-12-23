import "server-only";

import { type ReportData, type ReportFinding, SEVERITY_RANK } from "@bugradar/shared";

import type { FindingRow, ReportRow } from "@/lib/data";
import { ACTIVE_STATUSES } from "@/lib/data";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const FINDING_COLUMNS =
  "id, website_id, detector, category, title, description, severity, confidence, status, url, reproduction_steps, expected, actual, remediation, browser, viewport, first_seen_at, last_seen_at, first_scan_id, last_scan_id";

export const MAX_REPORT_FINDINGS = 200;

/**
 * Findings for a new export report: unresolved ones (plus resolved, if asked)
 * for the website, or only those seen in one scan. Most severe first, capped
 * at the database's per-report limit.
 */
export async function selectFindingsForExport(input: {
  websiteId: string;
  scanId?: string;
  includeResolved: boolean;
}): Promise<{ ids: string[]; truncated: boolean }> {
  const supabase = await createSupabaseServerClient();
  const statuses = input.includeResolved ? [...ACTIVE_STATUSES, "resolved"] : ACTIVE_STATUSES;
  let query = supabase
    .from("findings")
    .select("id, severity, last_seen_at")
    .eq("website_id", input.websiteId)
    .in("status", statuses)
    .limit(2000);
  if (input.scanId)
    query = query.or(`first_scan_id.eq.${input.scanId},last_scan_id.eq.${input.scanId}`);
  const { data } = await query;
  const rows = (data ?? []) as Array<{
    id: string;
    severity: keyof typeof SEVERITY_RANK;
    last_seen_at: string;
  }>;
  rows.sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      b.last_seen_at.localeCompare(a.last_seen_at),
  );
  return {
    ids: rows.slice(0, MAX_REPORT_FINDINGS).map((r) => r.id),
    truncated: rows.length > MAX_REPORT_FINDINGS,
  };
}

/** Findings (RLS-scoped) converted to the report generators' shape, with evidence references. */
export async function loadReportFindings(
  websiteId: string,
  ids: readonly string[],
): Promise<ReportFinding[]> {
  if (ids.length === 0) return [];
  const supabase = await createSupabaseServerClient();
  const [{ data: findings }, { data: evidence }] = await Promise.all([
    supabase
      .from("findings")
      .select(FINDING_COLUMNS)
      .eq("website_id", websiteId)
      .in("id", ids as string[]),
    supabase
      .from("finding_evidence")
      .select("id, finding_id, kind, summary, storage_path, created_at")
      .in("finding_id", ids as string[])
      .order("created_at", { ascending: false })
      .limit(1000),
  ]);
  const byFinding = new Map<string, ReportFinding["evidence"]>();
  for (const e of (evidence ?? []) as Array<{
    id: string;
    finding_id: string;
    kind: string;
    summary: string;
    storage_path: string | null;
  }>) {
    const list = byFinding.get(e.finding_id) ?? [];
    if (list.length < 5) {
      list.push({
        kind: e.kind,
        summary: e.summary,
        reference: e.storage_path
          ? `Screenshot stored privately in BugRadar (evidence ${e.id.slice(0, 8)})`
          : null,
      });
      byFinding.set(e.finding_id, list);
    }
  }
  return ((findings ?? []) as FindingRow[]).map((f) => ({
    id: f.id,
    title: f.title,
    category: f.category,
    severity: f.severity,
    confidence: f.confidence,
    status: f.status,
    detector: f.detector,
    url: f.url,
    description: f.description,
    reproductionSteps: Array.isArray(f.reproduction_steps) ? f.reproduction_steps : [],
    expected: f.expected,
    actual: f.actual,
    remediation: f.remediation,
    browser: f.browser,
    viewport: f.viewport,
    evidence: byFinding.get(f.id) ?? [],
    firstSeenAt: f.first_seen_at,
    lastSeenAt: f.last_seen_at,
  }));
}

export async function buildReportData(report: ReportRow): Promise<ReportData> {
  const supabase = await createSupabaseServerClient();
  let scan: ReportData["scan"] = null;
  if (report.scan_id) {
    const { data } = await supabase
      .from("scans")
      .select("id, kind, status, started_at, completed_at, summary")
      .eq("id", report.scan_id)
      .maybeSingle();
    if (data) {
      const row = data as {
        id: string;
        kind: string;
        status: string;
        started_at: string | null;
        completed_at: string | null;
        summary: { pagesTested?: number } | null;
      };
      scan = {
        id: row.id,
        kind: row.kind,
        status: row.status,
        startedAt: row.started_at,
        completedAt: row.completed_at,
        pagesTested: row.summary?.pagesTested ?? null,
      };
    }
  }
  return {
    title: report.title,
    generatedAt: new Date().toISOString(),
    website: { name: report.websites?.name ?? "Website", origin: report.websites?.origin ?? "" },
    scan,
    findings: await loadReportFindings(report.website_id, report.finding_ids),
    includeDisclosureGuidance: true,
  };
}
