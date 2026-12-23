import "server-only";

import {
  type Category,
  type Confidence,
  type ContactType,
  type DeliveryStatus,
  type FindingFilters,
  type FindingStatus,
  type PageMetrics,
  type ReportKind,
  type ScanKind,
  type ScanStatus,
  type ScanSummary,
  SEVERITIES,
  type Severity,
} from "@bugradar/shared";

import { createSupabaseServerClient } from "@/lib/supabase/server";

// Row shapes for what the dashboard reads (RLS limits every query to the
// signed-in user's rows).

export interface WebsiteRow {
  id: string;
  name: string;
  origin: string;
  hostname: string;
  verification_status: "unverified" | "pending" | "verified" | "failed" | "expired";
  verification_method: string | null;
  verified_at: string | null;
  respect_robots: boolean;
  max_pages: number;
  created_at: string;
}

export interface VerificationRow {
  id: string;
  website_id: string;
  method: "dns_txt" | "html_file" | "meta_tag";
  token: string;
  status: string;
  attempts: number;
  last_error: string | null;
  last_checked_at: string | null;
  expires_at: string;
  created_at: string;
}

export interface ScanProgressJson {
  phase?: string;
  pagesDiscovered?: number;
  pagesTested?: number;
  findings?: number;
  currentUrl?: string;
  filesScanned?: number;
  attempt?: number;
  lastError?: string;
}

export interface ScanRow {
  id: string;
  website_id: string;
  kind: ScanKind;
  status: ScanStatus;
  progress: ScanProgressJson;
  summary: ScanSummary | null;
  config: Record<string, unknown>;
  error_code: string | null;
  error_message: string | null;
  requested_at: string;
  started_at: string | null;
  completed_at: string | null;
  target_finding_id: string | null;
  websites?: { name: string } | null;
}

export interface PageRow {
  id: string;
  url: string;
  status_code: number | null;
  title: string | null;
  tested: boolean;
  skip_reason: string | null;
  load_ms: number | null;
  findings_count: number;
  depth: number;
  metrics: PageMetrics | null;
}

export interface RepositoryRow {
  id: string;
  website_id: string;
  provider: "github";
  owner: string;
  name: string;
  verification_token: string;
  verification_status: "pending" | "verified" | "failed";
  verified_at: string | null;
  last_checked_at: string | null;
  last_error: string | null;
  created_at: string;
}

export interface FindingRow {
  id: string;
  website_id: string;
  detector: string;
  category: Category;
  title: string;
  description: string;
  severity: Severity;
  confidence: Confidence;
  status: FindingStatus;
  url: string;
  reproduction_steps: string[];
  expected: string | null;
  actual: string | null;
  remediation: string | null;
  browser: string | null;
  viewport: string | null;
  metadata: Record<string, unknown>;
  occurrence_count: number;
  first_seen_at: string;
  last_seen_at: string;
  resolved_at: string | null;
  first_scan_id: string | null;
  last_scan_id: string | null;
  websites?: { name: string; origin: string } | null;
}

export interface EvidenceRow {
  id: string;
  scan_id: string | null;
  kind: string;
  summary: string;
  storage_path: string | null;
  redacted_details: Record<string, unknown> | null;
  created_at: string;
  signedUrl?: string | null;
}

export interface FindingEventRow {
  id: string;
  actor: "user" | "system";
  event_type: string;
  from_status: string | null;
  to_status: string | null;
  scan_id: string | null;
  note: string | null;
  created_at: string;
}

export interface CommentRow {
  id: string;
  body: string;
  created_at: string;
}

export interface ContactRow {
  id: string;
  website_id: string;
  contact_type: ContactType;
  value: string;
  value_kind: "email" | "url" | "phone";
  source_url: string;
  verification_state: string;
  intended_for_security: boolean;
  details: Record<string, unknown>;
  discovered_at: string;
}

