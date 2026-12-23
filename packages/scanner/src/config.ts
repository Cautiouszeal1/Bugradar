import { existsSync } from "node:fs";
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";

import { z } from "zod/v4";

import { DEFAULT_VIEWPORTS, type Viewport } from "@bugradar/shared";
import type { NetworkPolicy } from "@bugradar/shared/server";

const bool = z
  .enum(["true", "false", "1", "0", "yes", "no"])
  .transform((v) => v === "true" || v === "1" || v === "yes");

const schema = z.object({
  NODE_ENV: z.string().optional(),
  SUPABASE_URL: z.url().optional(),
  NEXT_PUBLIC_SUPABASE_URL: z.url().optional(),
  SUPABASE_SECRET_KEY: z.string().min(20).optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20).optional(), // legacy name, accepted as fallback
  SCANNER_WORKER_ID: z.string().min(1).max(100).optional(),
  SCANNER_MAX_PAGES: z.coerce.number().int().min(1).max(500).default(25),
  SCANNER_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(2),
  SCANNER_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(120_000).default(30_000),
  SCANNER_SCAN_TIMEOUT_MS: z.coerce.number().int().min(30_000).max(3_600_000).default(900_000),
  SCANNER_POLL_INTERVAL_MS: z.coerce.number().int().min(1_000).max(60_000).default(5_000),
  SCANNER_ALLOWED_PORTS: z.string().default("80,443"),
  SCANNER_CHECK_EXTERNAL_LINKS: bool.default(true),
  SCANNER_MAX_LINK_CHECKS: z.coerce.number().int().min(0).max(1_000).default(150),
  SCANNER_DEV_ALLOW_LOOPBACK: bool.default(false),
  SCANNER_CHROMIUM_EXECUTABLE_PATH: z.string().optional(),
  SCANNER_CHROMIUM_SANDBOX: z.enum(["auto", "true", "false"]).default("auto"),
  SCANNER_CHECK_SECURITY: bool.default(true),
  SCANNER_CHECK_PERFORMANCE: bool.default(true),
  SCANNER_CHECK_SEO: bool.default(true),
  SCANNER_REPO_ARCHIVE_URL: z
    .string()
    .refine((v) => v.includes("{owner}") && v.includes("{repo}"), "must contain {owner} and {repo}")
    .default("https://github.com/{owner}/{repo}/archive/HEAD.tar.gz"),
  SCANNER_REPO_RAW_URL: z
    .string()
    .refine(
      (v) => v.includes("{owner}") && v.includes("{repo}") && v.includes("{path}"),
      "must contain {owner}, {repo} and {path}",
    )
    .default("https://raw.githubusercontent.com/{owner}/{repo}/HEAD/{path}"),
  SCANNER_OSV_API_URL: z.url().default("https://api.osv.dev"),
  SCANNER_REPO_MAX_MB: z.coerce.number().int().min(1).max(500).default(50),
  NEXT_PUBLIC_APP_URL: z.url().optional(),
});

export interface ScannerConfig {
  supabaseUrl?: string;
  supabaseSecretKey?: string;
  workerId: string;
  pollIntervalMs: number;
  engine: EngineSettings;
}

export interface EngineSettings {
  maxPages: number;
  maxDepth: number;
  concurrency: number;
  navigationTimeoutMs: number;
  scanTimeoutMs: number;
  viewports: readonly Viewport[];
  checkExternalLinks: boolean;
  maxLinkChecks: number;
  maxRequestsPerPage: number;
  policy: NetworkPolicy;
  chromium: { executablePath?: string; sandbox: boolean };
  /** Where site owners can read about the crawler (shown in the User-Agent). */
  infoUrl: string;
  /** Optional passive checks run during full scans of verified websites. */
  checks: { security: boolean; performance: boolean; seo: boolean };
  repository: RepositorySettings;
}

export interface RepositorySettings {
  /** Tarball URL template with {owner} and {repo}. */
  archiveUrl: string;
  /** Raw file URL template with {owner}, {repo} and {path} (used for the ownership file). */
  rawUrl: string;
  /** OSV.dev API base URL. */
  osvApiUrl: string;
  /** Largest compressed archive the worker downloads. */
  maxArchiveBytes: number;
  timeoutMs: number;
}

