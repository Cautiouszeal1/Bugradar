// Code checks end to end: a local server stands in for GitHub's archive
// download and for the OSV.dev API, so no real repository or network is used.
import http from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DEFAULT_VIEWPORTS, findingInputSchema, type ScanSummary } from "@bugradar/shared";

import type { EngineSettings } from "../../packages/scanner/src/config";
import type { ClaimedJob } from "../../packages/scanner/src/queue/supabase-queue";
import { runRepositoryScan } from "../../packages/scanner/src/repository/scan";
import { type JobQueue, processJob } from "../../packages/scanner/src/worker";
import { makeTarGz } from "../../packages/scanner/test/helpers/tar-writer";

const COMMIT = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const AWS_KEY = ["AKIA", "Q3EXAMPLEKEYZ7WX"].join("").replace("EXAMPLE", "R7T2P9K");
const files: Record<string, string> = {
  "package.json": JSON.stringify({ name: "fixture-app", dependencies: { lodash: "^4.17.0" } }),
  "package-lock.json": JSON.stringify({
    lockfileVersion: 3,
    packages: {
      "": { name: "fixture-app" },
      "node_modules/lodash": { version: "4.17.15" },
      "node_modules/left-pad": { version: "1.3.0" },
      "node_modules/jest": { version: "29.0.0", dev: true },
    },
  }),
  "src/config.js": `export const aws = "${AWS_KEY}";\n`,
  "src/render.js": "export function show(el, html) {\n  el.innerHTML = html;\n}\n",
  "tests/render.test.js": "eval(input);\n",
  ".github/workflows/triage.yml":
    'on: issues\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo "${{ github.event.issue.title }}"\n',
  Dockerfile: "FROM node:22-alpine\nCMD node index.js\n",
  "node_modules/evil/index.js": `const key = "${AWS_KEY}";`,
  "assets/logo.png": "\u0000PNG binary",
};

let server: http.Server;
let base = "";
let osvMode: "ok" | "down" = "ok";
const requests: string[] = [];
let settings: EngineSettings;

