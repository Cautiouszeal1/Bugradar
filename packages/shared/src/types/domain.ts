// Central domain contracts. The database CHECK constraints in
// supabase/migrations use exactly these values; keep them in sync.

export const SEVERITIES = ["critical", "high", "medium", "low", "info"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const CONFIDENCES = ["confirmed", "likely", "informational"] as const;
export type Confidence = (typeof CONFIDENCES)[number];

export const FINDING_STATUSES = [
  "open",
  "acknowledged",
  "in_progress",
  "fixed_pending_verification",
  "resolved",
  "reopened",
  "ignored",
] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];

/** Statuses a person can set by hand. "reopened" and
 * "fixed_pending_verification" are set by the system (Verify fix, rescans). */
export const MANUAL_FINDING_STATUSES = [
  "open",
  "acknowledged",
  "in_progress",
  "resolved",
  "ignored",
] as const satisfies readonly FindingStatus[];
export type ManualFindingStatus = (typeof MANUAL_FINDING_STATUSES)[number];

export const CATEGORIES = [
  "availability",
  "javascript",
  "network",
  "forms_interactions",
  "responsive",
  "accessibility",
  "performance",
  "seo",
  "security",
  "repository",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const EVIDENCE_KINDS = [
  "screenshot",
  "console",
  "network",
  "http",
  "dom",
  "accessibility",
  "performance",
  "code",
  "other",
] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

export interface FindingEvidence {
  kind: EvidenceKind;
  summary: string;
  storagePath?: string;
  redactedDetails?: Record<string, unknown>;
}

export interface FindingInput {
  detector: string;
  category: Category;
  title: string;
  description: string;
  severity: Severity;
  confidence: Confidence;
  url: string;
  fingerprint: string;
  reproductionSteps: string[];
  expected?: string;
  actual?: string;
  remediation?: string;
  evidence: FindingEvidence[];
  /** e.g. "Chromium 149" */
  browser?: string;
  /** e.g. "375x812" or "375x812, 390x844" */
  viewport?: string;
  metadata?: Record<string, unknown>;
}

export type CheckState = "pass" | "warn" | "fail" | "n/a";

/** One line of a checklist shown on the website page (security headers, SEO). */
export interface CheckItem {
  id: string;
  label: string;
  state: CheckState;
  detail?: string;
}

export interface SecuritySummary {
  https: boolean;
  checks: CheckItem[];
  certificate?: { validTo: string; daysLeft: number; issuer?: string } | null;
}

/** Lab measurements from one page load in BugRadar's Chromium (desktop, unthrottled). */
export interface PageMetrics {
  score?: number | null;
  fcpMs?: number | null;
  lcpMs?: number | null;
  cls?: number | null;
  tbtMs?: number | null;
  ttfbMs?: number | null;
  loadMs?: number | null;
  bytes?: number | null;
  requests?: number | null;
}

export interface PerformanceSummary {
  pagesMeasured: number;
  medianScore: number | null;
  medianFcpMs: number | null;
  medianLcpMs: number | null;
  medianCls: number | null;
  medianTbtMs: number | null;
  medianBytes: number | null;
  slowestPage?: { url: string; score: number | null; lcpMs: number | null };
}

export interface SeoSummary {
  pagesChecked: number;
  checks: CheckItem[];
}

export interface RepositorySummary {
  fullName: string;
  commit: string | null;
  filesScanned: number;
  filesSkipped: number;
  truncated: boolean;
  lockfiles: string[];
  /** Packages found per ecosystem, e.g. { npm: 412, PyPI: 3 }. */
  dependencies: Record<string, number>;
  vulnerablePackages: number;
  advisories: number;
  secrets: number;
  codeIssues: number;
  workflowIssues: number;
  vulnerabilityDatabase: "ok" | "unavailable" | "no-dependencies";
}

export interface ScanSummary {
  pagesDiscovered: number;
  pagesTested: number;
  findingsCreated: number;
  findingsUpdated: number;
  errors: number;
  startedAt: string;
  completedAt?: string;
  linksChecked?: number;
  durationMs?: number;
  notes?: string[];
  verification?: { findingId: string; reproduced: boolean | null };
  security?: SecuritySummary;
  performance?: PerformanceSummary;
  seo?: SeoSummary;
  repository?: RepositorySummary;
  /** Findings marked resolved because a complete code check no longer found them. */
  findingsResolved?: number;
}

export const SCAN_KINDS = ["full", "verification", "repository"] as const;
export type ScanKind = (typeof SCAN_KINDS)[number];

export const SCAN_STATUSES = [
  "queued",
  "running",
  "cancel_requested",
  "cancelled",
  "completed",
  "partial",
  "failed",
] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];
export const ACTIVE_SCAN_STATUSES: readonly ScanStatus[] = [
  "queued",
  "running",
  "cancel_requested",
];

export const JOB_STATUSES = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "dead",
  "cancelled",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const VERIFICATION_METHODS = ["dns_txt", "html_file", "meta_tag"] as const;
export type VerificationMethod = (typeof VERIFICATION_METHODS)[number];

export const WEBSITE_VERIFICATION_STATES = [
  "unverified",
  "pending",
  "verified",
  "failed",
  "expired",
] as const;
export type WebsiteVerificationState = (typeof WEBSITE_VERIFICATION_STATES)[number];

export const CONTACT_TYPES = [
  "security_txt_contact",
  "security_policy",
  "contact_page",
  "support_page",
  "repository_security_policy",
] as const;
export type ContactType = (typeof CONTACT_TYPES)[number];

export const CONTACT_VERIFICATION_STATES = ["valid", "expired", "unverified", "invalid"] as const;
export type ContactVerificationState = (typeof CONTACT_VERIFICATION_STATES)[number];

export const REPORT_KINDS = ["export", "disclosure"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const DELIVERY_STATUSES = [
  "draft",
  "approved",
  "sent",
  "delivery_failed",
  "acknowledged",
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const NOTIFICATION_TYPES = [
  "scan_completed",
  "scan_partial",
  "scan_failed",
  "verification_passed",
  "verification_failed",
  "verification_inconclusive",
  "domain_verified",
  "system",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export interface Viewport {
  width: number;
  height: number;
  label: string;
}

/** Desktop first: the page is loaded once at desktop size, then resized. */
export const DEFAULT_VIEWPORTS: readonly Viewport[] = [
  { width: 1440, height: 900, label: "Desktop" },
  { width: 768, height: 1024, label: "Tablet" },
  { width: 390, height: 844, label: "Mobile" },
  { width: 375, height: 812, label: "Small mobile" },
];

export const VERIFICATION = {
  dnsRecordPrefix: "_bugradar-challenge",
  txtValuePrefix: "bugradar-verification=",
  htmlFilePath: "/bugradar-verification.html",
  metaName: "bugradar-verification",
  tokenTtlDays: 7,
} as const;

export const CRAWLER_TOKEN = "BugRadarBot";
export const CRAWLER_VERSION = "0.1";
