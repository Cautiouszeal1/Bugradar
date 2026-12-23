// Turns one claimed job into a scan run and stores the results.

import { z } from "zod/v4";

import { findingInputSchema } from "@bugradar/shared";

import type { EngineSettings } from "./config";
import { runScan } from "./engine/scan-engine";
import type { CollectedFinding, ScanOutput, ScanProgress, ScanTarget } from "./engine/types";
import type { ClaimedJob, SupabaseQueue } from "./queue/supabase-queue";
import { type RepositoryTarget, runRepositoryScan } from "./repository/scan";

const jobConfigSchema = z.object({
  origin: z.string().regex(/^https?:\/\//),
  hostname: z.string().min(1).max(253),
  maxPages: z.number().int().min(1).max(500).default(25),
  respectRobots: z.boolean().default(true),
  targetUrl: z.string().optional(),
  targetFingerprint: z.string().optional(),
  targetDetector: z.string().optional(),
  targetMetadata: z.record(z.string(), z.unknown()).optional(),
});

const repositoryConfigSchema = z.object({
  repositoryId: z.uuid(),
  provider: z.literal("github"),
  owner: z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/),
  name: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,100}$/)
    .refine((n) => n !== "." && n !== ".."),
  targetFingerprint: z.string().optional(),
  targetDetector: z.string().optional(),
});

export type Logger = (message: string, details?: Record<string, unknown>) => void;

export function repositoryTargetFromJob(job: ClaimedJob): RepositoryTarget {
  const config = repositoryConfigSchema.parse(job.config);
  return {
    scanId: job.scanId,
    repositoryId: config.repositoryId,
    owner: config.owner,
    name: config.name,
    targetFingerprint: config.targetFingerprint,
    targetDetector: config.targetDetector,
  };
}

export function targetFromJob(job: ClaimedJob): ScanTarget {
  const config = jobConfigSchema.parse(job.config);
  return {
    scanId: job.scanId,
    kind: job.kind,
    startUrl: config.origin,
    verifiedHost: config.hostname,
    maxPages: config.maxPages,
    respectRobots: config.respectRobots,
    targetUrl: config.targetUrl,
    targetFingerprint: config.targetFingerprint,
    targetDetector: config.targetDetector,
    targetMetadata: config.targetMetadata,
  };
}

/** Uploads screenshots, fills in storage paths and drops anything invalid. */
async function prepareFindings(
  job: ClaimedJob,
  output: Pick<ScanOutput, "screenshots" | "findings">,
  queue: JobQueue,
  log: Logger,
) {
  const paths = new Map<string, string>();
  for (const [key, data] of output.screenshots) {
    const path = `${job.userId}/${job.websiteId}/${job.scanId}/${key}.jpg`;
    try {
      await queue.uploadEvidence(path, data);
      paths.set(key, path);
    } catch (error) {
      log("screenshot upload failed", { error: String(error) });
    }
  }
  const valid: Array<Omit<CollectedFinding, "attachments">> = [];
  for (const finding of output.findings) {
    const { attachments, ...rest } = finding;
    const evidence = rest.evidence.map((e) => ({ ...e }));
    for (const a of attachments ?? []) {
      const path = paths.get(a.key);
      if (path && evidence[a.evidenceIndex]) evidence[a.evidenceIndex]!.storagePath = path;
    }
    // Screenshot evidence whose upload failed is dropped rather than left dangling.
    const candidate = {
      ...rest,
      evidence: evidence.filter((e) => e.kind !== "screenshot" || e.storagePath),
    };
    const parsed = findingInputSchema.safeParse(candidate);
    if (parsed.success) valid.push(candidate);
    else
      log("dropping invalid finding", {
        detector: rest.detector,
        issues: parsed.error.issues.slice(0, 3),
      });
  }
  return valid;
}

export type JobQueue = Pick<
  SupabaseQueue,
  | "heartbeat"
  | "complete"
  | "fail"
  | "recordPages"
  | "upsertFindings"
  | "finalizeVerification"
  | "finalizeRepositoryScan"
  | "uploadEvidence"
  | "removeEvidence"
>;