export interface ReportRow {
  id: string;
  website_id: string;
  scan_id: string | null;
  kind: ReportKind;
  title: string;
  finding_ids: string[];
  include_resolved: boolean;
  contact_id: string | null;
  body_markdown: string | null;
  delivery_status: DeliveryStatus | null;
  delivery_error: string | null;
  approved_at: string | null;
  sent_at: string | null;
  acknowledged_at: string | null;
  created_at: string;
  updated_at: string;
  websites?: { name: string; origin: string } | null;
}

export interface NotificationRow {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

export interface UsageInfo {
  plan: string;
  planLabel: string;
  limits: {
    max_websites: number;
    max_verified_websites: number;
    max_scans_per_day: number;
    max_verification_scans_per_day: number;
    max_pages_per_scan: number;
    max_concurrent_scans: number;
    min_minutes_between_scans: number;
    max_repositories?: number;
    max_repository_scans_per_day?: number;
  };
  websites: number;
  verifiedWebsites: number;
  repositories?: number;
  scansToday: number;
  verificationScansToday: number;
  repositoryScansToday?: number;
  activeScans: number;
}

const WEBSITE_COLUMNS =
  "id, name, origin, hostname, verification_status, verification_method, verified_at, respect_robots, max_pages, created_at";
const SCAN_COLUMNS =
  "id, website_id, kind, status, progress, summary, config, error_code, error_message, requested_at, started_at, completed_at, target_finding_id";
const FINDING_COLUMNS =
  "id, website_id, detector, category, title, description, severity, confidence, status, url, reproduction_steps, expected, actual, remediation, browser, viewport, metadata, occurrence_count, first_seen_at, last_seen_at, resolved_at, first_scan_id, last_scan_id";

export const ACTIVE_STATUSES: FindingStatus[] = [
  "open",
  "acknowledged",
  "in_progress",
  "fixed_pending_verification",
  "reopened",
];

async function db() {
  return createSupabaseServerClient();
}

export async function listWebsites(): Promise<WebsiteRow[]> {
  const supabase = await db();
  const { data } = await supabase
    .from("websites")
    .select(WEBSITE_COLUMNS)
    .order("created_at", { ascending: true });
  return (data ?? []) as WebsiteRow[];
}

export async function getWebsite(id: string): Promise<WebsiteRow | null> {
  const supabase = await db();
  const { data } = await supabase
    .from("websites")
    .select(WEBSITE_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  return (data as WebsiteRow | null) ?? null;
}

export async function getLatestVerification(websiteId: string): Promise<VerificationRow | null> {
  const supabase = await db();
  const { data } = await supabase
    .from("domain_verifications")
    .select(
      "id, website_id, method, token, status, attempts, last_error, last_checked_at, expires_at, created_at",
    )
    .eq("website_id", websiteId)
    .in("status", ["pending", "verified", "expired"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as VerificationRow | null) ?? null;
}

export async function listScans(
  options: { websiteId?: string; limit?: number } = {},
): Promise<ScanRow[]> {
  const supabase = await db();
  let query = supabase
    .from("scans")
    .select(`${SCAN_COLUMNS}, websites(name)`)
    .order("requested_at", { ascending: false })
    .limit(options.limit ?? 50);
  if (options.websiteId) query = query.eq("website_id", options.websiteId);
  const { data } = await query;
  return (data ?? []) as unknown as ScanRow[];
}

const REPOSITORY_COLUMNS =
  "id, website_id, provider, owner, name, verification_token, verification_status, verified_at, last_checked_at, last_error, created_at";

export async function listRepositories(websiteId?: string): Promise<RepositoryRow[]> {
  const supabase = await db();
  let query = supabase
    .from("website_repositories")
    .select(REPOSITORY_COLUMNS)
    .order("created_at", { ascending: true })
    .limit(50);
  if (websiteId) query = query.eq("website_id", websiteId);
  const { data } = await query;
  return (data ?? []) as RepositoryRow[];
}

export async function getRepository(id: string): Promise<RepositoryRow | null> {
  const supabase = await db();
  const { data } = await supabase
    .from("website_repositories")
    .select(REPOSITORY_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  return (data as RepositoryRow | null) ?? null;
}

export async function getScan(id: string): Promise<ScanRow | null> {
  const supabase = await db();
  const { data } = await supabase
    .from("scans")
    .select(`${SCAN_COLUMNS}, websites(name)`)
    .eq("id", id)
    .maybeSingle();
  return (data as unknown as ScanRow | null) ?? null;
}

export async function listScanPages(scanId: string): Promise<PageRow[]> {
  const supabase = await db();
  const { data } = await supabase
    .from("discovered_pages")
    .select(
      "id, url, status_code, title, tested, skip_reason, load_ms, findings_count, depth, metrics",
    )
    .eq("scan_id", scanId)
    .order("tested", { ascending: false })
    .order("depth", { ascending: true })
    .limit(300);
  return (data ?? []) as PageRow[];
}

/** Findings first detected in a scan, and findings with evidence from it. */
export async function listScanFindings(
  scanId: string,
): Promise<{ created: FindingRow[]; seen: FindingRow[] }> {
  const supabase = await db();
  const [created, evidence] = await Promise.all([
    supabase.from("findings").select(FINDING_COLUMNS).eq("first_scan_id", scanId).limit(500),
    supabase.from("finding_evidence").select("finding_id").eq("scan_id", scanId).limit(2000),
  ]);
  const createdRows = (created.data ?? []) as FindingRow[];
  const createdIds = new Set(createdRows.map((f) => f.id));
  const seenIds = [
    ...new Set(((evidence.data ?? []) as Array<{ finding_id: string }>).map((e) => e.finding_id)),
  ].filter((id) => !createdIds.has(id));
  let seen: FindingRow[] = [];
  if (seenIds.length > 0) {
    const { data } = await supabase
      .from("findings")
      .select(FINDING_COLUMNS)
      .in("id", seenIds.slice(0, 500));
    seen = (data ?? []) as FindingRow[];
  }
  return { created: createdRows, seen };
}

export const FINDINGS_PAGE_SIZE = 50;

export async function listFindings(
  filters: FindingFilters,
): Promise<{ rows: FindingRow[]; total: number }> {
  const supabase = await db();
  const page = filters.page ?? 1;
  let query = supabase
    .from("findings")
    .select(`${FINDING_COLUMNS}, websites(name, origin)`, { count: "exact" })
    .order("last_seen_at", { ascending: false })
    .range((page - 1) * FINDINGS_PAGE_SIZE, page * FINDINGS_PAGE_SIZE - 1);
  if (filters.website) query = query.eq("website_id", filters.website);
  if (filters.severity) query = query.eq("severity", filters.severity);
  if (filters.confidence) query = query.eq("confidence", filters.confidence);
  if (filters.category) query = query.eq("category", filters.category);
  if (filters.status === "active" || !filters.status) query = query.in("status", ACTIVE_STATUSES);
  else query = query.eq("status", filters.status);
  if (filters.q) query = query.ilike("title", `%${filters.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
  const { data, count } = await query;
  return { rows: (data ?? []) as unknown as FindingRow[], total: count ?? 0 };
}

export async function getFinding(id: string): Promise<FindingRow | null> {
  const supabase = await db();
  const { data } = await supabase
    .from("findings")
    .select(`${FINDING_COLUMNS}, websites(name, origin)`)
    .eq("id", id)
    .maybeSingle();
  return (data as unknown as FindingRow | null) ?? null;
}

export async function getFindingDetails(id: string) {
  const supabase = await db();
  const [evidence, events, comments, verifications] = await Promise.all([
    supabase
      .from("finding_evidence")
      .select("id, scan_id, kind, summary, storage_path, redacted_details, created_at")
      .eq("finding_id", id)
      .order("created_at", { ascending: false })
      .limit(30),
    supabase
      .from("finding_events")
      .select("id, actor, event_type, from_status, to_status, scan_id, note, created_at")
      .eq("finding_id", id)
      .order("created_at", { ascending: false })
      .limit(50),
    supabase
      .from("issue_comments")
      .select("id, body, created_at")
      .eq("finding_id", id)
      .order("created_at", { ascending: true })
      .limit(100),
    supabase
      .from("scans")
      .select(SCAN_COLUMNS)
      .eq("target_finding_id", id)
      .order("requested_at", { ascending: false })
      .limit(10),
  ]);
  const evidenceRows = (evidence.data ?? []) as EvidenceRow[];
  const paths = [
    ...new Set(evidenceRows.map((e) => e.storage_path).filter((p): p is string => Boolean(p))),
  ];
  if (paths.length > 0) {
    // Short-lived signed URLs; storage RLS only signs paths in the user's own folder.
    const { data: signed } = await supabase.storage.from("evidence").createSignedUrls(paths, 300);
    const byPath = new Map<string, string>();
    for (const entry of signed ?? [])
      if (entry.path && entry.signedUrl) byPath.set(entry.path, entry.signedUrl);
    for (const row of evidenceRows)
      if (row.storage_path) row.signedUrl = byPath.get(row.storage_path) ?? null;
  }
  return {
    evidence: evidenceRows,
    events: (events.data ?? []) as FindingEventRow[],
    comments: (comments.data ?? []) as CommentRow[],
    verifications: (verifications.data ?? []) as ScanRow[],
  };
}

export async function listContacts(websiteId?: string): Promise<ContactRow[]> {
  const supabase = await db();
  let query = supabase
    .from("developer_contacts")
    .select(
      "id, website_id, contact_type, value, value_kind, source_url, verification_state, intended_for_security, details, discovered_at",
    )
    .order("intended_for_security", { ascending: false })
    .order("discovered_at", { ascending: false })
    .limit(200);
  if (websiteId) query = query.eq("website_id", websiteId);
  const { data } = await query;
  return (data ?? []) as ContactRow[];
}

const REPORT_COLUMNS =
  "id, website_id, scan_id, kind, title, finding_ids, include_resolved, contact_id, body_markdown, delivery_status, delivery_error, approved_at, sent_at, acknowledged_at, created_at, updated_at, websites(name, origin)";

export async function listReports(): Promise<ReportRow[]> {
  const supabase = await db();
  const { data } = await supabase
    .from("reports")
    .select(REPORT_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(100);
  return (data ?? []) as unknown as ReportRow[];
}

export async function getReport(id: string): Promise<ReportRow | null> {
  const supabase = await db();
  const { data } = await supabase.from("reports").select(REPORT_COLUMNS).eq("id", id).maybeSingle();
  return (data as unknown as ReportRow | null) ?? null;
}

export async function listNotifications(limit = 50): Promise<NotificationRow[]> {
  const supabase = await db();
  const { data } = await supabase
    .from("notifications")
    .select("id, type, title, body, link, read_at, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []) as NotificationRow[];
}

export async function unreadNotificationCount(): Promise<number> {
  const supabase = await db();
  const { count } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .is("read_at", null);
  return count ?? 0;
}

export async function getUsage(): Promise<UsageInfo | null> {
  const supabase = await db();
  const { data, error } = await supabase.rpc("get_usage");
  if (error || !data) return null;
  return data as UsageInfo;
}

export async function getProfile(): Promise<{
  display_name: string | null;
  notification_prefs: Record<string, boolean>;
  plan: string;
} | null> {
  const supabase = await db();
  const { data } = await supabase
    .from("profiles")
    .select("display_name, notification_prefs, plan")
    .maybeSingle();
  return (
    (data as {
      display_name: string | null;
      notification_prefs: Record<string, boolean>;
      plan: string;
    } | null) ?? null
  );
}

export async function listAuditLog(limit = 20) {
  const supabase = await db();
  const { data } = await supabase
    .from("audit_logs")
    .select("id, action, target_type, metadata, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []) as Array<{
    id: number;
    action: string;
    target_type: string | null;
    metadata: Record<string, unknown>;
    created_at: string;
  }>;
}

// ---------------------------------------------------------------------------
// Overview metrics (all computed from real rows; nothing is hard-coded)
// ---------------------------------------------------------------------------
export interface OverviewData {
  websites: number;
  verifiedWebsites: number;
  scansCompleted: number;
  confirmedFindings: number;
  potentialFindings: number;
  criticalHigh: number;
  resolvedFindings: number;
  severity: Array<{ severity: Severity; count: number }>;
  trend: Array<{ day: string; opened: number; resolved: number }>;
  health: Array<{ label: string; issues: number; pages: number }>;
  recentScans: ScanRow[];
}

const dayLabel = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });

export async function getOverview(now: Date = new Date()): Promise<OverviewData> {
  const supabase = await db();
  const [websites, completed, findings, scans] = await Promise.all([
    supabase.from("websites").select("id, verification_status"),
    supabase
      .from("scans")
      .select("id", { count: "exact", head: true })
      .in("status", ["completed", "partial"]),
    supabase
      .from("findings")
      .select("severity, status, confidence, first_seen_at, resolved_at")
      .limit(10000),
    supabase
      .from("scans")
      .select(`${SCAN_COLUMNS}, websites(name)`)
      .order("requested_at", { ascending: false })
      .limit(60),
  ]);
  const siteRows = (websites.data ?? []) as Array<{ verification_status: string }>;
  const findingRows = (findings.data ?? []) as Array<{
    severity: Severity;
    status: FindingStatus;
    confidence: Confidence;
    first_seen_at: string;
    resolved_at: string | null;
  }>;
  const scanRows = (scans.data ?? []) as unknown as ScanRow[];
  const active = findingRows.filter((f) => ACTIVE_STATUSES.includes(f.status));

  const days: OverviewData["trend"] = [];
  const index = new Map<string, number>();
  for (let i = 29; i >= 0; i--) {
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i))
      .toISOString()
      .slice(0, 10);
    index.set(day, days.length);
    days.push({ day, opened: 0, resolved: 0 });
  }
  for (const f of findingRows) {
    const opened = index.get(f.first_seen_at.slice(0, 10));
    if (opened !== undefined) days[opened]!.opened += 1;
    const resolved = f.resolved_at ? index.get(f.resolved_at.slice(0, 10)) : undefined;
    if (resolved !== undefined) days[resolved]!.resolved += 1;
  }

  const health = scanRows
    .filter(
      (s) => s.kind === "full" && (s.status === "completed" || s.status === "partial") && s.summary,
    )
    .slice(0, 12)
    .reverse()
    .map((s) => ({
      label: `${s.websites?.name ?? "Site"}, ${dayLabel.format(new Date(s.requested_at))}`,
      issues: (s.summary?.findingsCreated ?? 0) + (s.summary?.findingsUpdated ?? 0),
      pages: s.summary?.pagesTested ?? 0,
    }));

  return {
    websites: siteRows.length,
    verifiedWebsites: siteRows.filter((s) => s.verification_status === "verified").length,
    scansCompleted: completed.count ?? 0,
    confirmedFindings: active.filter((f) => f.confidence === "confirmed").length,
    potentialFindings: active.filter((f) => f.confidence !== "confirmed").length,
    criticalHigh: active.filter((f) => f.severity === "critical" || f.severity === "high").length,
    resolvedFindings: findingRows.filter((f) => f.status === "resolved").length,
    severity: SEVERITIES.map((severity) => ({
      severity,
      count: active.filter((f) => f.severity === severity).length,
    })),
    trend: days,
    health,
    recentScans: scanRows.slice(0, 6),
  };
}
