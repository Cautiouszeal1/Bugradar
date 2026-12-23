// Worker job lifecycle against a fake queue and the fixture site: success,
// cancellation, shutdown (released for retry), invalid jobs, verification.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DEFAULT_VIEWPORTS, findingInputSchema, type ScanSummary } from "@bugradar/shared";

import type { EngineSettings } from "../../packages/scanner/src/config";
import type { ClaimedJob } from "../../packages/scanner/src/queue/supabase-queue";
import { type JobQueue, processJob } from "../../packages/scanner/src/worker";
// @ts-expect-error -- plain JavaScript fixture server
import { startFixtureServer } from "../fixtures/server.mjs";

let fx: { url: string; port: number; close(): Promise<void> };
let settings: EngineSettings;

class FakeQueue implements JobQueue {
  calls: string[] = [];
  heartbeatStatus = "running";
  findings: Array<Record<string, unknown>> = [];
  summary: ScanSummary | null = null;
  uploads: string[] = [];

  async heartbeat() {
    this.calls.push("heartbeat");
    return this.heartbeatStatus;
  }
  async complete(_jobId: string, outcome: string, summary: ScanSummary) {
    this.calls.push(`complete:${outcome}`);
    this.summary = summary;
  }
  async fail(_jobId: string, code: string, _message: string, retryable: boolean) {
    this.calls.push(`fail:${code}:${retryable}`);
    return retryable ? "retrying" : "dead";
  }
  async recordPages() {
    this.calls.push("pages");
  }
  async upsertFindings(_scanId: string, findings: readonly unknown[]) {
    this.calls.push("upsert");
    this.findings = findings as Array<Record<string, unknown>>;
    return { created: findings.length, updated: 0, reopened: 0, stalePaths: [] };
  }
  async finalizeVerification(_scanId: string, reproduced: boolean | null) {
    this.calls.push(`finalize:${reproduced}`);
    return reproduced ? "reopened" : "resolved";
  }
  async finalizeRepositoryScan(
    _scanId: string,
    filesComplete: boolean,
    dependenciesChecked: boolean,
  ) {
    this.calls.push(`finalize-repository:${filesComplete}:${dependenciesChecked}`);
    return { resolved: 0, verification: null };
  }
  async uploadEvidence(path: string) {
    this.uploads.push(path);
  }
  async removeEvidence() {}
}

const silent = () => undefined;

function job(
  overrides: Partial<ClaimedJob> = {},
  config: Record<string, unknown> = {},
): ClaimedJob {
  return {
    jobId: "job-1",
    scanId: "scan-1",
    userId: "user-1",
    websiteId: "site-1",
    kind: "full",
    attempt: 1,
    targetFindingId: null,
    config: { origin: fx.url, hostname: "127.0.0.1", maxPages: 3, respectRobots: true, ...config },
    ...overrides,
  };
}

beforeAll(async () => {
  fx = await startFixtureServer();
  settings = {
    maxPages: 3,
    maxDepth: 2,
    concurrency: 2,
    navigationTimeoutMs: 15_000,
    scanTimeoutMs: 120_000,
    viewports: DEFAULT_VIEWPORTS,
    checkExternalLinks: false,
    maxLinkChecks: 30,
    maxRequestsPerPage: 300,
    policy: { allowedPorts: [fx.port], allowLoopback: true },
    chromium: { sandbox: typeof process.getuid === "function" ? process.getuid() !== 0 : true },
    infoUrl: "http://127.0.0.1/docs#crawler",
    // The passive checks have their own tests (passive-checks.test.ts); keeping
    // them off here keeps these detector lists exact.
    checks: { security: false, performance: false, seo: false },
    repository: {
      archiveUrl: "http://127.0.0.1:9/{owner}/{repo}.tar.gz",
      rawUrl: "http://127.0.0.1:9/{owner}/{repo}/{path}",
      osvApiUrl: "http://127.0.0.1:9",
      maxArchiveBytes: 5 * 1_048_576,
      timeoutMs: 10_000,
    },
  };
});

afterAll(async () => {
  await fx?.close();
});

describe("worker job lifecycle", () => {
  it("stores valid findings with uploaded screenshots and completes the job", async () => {
    const queue = new FakeQueue();
    await processJob(
      job({}, { origin: `${fx.url}`, maxPages: 1 }),
      queue,
      { ...settings, maxPages: 1 },
      silent,
      new AbortController().signal,
    );
    expect(queue.calls).toContain("pages");
    expect(queue.calls).toContain("upsert");
    expect(queue.calls.at(-1)).toMatch(/^complete:(completed|partial)$/);
    for (const finding of queue.findings)
      expect(findingInputSchema.safeParse(finding).success).toBe(true);
    expect(
      queue.uploads.every((p) => p.startsWith("user-1/site-1/scan-1/") && p.endsWith(".jpg")),
    ).toBe(true);
    expect(queue.summary?.findingsCreated).toBe(queue.findings.length);
  });

  it("stops and records a cancellation requested through the heartbeat", async () => {
    const queue = new FakeQueue();
    queue.heartbeatStatus = "cancel_requested";
    await processJob(
      job(),
      queue,
      { ...settings, maxPages: 10 },
      silent,
      new AbortController().signal,
      { heartbeatMs: 300 },
    );
    expect(queue.calls).toContain("heartbeat");
    expect(queue.calls.at(-1)).toBe("complete:cancelled");
    expect(queue.calls).not.toContain("upsert");
  });

  it("releases the job for retry when the worker shuts down", async () => {
    const queue = new FakeQueue();
    const shutdown = new AbortController();
    setTimeout(() => shutdown.abort("shutdown"), 500);
    await processJob(job(), queue, { ...settings, maxPages: 10 }, silent, shutdown.signal);
    expect(queue.calls.at(-1)).toBe("fail:WORKER_SHUTDOWN:true");
  });

  it("fails invalid jobs without retrying", async () => {
    const queue = new FakeQueue();
    await processJob(
      { ...job(), config: { origin: "ftp://nope" } },
      queue,
      settings,
      silent,
      new AbortController().signal,
    );
    expect(queue.calls).toEqual(["fail:INVALID_JOB:false"]);
  });

  it("does not retry a scan that the safety policy refused", async () => {
    const queue = new FakeQueue();
    await processJob(
      job(),
      queue,
      { ...settings, policy: { allowedPorts: [443] } },
      silent,
      new AbortController().signal,
    );
    expect(queue.calls.at(-1)).toBe("fail:BLOCKED_DESTINATION:false");
  });

  it("finalizes verification scans", async () => {
    const queue = new FakeQueue();
    await processJob(
      job(
        { kind: "verification", targetFindingId: "finding-1" },
        {
          targetUrl: `${fx.url}/broken-image.html`,
          targetFingerprint: "0".repeat(40),
          targetDetector: "image-load-failure",
        },
      ),
      queue,
      settings,
      silent,
      new AbortController().signal,
    );
    expect(queue.calls).toContain("finalize:false");
    expect(queue.summary?.verification).toEqual({ findingId: "finding-1", reproduced: false });
  });
});
