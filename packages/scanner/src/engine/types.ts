import type { FindingInput, PageMetrics, ScanKind, ScanSummary } from "@bugradar/shared";

import type { EngineSettings } from "../config";

export interface ScanTarget {
  scanId: string;
  kind: ScanKind;
  /** Where crawling starts (normally the verified origin). */
  startUrl: string;
  /** The hostname that passed domain verification. */
  verifiedHost: string;
  maxPages: number;
  respectRobots: boolean;
  /** Verification scans only. */
  targetUrl?: string;
  targetFingerprint?: string;
  targetDetector?: string;
  targetMetadata?: Record<string, unknown>;
}

export type ScanPhase =
  | "preflight"
  | "crawling"
  | "link_checks"
  | "downloading"
  | "reading_files"
  | "checking_dependencies"
  | "saving"
  | "done";

export interface ScanProgress {
  phase: ScanPhase;
  pagesDiscovered: number;
  pagesTested: number;
  findings: number;
  currentUrl?: string;
  /** Code checks: files read so far. */
  filesScanned?: number;
}

export interface PageRecord {
  url: string;
  normalizedUrl: string;
  statusCode?: number;
  finalUrl?: string;
  depth: number;
  title?: string;
  tested: boolean;
  skipReason?: string;
  loadMs?: number;
  findingsCount: number;
  /** Lab performance metrics (full scans with performance checks on). */
  metrics?: PageMetrics;
}

/** A finding plus engine-side data the worker resolves before storing it. */
export interface CollectedFinding extends FindingInput {
  normalizedUrl: string;
  /** Evidence entries whose screenshot is still in memory (evidence index → screenshot key). */
  attachments?: Array<{ evidenceIndex: number; key: string }>;
}

export interface ScanErrorRecord {
  url?: string;
  code: string;
  message: string;
}

export type ScanOutcome = "completed" | "partial" | "failed" | "cancelled";

export interface ScanOutput {
  status: ScanOutcome;
  summary: ScanSummary;
  findings: CollectedFinding[];
  pages: PageRecord[];
  screenshots: Map<string, Buffer>;
  errors: ScanErrorRecord[];
  fatal?: { code: string; message: string };
  /** Verification scans: true = still present, false = gone, null = could not tell. */
  reproduced?: boolean | null;
}

export interface RunScanHooks {
  signal?: AbortSignal;
  onProgress?: (progress: ScanProgress) => void;
  log?: (message: string, details?: Record<string, unknown>) => void;
}

export type EngineOptions = EngineSettings;
