import { createClient } from "@supabase/supabase-js";

import type { ScanSummary } from "@bugradar/shared";

import type { CollectedFinding, PageRecord, ScanProgress } from "../engine/types";

export interface ClaimedJob {
  jobId: string;
  scanId: string;
  userId: string;
  websiteId: string;
  kind: "full" | "verification" | "repository";
  attempt: number;
  config: Record<string, unknown>;
  targetFindingId: string | null;
}

export interface UpsertResult {
  created: number;
  updated: number;
  reopened: number;
  stalePaths: string[];
}

export class QueueError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "QueueError";
  }
}

type FindingPayload = Omit<CollectedFinding, "attachments">;

/**
 * All worker <-> database traffic. Uses the Supabase secret key; every call is
 * a SECURITY DEFINER function that only the service role may execute.
 */
export class SupabaseQueue {
  private readonly client;

  constructor(
    url: string,
    secretKey: string,
    private readonly workerId: string,
    private readonly leaseSeconds = 120,
  ) {
    this.client = createClient(url, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { "x-client-info": "bugradar-scanner" } },
    });
  }

  private async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.client.rpc(fn, args);
    if (error)
      throw new QueueError(
        `${fn}: ${error.message}${error.details ? ` (${error.details})` : ""}`,
        error.code,
      );
    return data as T;
  }

  async claim(): Promise<ClaimedJob | null> {
    const data = await this.rpc<Array<Record<string, unknown>> | null>("claim_scan_job", {
      p_worker_id: this.workerId,
      p_lease_seconds: this.leaseSeconds,
    });
    const row = Array.isArray(data) ? data[0] : null;
    if (!row) return null;
    return {
      jobId: String(row.job_id),
      scanId: String(row.scan_id),
      userId: String(row.user_id),
      websiteId: String(row.website_id),
      kind: row.kind === "verification" || row.kind === "repository" ? row.kind : "full",
      attempt: Number(row.attempt ?? 1),
      config: (row.config as Record<string, unknown>) ?? {},
      targetFindingId: row.target_finding_id ? String(row.target_finding_id) : null,
    };
  }

  /** Returns the scan status ("cancel_requested" means stop) or "lost". */
  heartbeat(jobId: string, progress: ScanProgress | null): Promise<string> {
    return this.rpc<string>("heartbeat_scan_job", {
      p_job_id: jobId,
      p_worker_id: this.workerId,
      p_lease_seconds: this.leaseSeconds,
      p_progress: progress,
    });
  }

  async complete(
    jobId: string,
    outcome: "completed" | "partial" | "cancelled",
    summary: ScanSummary,
    errorMessage?: string,
  ) {
    await this.rpc("complete_scan_job", {
      p_job_id: jobId,
      p_worker_id: this.workerId,
      p_outcome: outcome,
      p_summary: summary,
      p_error_message: errorMessage ?? null,
    });
  }

  fail(jobId: string, code: string, message: string, retryable: boolean): Promise<string> {
    return this.rpc<string>("fail_scan_job", {
      p_job_id: jobId,
      p_worker_id: this.workerId,
      p_error_code: code.slice(0, 60),
      p_error_message: message.slice(0, 1000),
      p_retryable: retryable,
    });
  }

  async recordPages(scanId: string, pages: readonly PageRecord[]) {
    for (let i = 0; i < pages.length; i += 500) {
      await this.rpc("record_discovered_pages", {
        p_scan_id: scanId,
        p_pages: pages.slice(i, i + 500),
      });
    }
  }

  async upsertFindings(scanId: string, findings: readonly FindingPayload[]): Promise<UpsertResult> {
    const total: UpsertResult = { created: 0, updated: 0, reopened: 0, stalePaths: [] };
    for (let i = 0; i < findings.length; i += 200) {
      const result = await this.rpc<UpsertResult>("upsert_findings", {
        p_scan_id: scanId,
        p_findings: findings.slice(i, i + 200),
      });
      total.created += result.created;
      total.updated += result.updated;
      total.reopened += result.reopened;
      total.stalePaths.push(...(result.stalePaths ?? []));
    }
    return total;
  }

  /**
   * Resolves this repository's findings that the code check no longer saw
   * (only for parts of the check that ran completely) and settles a fix
   * verification. Returns { resolved, verification }.
   */
  finalizeRepositoryScan(
    scanId: string,
    filesComplete: boolean,
    dependenciesChecked: boolean,
  ): Promise<{ resolved: number; verification: string | null }> {
    return this.rpc("finalize_repository_scan", {
      p_scan_id: scanId,
      p_files_complete: filesComplete,
      p_dependencies_checked: dependenciesChecked,
    });
  }

  finalizeVerification(scanId: string, reproduced: boolean | null): Promise<string> {
    return this.rpc<string>("finalize_verification", {
      p_scan_id: scanId,
      p_reproduced: reproduced,
    });
  }

  async uploadEvidence(path: string, data: Buffer, contentType = "image/jpeg") {
    const { error } = await this.client.storage
      .from("evidence")
      .upload(path, data, { contentType, upsert: true });
    if (error) throw new QueueError(`evidence upload failed: ${error.message}`);
  }

  async removeEvidence(paths: readonly string[]) {
    for (let i = 0; i < paths.length; i += 100) {
      const { error } = await this.client.storage.from("evidence").remove(paths.slice(i, i + 100));
      if (error) throw new QueueError(`evidence cleanup failed: ${error.message}`);
    }
  }
}