export async function processJob(
  job: ClaimedJob,
  queue: JobQueue,
  settings: EngineSettings,
  log: Logger,
  shutdown: AbortSignal,
  options: { heartbeatMs?: number } = {},
): Promise<void> {
  const controller = new AbortController();
  const onShutdown = () => controller.abort("shutdown");
  shutdown.addEventListener("abort", onShutdown, { once: true });
  let progress: ScanProgress | null = null;
  let heartbeatBusy = false;
  const heartbeat = setInterval(() => {
    if (heartbeatBusy) return;
    heartbeatBusy = true;
    queue
      .heartbeat(job.jobId, progress)
      .then((status) => {
        if (status === "cancel_requested") controller.abort("cancelled");
        else if (status === "lost") controller.abort("lease_lost");
      })
      .catch((error) => log("heartbeat failed", { error: String(error) }))
      .finally(() => {
        heartbeatBusy = false;
      });
  }, options.heartbeatMs ?? 20_000);

  try {
    if (job.kind === "repository") {
      await processRepositoryJob(job, queue, settings, log, controller.signal, (p) => {
        progress = p;
      });
      return;
    }
    const target = targetFromJob(job);
    log("scan started", {
      scanId: job.scanId,
      kind: job.kind,
      attempt: job.attempt,
      url: target.targetUrl ?? target.startUrl,
    });
    const output = await runScan(target, settings, {
      signal: controller.signal,
      onProgress: (p) => {
        progress = p;
      },
      log,
    });

    const reason = controller.signal.aborted ? String(controller.signal.reason) : null;
    if (reason === "lease_lost") {
      log("lease lost; another worker owns this job now", { scanId: job.scanId });
      return;
    }
    if (reason === "shutdown") {
      await queue.fail(
        job.jobId,
        "WORKER_SHUTDOWN",
        "The worker stopped during the scan; it will be retried.",
        true,
      );
      return;
    }
    if (reason === "cancelled") {
      await queue.complete(job.jobId, "cancelled", output.summary, "Cancelled by the user.");
      log("scan cancelled", { scanId: job.scanId });
      return;
    }

    if (output.status === "failed") {
      await queue.recordPages(job.scanId, output.pages).catch(() => undefined);
      await queue.fail(
        job.jobId,
        output.fatal?.code ?? "SCAN_FAILED",
        output.fatal?.message ?? "The scan failed.",
        false,
      );
      log("scan failed", { scanId: job.scanId, code: output.fatal?.code });
      return;
    }

    const findings = await prepareFindings(job, output, queue, log);
    await queue.recordPages(job.scanId, output.pages);
    const counts = await queue.upsertFindings(job.scanId, findings);
    if (counts.stalePaths.length > 0) {
      await queue
        .removeEvidence(counts.stalePaths)
        .catch((error) => log("evidence cleanup failed", { error: String(error) }));
    }
    if (job.kind === "verification") {
      const result = await queue.finalizeVerification(job.scanId, output.reproduced ?? null);
      log("verification finished", { scanId: job.scanId, result });
    }
    const summary = {
      ...output.summary,
      findingsCreated: counts.created,
      findingsUpdated: counts.updated,
      ...(output.summary.verification && job.targetFindingId
        ? {
            verification: { findingId: job.targetFindingId, reproduced: output.reproduced ?? null },
          }
        : {}),
    };
    await queue.complete(
      job.jobId,
      output.status === "partial" ? "partial" : "completed",
      summary,
      output.summary.notes?.length ? output.summary.notes.join(" ") : undefined,
    );
    log("scan finished", {
      scanId: job.scanId,
      status: output.status,
      findings: findings.length,
      pages: output.summary.pagesTested,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log("scan crashed", { scanId: job.scanId, error: message });
    const retryable = !(error instanceof z.ZodError);
    await queue
      .fail(job.jobId, retryable ? "WORKER_ERROR" : "INVALID_JOB", message, retryable)
      .catch((e) => log("could not record failure", { error: String(e) }));
  } finally {
    clearInterval(heartbeat);
    shutdown.removeEventListener("abort", onShutdown);
  }
}

async function processRepositoryJob(
  job: ClaimedJob,
  queue: JobQueue,
  settings: EngineSettings,
  log: Logger,
  signal: AbortSignal,
  onProgress: (p: ScanProgress) => void,
): Promise<void> {
  const target = repositoryTargetFromJob(job);
  log("code check started", {
    scanId: job.scanId,
    repository: `${target.owner}/${target.name}`,
    attempt: job.attempt,
  });
  const output = await runRepositoryScan(target, settings, { signal, onProgress, log });

  const reason = signal.aborted ? String(signal.reason) : null;
  if (reason === "lease_lost") {
    log("lease lost; another worker owns this job now", { scanId: job.scanId });
    return;
  }
  if (reason === "shutdown") {
    await queue.fail(
      job.jobId,
      "WORKER_SHUTDOWN",
      "The worker stopped during the code check; it will be retried.",
      true,
    );
    return;
  }
  if (reason === "cancelled") {
    await queue.complete(job.jobId, "cancelled", output.summary, "Cancelled by the user.");
    return;
  }
  if (output.status === "failed") {
    // Not-found and invalid-archive errors won't change on a retry; network errors might.
    const retryable = output.fatal?.code === "REPOSITORY_DOWNLOAD_FAILED";
    await queue.fail(
      job.jobId,
      output.fatal?.code ?? "CODE_CHECK_FAILED",
      output.fatal?.message ?? "The code check failed.",
      retryable,
    );
    log("code check failed", { scanId: job.scanId, code: output.fatal?.code });
    return;
  }

  const findings = await prepareFindings(
    job,
    { screenshots: new Map(), findings: output.findings },
    queue,
    log,
  );
  const counts = await queue.upsertFindings(job.scanId, findings);
  if (counts.stalePaths.length > 0)
    await queue
      .removeEvidence(counts.stalePaths)
      .catch((error) => log("evidence cleanup failed", { error: String(error) }));
  const finalized = await queue.finalizeRepositoryScan(
    job.scanId,
    output.filesComplete,
    output.dependenciesChecked,
  );
  await queue.complete(
    job.jobId,
    output.status === "partial" ? "partial" : "completed",
    {
      ...output.summary,
      findingsCreated: counts.created,
      findingsUpdated: counts.updated,
      findingsResolved: finalized.resolved,
      ...(job.targetFindingId
        ? {
            verification: { findingId: job.targetFindingId, reproduced: output.reproduced ?? null },
          }
        : {}),
    },
    output.summary.notes?.length ? output.summary.notes.join(" ") : undefined,
  );
  log("code check finished", {
    scanId: job.scanId,
    status: output.status,
    findings: findings.length,
    resolved: finalized.resolved,
    verification: finalized.verification,
  });
}