export function parsePorts(value: string): number[] {
  const ports = value
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map(Number);
  if (ports.length === 0 || ports.some((p) => !Number.isInteger(p) || p < 1 || p > 65_535)) {
    throw new Error(
      `SCANNER_ALLOWED_PORTS must be a comma-separated list of ports, got "${value}".`,
    );
  }
  return [...new Set(ports)];
}

function resolveSandbox(setting: "auto" | "true" | "false"): boolean {
  if (setting === "true") return true;
  if (setting === "false") return false;
  // Chromium refuses to run its sandbox as root; containers should run as non-root.
  return typeof process.getuid === "function" ? process.getuid() !== 0 : true;
}

/** Loads packages/scanner/.env if present (no dotenv dependency needed). */
function loadDotEnv() {
  const path = fileURLToPath(new URL("../.env", import.meta.url));
  if (existsSync(path)) process.loadEnvFile(path);
}

export function loadScannerConfig(
  env: NodeJS.ProcessEnv = process.env,
  options: { loadEnvFile?: boolean } = {},
): ScannerConfig {
  if (options.loadEnvFile !== false) loadDotEnv();
  // Treat empty strings (e.g. "KEY=" in .env) as unset.
  const cleaned = Object.fromEntries(
    Object.entries(env).filter(([, v]) => v !== undefined && v !== ""),
  );
  const parsed = schema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid scanner configuration: ${issues}`);
  }
  const e = parsed.data;
  if (e.SCANNER_DEV_ALLOW_LOOPBACK && e.NODE_ENV === "production") {
    throw new Error(
      "Invalid scanner configuration: SCANNER_DEV_ALLOW_LOOPBACK must not be enabled when NODE_ENV=production.",
    );
  }
  // The crawler's User-Agent links to <app>/docs#crawler so site owners can
  // see who is visiting and why; in production it must point at your deployment.
  if (!e.NEXT_PUBLIC_APP_URL && e.NODE_ENV === "production") {
    throw new Error(
      "Invalid scanner configuration: set NEXT_PUBLIC_APP_URL to your BugRadar web address so the crawler's User-Agent links to its /docs#crawler page.",
    );
  }
  const appUrl = e.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  return {
    supabaseUrl: e.SUPABASE_URL ?? e.NEXT_PUBLIC_SUPABASE_URL,
    supabaseSecretKey: e.SUPABASE_SECRET_KEY ?? e.SUPABASE_SERVICE_ROLE_KEY,
    workerId: e.SCANNER_WORKER_ID ?? `worker-${hostname()}-${process.pid}`,
    pollIntervalMs: e.SCANNER_POLL_INTERVAL_MS,
    engine: {
      maxPages: e.SCANNER_MAX_PAGES,
      maxDepth: 4,
      concurrency: e.SCANNER_MAX_CONCURRENCY,
      navigationTimeoutMs: e.SCANNER_TIMEOUT_MS,
      scanTimeoutMs: e.SCANNER_SCAN_TIMEOUT_MS,
      viewports: DEFAULT_VIEWPORTS,
      checkExternalLinks: e.SCANNER_CHECK_EXTERNAL_LINKS,
      maxLinkChecks: e.SCANNER_MAX_LINK_CHECKS,
      maxRequestsPerPage: 400,
      policy: {
        allowedPorts: parsePorts(e.SCANNER_ALLOWED_PORTS),
        allowLoopback: e.SCANNER_DEV_ALLOW_LOOPBACK,
      },
      chromium: {
        executablePath: e.SCANNER_CHROMIUM_EXECUTABLE_PATH,
        sandbox: resolveSandbox(e.SCANNER_CHROMIUM_SANDBOX),
      },
      infoUrl: `${appUrl.replace(/\/$/, "")}/docs#crawler`,
      checks: {
        security: e.SCANNER_CHECK_SECURITY,
        performance: e.SCANNER_CHECK_PERFORMANCE,
        seo: e.SCANNER_CHECK_SEO,
      },
      repository: {
        archiveUrl: e.SCANNER_REPO_ARCHIVE_URL,
        rawUrl: e.SCANNER_REPO_RAW_URL,
        osvApiUrl: e.SCANNER_OSV_API_URL.replace(/\/$/, ""),
        maxArchiveBytes: e.SCANNER_REPO_MAX_MB * 1_048_576,
        timeoutMs: 120_000,
      },
    },
  };
}