beforeAll(async () => {
  const archive = makeTarGz(files, { commit: COMMIT });
  server = http.createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (req.url === "/acme/shop.tar.gz") {
        res.writeHead(200, { "content-type": "application/x-gzip" });
        return res.end(archive);
      }
      if (req.url === "/acme/redirected.tar.gz") {
        res.writeHead(302, { location: "/acme/shop.tar.gz" });
        return res.end();
      }
      if (req.url?.startsWith("/v1/") && osvMode === "down") {
        res.writeHead(503);
        return res.end();
      }
      if (req.method === "POST" && req.url === "/v1/querybatch") {
        const { queries } = JSON.parse(body) as {
          queries: Array<{ package: { name: string }; version: string }>;
        };
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(
          JSON.stringify({
            results: queries.map((q) =>
              q.package.name === "lodash" && q.version === "4.17.15"
                ? { vulns: [{ id: "GHSA-p6mc-m468-83gw" }, { id: "GHSA-35jh-r3h4-6jhm" }] }
                : q.package.name === "jest"
                  ? { vulns: [{ id: "GHSA-jest-0000-0000" }] }
                  : {},
            ),
          }),
        );
      }
      const vuln = /^\/v1\/vulns\/(.+)$/.exec(req.url ?? "");
      if (vuln) {
        const id = decodeURIComponent(vuln[1]!);
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(
          JSON.stringify({
            id,
            aliases: id === "GHSA-p6mc-m468-83gw" ? ["CVE-2020-8203"] : [],
            summary:
              id === "GHSA-p6mc-m468-83gw"
                ? "Prototype Pollution in lodash"
                : "Command Injection in lodash",
            database_specific: {
              severity:
                id === "GHSA-35jh-r3h4-6jhm"
                  ? "HIGH"
                  : id === "GHSA-jest-0000-0000"
                    ? "HIGH"
                    : "MODERATE",
            },
            affected: [
              {
                package: { name: id.startsWith("GHSA-jest") ? "jest" : "lodash", ecosystem: "npm" },
                ranges: [
                  { events: [{ fixed: id === "GHSA-p6mc-m468-83gw" ? "4.17.19" : "4.17.21" }] },
                ],
              },
            ],
          }),
        );
      }
      res.writeHead(404);
      res.end("not found");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
  settings = {
    maxPages: 1,
    maxDepth: 0,
    concurrency: 1,
    navigationTimeoutMs: 10_000,
    scanTimeoutMs: 60_000,
    viewports: DEFAULT_VIEWPORTS,
    checkExternalLinks: false,
    maxLinkChecks: 0,
    maxRequestsPerPage: 100,
    policy: { allowedPorts: [port], allowLoopback: true },
    chromium: { sandbox: false },
    infoUrl: "http://127.0.0.1/docs#crawler",
    checks: { security: false, performance: false, seo: false },
    repository: {
      archiveUrl: `${base}/{owner}/{repo}.tar.gz`,
      rawUrl: `${base}/{owner}/{repo}/{path}`,
      osvApiUrl: base,
      maxArchiveBytes: 5 * 1_048_576,
      timeoutMs: 10_000,
    },
  };
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const target = {
  scanId: "repo-scan",
  repositoryId: "6f1d2c1e-8f7a-4a52-9a43-3b2d0c4b8e11",
  owner: "acme",
  name: "shop",
};

describe("code checks", () => {
  it("finds vulnerable dependencies, secrets, risky code and workflow problems", async () => {
    osvMode = "ok";
    const out = await runRepositoryScan(target, settings);
    expect(out.status).toBe("completed");
    expect(out.filesComplete).toBe(true);
    expect(out.dependenciesChecked).toBe(true);
    const byDetector = Object.fromEntries(out.findings.map((f) => [f.detector, f]));
    expect(Object.keys(byDetector).sort()).toEqual([
      "repo-code:dangerous-html",
      "repo-config:docker-runs-as-root",
      "repo-secret",
      "repo-vulnerable-dependency",
      "repo-workflow:script-injection",
    ]);

    const lodash = out.findings.find((f) => f.title.startsWith("lodash"))!;
    expect(lodash.title).toBe("lodash 4.17.15 has 2 known vulnerabilities");
    expect(lodash.severity).toBe("high");
    expect(lodash.confidence).toBe("confirmed");
    expect(lodash.description).toContain("CVE-2020-8203");
    expect(lodash.remediation).toContain("4.17.19");
    expect(lodash.url).toBe(`https://github.com/acme/shop/blob/${COMMIT}/package-lock.json`);
    // Development-only dependency: rated one level lower.
    const jest = out.findings.find((f) => f.title.startsWith("jest"))!;
    expect(jest.severity).toBe("medium");

    const secret = byDetector["repo-secret"]!;
    expect(secret.url).toBe(`https://github.com/acme/shop/blob/${COMMIT}/src/config.js#L1`);
    expect(JSON.stringify(out.findings)).not.toContain(AWS_KEY); // never stored
    expect(out.findings.every((f) => !f.url.includes("node_modules"))).toBe(true);
    expect(out.findings.some((f) => f.url.includes("tests/"))).toBe(false); // code rules skip tests
    for (const finding of out.findings)
      expect(findingInputSchema.safeParse(finding).success).toBe(true);

    const summary = out.summary.repository!;
    expect(summary).toMatchObject({
      fullName: "acme/shop",
      commit: COMMIT,
      lockfiles: ["package-lock.json"],
      dependencies: { npm: 3 },
      vulnerablePackages: 2,
      advisories: 3,
      secrets: 1,
      workflowIssues: 1,
      vulnerabilityDatabase: "ok",
    });
    expect(summary.filesScanned).toBeGreaterThanOrEqual(6);
    // Every outbound request went to the stand-in server: the archive, one batch query, the advisories.
    expect(requests.filter((r) => r.startsWith("POST"))).toEqual(["POST /v1/querybatch"]);
  });

  it("keeps the fingerprints stable between runs", async () => {
    const first = await runRepositoryScan(target, settings);
    const second = await runRepositoryScan(target, settings);
    expect(second.findings.map((f) => f.fingerprint).sort()).toEqual(
      first.findings.map((f) => f.fingerprint).sort(),
    );
  });

  it("reports a partial check when the vulnerability database is down", async () => {
    osvMode = "down";
    const out = await runRepositoryScan(target, settings);
    osvMode = "ok";
    expect(out.status).toBe("partial");
    expect(out.dependenciesChecked).toBe(false);
    expect(out.filesComplete).toBe(true);
    expect(out.summary.repository!.vulnerabilityDatabase).toBe("unavailable");
    expect(out.summary.notes?.join(" ")).toMatch(/OSV\.dev\) couldn't be reached/);
    expect(out.findings.some((f) => f.detector === "repo-secret")).toBe(true);
  });

  it("explains a repository that doesn't exist", async () => {
    const out = await runRepositoryScan({ ...target, name: "missing" }, settings);
    expect(out.status).toBe("failed");
    expect(out.fatal?.code).toBe("REPOSITORY_NOT_FOUND");
    expect(out.fatal?.message).toMatch(/public/);
  });

  it("settles a fix verification from what the check saw", async () => {
    const baseline = await runRepositoryScan(target, settings);
    const secret = baseline.findings.find((f) => f.detector === "repo-secret")!;
    const still = await runRepositoryScan(
      { ...target, targetFingerprint: secret.fingerprint, targetDetector: "repo-secret" },
      settings,
    );
    expect(still.reproduced).toBe(true);
    const gone = await runRepositoryScan(
      { ...target, targetFingerprint: "0".repeat(40), targetDetector: "repo-secret" },
      settings,
    );
    expect(gone.reproduced).toBe(false);
    osvMode = "down";
    const unknown = await runRepositoryScan(
      {
        ...target,
        targetFingerprint: "0".repeat(40),
        targetDetector: "repo-vulnerable-dependency",
      },
      settings,
    );
    osvMode = "ok";
    expect(unknown.reproduced).toBeNull(); // dependencies couldn't be checked, so no verdict
  });
});

describe("worker: repository jobs", () => {
  class FakeQueue implements JobQueue {
    calls: string[] = [];
    summary: ScanSummary | null = null;
    async heartbeat() {
      return "running";
    }
    async complete(_jobId: string, outcome: string, summary: ScanSummary) {
      this.calls.push(`complete:${outcome}`);
      this.summary = summary;
    }
    async fail(_jobId: string, code: string, _message: string, retryable: boolean) {
      this.calls.push(`fail:${code}:${retryable}`);
      return "dead";
    }
    async recordPages() {
      this.calls.push("pages");
    }
    async upsertFindings(_scanId: string, findings: readonly unknown[]) {
      this.calls.push(`upsert:${findings.length}`);
      return { created: findings.length, updated: 0, reopened: 0, stalePaths: [] };
    }
    async finalizeVerification() {
      return "unused";
    }
    async finalizeRepositoryScan(
      _scanId: string,
      filesComplete: boolean,
      dependenciesChecked: boolean,
    ) {
      this.calls.push(`finalize-repository:${filesComplete}:${dependenciesChecked}`);
      return { resolved: 2, verification: null };
    }
    async uploadEvidence() {}
    async removeEvidence() {}
  }
  const job = (config: Record<string, unknown>): ClaimedJob => ({
    jobId: "job-r",
    scanId: "scan-r",
    userId: "user-1",
    websiteId: "site-1",
    kind: "repository",
    attempt: 1,
    targetFindingId: null,
    config: {
      repositoryId: target.repositoryId,
      provider: "github",
      owner: "acme",
      name: "shop",
      ...config,
    },
  });

  it("stores findings, resolves what disappeared and completes the scan", async () => {
    const queue = new FakeQueue();
    await processJob(job({}), queue, settings, () => undefined, new AbortController().signal);
    expect(queue.calls).toEqual([
      "upsert:6",
      "finalize-repository:true:true",
      "complete:completed",
    ]);
    expect(queue.summary?.findingsResolved).toBe(2);
    expect(queue.summary?.repository?.fullName).toBe("acme/shop");
  });

  it("refuses malformed repository names without retrying", async () => {
    const queue = new FakeQueue();
    await processJob(
      job({ owner: "../etc" }),
      queue,
      settings,
      () => undefined,
      new AbortController().signal,
    );
    expect(queue.calls).toEqual(["fail:INVALID_JOB:false"]);
  });

  it("doesn't retry a repository that isn't there", async () => {
    const queue = new FakeQueue();
    await processJob(
      job({ name: "missing" }),
      queue,
      settings,
      () => undefined,
      new AbortController().signal,
    );
    expect(queue.calls).toEqual(["fail:REPOSITORY_NOT_FOUND:false"]);
  });
});
