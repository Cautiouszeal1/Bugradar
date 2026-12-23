// Code check for one public GitHub repository: downloads the default branch
// as a tarball (read in memory, never written to disk or executed), parses
// lockfiles, looks dependencies up in OSV.dev, and runs the built-in secret,
// code, configuration and GitHub Actions checks.

import {
  CRAWLER_TOKEN,
  CRAWLER_VERSION,
  fillUrlTemplate,
  plural,
  type RepositorySummary,
  type ScanSummary,
  type Severity,
} from "@bugradar/shared";
import { EgressBlockedError, safeFetch, SafeFetchError, sha1Hex } from "@bugradar/shared/server";

import type { EngineSettings } from "../config";
import type { CollectedFinding, ScanErrorRecord, ScanOutcome, ScanProgress } from "../engine/types";
import { makeFinding } from "../findings/make";
import { isWorkflowFile, workflowIssues } from "./actions";
import {
  dedupeDependencies,
  type Dependency,
  depKey,
  type Ecosystem,
  isLockfile,
  lockfileEcosystem,
  parseLockfile,
} from "./dependencies";
import { type Advisory, lookupVulnerabilities, maxSeverity } from "./osv";
import {
  composeIssues,
  type ConfigIssue,
  dockerfileIssues,
  envFileIssues,
  findCodeIssues,
  isEnvFile,
  isTestPath,
} from "./rules";
import { findSecrets } from "./secrets";
import { readTarGz } from "./tar";

export interface RepositoryTarget {
  scanId: string;
  repositoryId: string;
  owner: string;
  name: string;
  /** Fix verification: the finding being re-checked. */
  targetFingerprint?: string;
  targetDetector?: string;
}

export interface RepositoryScanOutput {
  status: ScanOutcome;
  summary: ScanSummary;
  findings: CollectedFinding[];
  errors: ScanErrorRecord[];
  fatal?: { code: string; message: string };
  /** Every file was read (nothing cut off by size limits or errors). */
  filesComplete: boolean;
  /** Dependencies were looked up successfully (or there were none). */
  dependenciesChecked: boolean;
  reproduced?: boolean | null;
}

const SKIP_DIRS = new Set([
  "node_modules",
  "vendor",
  ".git",
  "dist",
  "build",
  "coverage",
  ".next",
  ".nuxt",
  ".svelte-kit",
  "out",
  "target",
  "__pycache__",
  ".venv",
  "venv",
  "bower_components",
  ".yarn",
  "Pods",
  ".gradle",
  ".terraform",
  ".cache",
  "third_party",
  "third-party",
]);
const CODE_FILE = /\.(?:[cm]?jsx?|tsx?|vue|svelte|astro|py|php|go|rb|erb)$/i;
const SECRET_FILE =
  /\.(?:json|ya?ml|toml|ini|cfg|conf|properties|xml|sh|bash|zsh|ps1|tf|tfvars|pem|key|env|npmrc|pypirc|netrc|gradle|kts|java|kt|cs|swift|rs|scala|ex|exs|clj|dart|lua|pl|r|sql|html?)$|(?:^|\/)(?:\.npmrc|\.pypirc|\.netrc|id_rsa|id_ed25519|id_ecdsa|credentials|\.env[^/]*)$/i;
const DOCKERFILE = /(?:^|\/)(?:Dockerfile(?:\.[\w-]+)?|[\w-]+\.Dockerfile)$/;
const COMPOSE = /(?:^|\/)(?:docker-)?compose(?:\.[\w-]+)?\.ya?ml$/i;
const MINIFIED = /\.(?:min|bundle|chunk)\.[cm]?js$|\.map$/i;

const MANIFESTS: Record<string, Ecosystem | "Maven"> = {
  "package.json": "npm",
  "pyproject.toml": "PyPI",
  Pipfile: "PyPI",
  "setup.py": "PyPI",
  Gemfile: "RubyGems",
  "Cargo.toml": "crates.io",
  "composer.json": "Packagist",
  "pom.xml": "Maven",
  "build.gradle": "Maven",
  "build.gradle.kts": "Maven",
};
const LOCK_HINT: Record<Ecosystem, string> = {
  npm: "package-lock.json, yarn.lock or pnpm-lock.yaml",
  PyPI: "poetry.lock, uv.lock, Pipfile.lock or a pinned requirements.txt",
  RubyGems: "Gemfile.lock",
  "crates.io": "Cargo.lock",
  Go: "go.mod",
  Packagist: "composer.lock",
  NuGet: "packages.lock.json",
};

const MAX_CODE_FINDINGS = 300;
const MAX_PER_RULE = 20;

function blobUrl(owner: string, repo: string, ref: string, path: string, line?: number) {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `https://github.com/${owner}/${repo}/blob/${ref}/${encoded}${line ? `#L${line}` : ""}`;
}

const article = (label: string) => (/^[AEIOU]/i.test(label) ? `an ${label}` : `a ${label}`);
const LOWER: Record<Severity, Severity> = {
  critical: "high",
  high: "medium",
  medium: "low",
  low: "low",
  info: "info",
};

export const fillTemplate = fillUrlTemplate;

export async function runRepositoryScan(
  target: RepositoryTarget,
  options: EngineSettings,
  hooks: {
    signal?: AbortSignal;
    onProgress?: (p: ScanProgress) => void;
    log?: (m: string, d?: Record<string, unknown>) => void;
  } = {},
): Promise<RepositoryScanOutput> {
  const startedAt = new Date();
  const settings = options.repository;
  const signal = hooks.signal;
  const fullName = `${target.owner}/${target.name}`;
  const repoKey = fullName.toLowerCase();
  const userAgent = `Mozilla/5.0 (compatible; ${CRAWLER_TOKEN}/${CRAWLER_VERSION}; +${options.infoUrl})`;
  const errors: ScanErrorRecord[] = [];
  const notes: string[] = [];
  const findings: CollectedFinding[] = [];
  const progress: ScanProgress = {
    phase: "downloading",
    pagesDiscovered: 0,
    pagesTested: 0,
    findings: 0,
    filesScanned: 0,
  };
  const report = (patch: Partial<ScanProgress>) => {
    Object.assign(progress, patch, { findings: findings.length });
    hooks.onProgress?.({ ...progress });
  };

  const summaryBase = (repository?: RepositorySummary): ScanSummary => {
    const completedAt = new Date();
    return {
      pagesDiscovered: 0,
      pagesTested: 0,
      findingsCreated: 0,
      findingsUpdated: 0,
      errors: errors.length,
      startedAt: startedAt.toISOString(),
      completedAt: completedAt.toISOString(),
      durationMs: completedAt.getTime() - startedAt.getTime(),
      notes,
      ...(repository ? { repository } : {}),
    };
  };
  const fail = (code: string, message: string): RepositoryScanOutput => ({
    status: signal?.aborted ? "cancelled" : "failed",
    summary: summaryBase(),
    findings: [],
    errors,
    fatal: { code, message },
    filesComplete: false,
    dependenciesChecked: false,
    reproduced: target.targetFingerprint ? null : undefined,
  });

  // 1. Download the default branch.
  report({ phase: "downloading" });
  const archiveUrl = fillTemplate(settings.archiveUrl, { owner: target.owner, repo: target.name });
  const archiveHost = new URL(archiveUrl).hostname;
  let archive: Buffer;
  let downloadTruncated = false;
  try {
    const response = await safeFetch(archiveUrl, {
      policy: options.policy,
      userAgent,
      signal,
      maxBytes: settings.maxArchiveBytes,
      maxRedirects: 5,
      timeoutMs: settings.timeoutMs,
      allowRedirect: (_from, to) =>
        to.hostname === archiveHost ||
        (to.protocol === "https:" &&
          (to.hostname === "codeload.github.com" || to.hostname === "github.com")),
    });
    if (response.status === 404)
      return fail(
        "REPOSITORY_NOT_FOUND",
        `GitHub returned "not found" for ${fullName}. Code checks read public repositories: check the name, and that the repository is public.`,
      );
    if (response.status !== 200)
      return fail(
        "REPOSITORY_DOWNLOAD_FAILED",
        `GitHub answered HTTP ${response.status} when downloading ${fullName}. Try again later.`,
      );
    archive = response.body;
    downloadTruncated = response.truncated;
  } catch (error) {
    if (signal?.aborted) return fail("CANCELLED", "Cancelled.");
    if (error instanceof EgressBlockedError)
      return fail("BLOCKED_DESTINATION", `The archive address was refused: ${error.reason}.`);
    const message =
      error instanceof SafeFetchError
        ? error.message
        : error instanceof Error
          ? error.message.split("\n")[0]!
          : String(error);
    return fail("REPOSITORY_DOWNLOAD_FAILED", `Couldn't download ${fullName}: ${message}`);
  }
  if (downloadTruncated)
    notes.push(
      `The repository archive is larger than ${Math.round(settings.maxArchiveBytes / 1_048_576)} MB; files after that point weren't read.`,
    );

  // 2. Read files in memory.
  report({ phase: "reading_files" });
  const deps: Dependency[] = [];
  const lockfiles: string[] = [];
  const lockEcosystems = new Set<Ecosystem>();
  const manifests = new Map<Ecosystem | "Maven", string[]>();
  let filesScanned = 0;
  let filesSkipped = 0;
  let secretsFound = 0;
  let codeIssues = 0;
  let workflowCount = 0;
  const perRule = new Map<string, number>();
  let commit: string | null = null;
  const ref = () => commit ?? "HEAD";

  const common = (path: string, line?: number) => ({
    category: "repository" as const,
    url: blobUrl(target.owner, target.name, ref(), path, line),
    siteWide: true,
    steps: [`Open ${path}${line ? ` at line ${line}` : ""} in ${fullName}.`],
  });
  const meta = (extra: Record<string, unknown>) => ({
    repositoryId: target.repositoryId,
    repository: fullName,
    ...extra,
  });

  const addConfigIssue = (
    path: string,
    issue: ConfigIssue,
    kind: "repo-config" | "repo-workflow",
    snippet?: string,
  ) => {
    const detector = `${kind}:${issue.id}`;
    const count = perRule.get(detector) ?? 0;
    if (count >= MAX_PER_RULE || codeIssues + workflowCount >= MAX_CODE_FINDINGS) return;
    perRule.set(detector, count + 1);
    if (kind === "repo-workflow") workflowCount += 1;
    else codeIssues += 1;
    findings.push(
      makeFinding({
        ...common(path, issue.line),
        detector,
        title: issue.title,
        description: `${issue.why} Found in ${path} line ${issue.line}.`,
        severity: issue.severity,
        confidence: "likely",
        actual: snippet,
        remediation: issue.fix,
        key: [repoKey, path, issue.title],
        metadata: meta({ path, line: issue.line, rule: issue.id }),
        evidence: [
          {
            kind: "code",
            summary: `${path}:${issue.line}${snippet ? ` ${snippet}` : ""}`,
            redactedDetails: { path, line: issue.line },
          },
        ],
      }),
    );
  };

  const tar = await readTarGz(archive, {
    maxUncompressedBytes: 1_536 * 1_048_576,
    signal,
    want: (entry) => {
      const segments = entry.path.split("/");
      if (segments.slice(0, -1).some((s) => SKIP_DIRS.has(s))) {
        filesSkipped += 1;
        return false;
      }
      const manifest = MANIFESTS[segments.at(-1)!];
      if (manifest)
        manifests.set(manifest, [...(manifests.get(manifest) ?? []), entry.path].slice(0, 5));
      const limit = isLockfile(entry.path) ? 25 * 1_048_576 : 1_048_576;
      const wanted =
        entry.size <= limit &&
        filesScanned + 1 <= 20_000 &&
        (isLockfile(entry.path) ||
          isWorkflowFile(entry.path) ||
          isEnvFile(entry.path) ||
          DOCKERFILE.test(entry.path) ||
          COMPOSE.test(entry.path) ||
          ((CODE_FILE.test(entry.path) || SECRET_FILE.test(entry.path)) &&
            !MINIFIED.test(entry.path)));
      if (!wanted) filesSkipped += 1;
      return wanted;
    },
    onFile: (entry, data) => {
      if (data.subarray(0, 8_000).includes(0)) {
        filesSkipped += 1;
        return;
      }
      filesScanned += 1;
      if (filesScanned % 200 === 0) report({ filesScanned });
      const path = entry.path;
      const text = data.toString("utf8");
      if (isLockfile(path)) {
        const ecosystem = lockfileEcosystem(path);
        if (ecosystem) lockEcosystems.add(ecosystem);
        const parsed = parseLockfile(path, text);
        if (parsed.length > 0 && lockfiles.length < 50) lockfiles.push(path);
        deps.push(...parsed);
        return;
      }
      // Secrets: everywhere outside dependency folders.
      for (const secret of findSecrets(text)) {
        if (secretsFound >= 100) break;
        secretsFound += 1;
        findings.push(
          makeFinding({
            ...common(path, secret.line),
            detector: "repo-secret",
            title: `${secret.label} committed in ${path}`,
            description: `Line ${secret.line} of ${path} contains what looks like ${article(secret.label)} (${secret.preview}). Anything committed to a public repository can be copied by anyone, and bots scan GitHub for keys within minutes. BugRadar didn't test whether it works and doesn't store the value.`,
            severity: secret.severity,
            confidence: "likely",
            remediation: secret.advice,
            key: [repoKey, path, secret.type, sha1Hex(secret.value)],
            metadata: meta({ path, line: secret.line, secretType: secret.type }),
            evidence: [
              {
                kind: "code",
                summary: `${path}:${secret.line} ${secret.label}: ${secret.preview}`,
                redactedDetails: {
                  path,
                  line: secret.line,
                  type: secret.type,
                  preview: secret.preview,
                },
              },
            ],
          }),
        );
      }
      if (isWorkflowFile(path))
        for (const issue of workflowIssues(text))
          addConfigIssue(path, issue, "repo-workflow", issue.snippet);
      if (isEnvFile(path))
        for (const issue of envFileIssues(text)) addConfigIssue(path, issue, "repo-config");
      if (DOCKERFILE.test(path))
        for (const issue of dockerfileIssues(text)) addConfigIssue(path, issue, "repo-config");
      if (COMPOSE.test(path))
        for (const issue of composeIssues(text)) addConfigIssue(path, issue, "repo-config");
      if (CODE_FILE.test(path) || isEnvFile(path) || /\.(?:json|ya?ml|toml)$/i.test(path)) {
        if (isTestPath(path)) return;
        const lines = text.length > 0 ? text.split("\n").length : 0;
        if (text.length > 50_000 && lines < text.length / 1_000) return; // minified bundle
        for (const match of findCodeIssues(path, text)) {
          const detector = `repo-code:${match.rule.id}`;
          const count = perRule.get(detector) ?? 0;
          if (count >= MAX_PER_RULE || codeIssues + workflowCount >= MAX_CODE_FINDINGS) continue;
          perRule.set(detector, count + 1);
          codeIssues += 1;
          findings.push(
            makeFinding({
              ...common(path, match.line),
              detector,
              title: match.rule.title,
              description: `${match.rule.why} Found in ${path} line ${match.line}. This is a pattern match, not a proven vulnerability: check whether the value can come from a user.`,
              severity: match.rule.severity,
              confidence: "likely",
              actual: match.snippet,
              remediation: match.rule.fix,
              key: [repoKey, path, match.snippet.replace(/\s+/g, " ")],
              metadata: meta({ path, line: match.line, rule: match.rule.id, cwe: match.rule.cwe }),
              evidence: [
                {
                  kind: "code",
                  summary: `${path}:${match.line} ${match.snippet}`,
                  redactedDetails: { path, line: match.line, cwe: match.rule.cwe ?? null },
                },
              ],
            }),
          );
        }
      }
    },
  });
  commit = tar.commit;
  // Links built while reading used HEAD; point them at the commit that was read.
  if (commit)
    for (const f of findings) {
      f.url = f.url.replace("/blob/HEAD/", `/blob/${commit}/`);
      f.normalizedUrl = f.normalizedUrl.replace("/blob/HEAD/", `/blob/${commit}/`);
    }
  if (signal?.aborted) return fail("CANCELLED", "Cancelled.");
  if (tar.error && filesScanned === 0 && tar.files === 0)
    return fail(
      "REPOSITORY_ARCHIVE_INVALID",
      `The download for ${fullName} isn't a readable archive (${tar.error}).`,
    );
  const filesComplete = !downloadTruncated && !tar.truncated && !tar.error;
  if (tar.truncated && !downloadTruncated)
    notes.push("The repository is too large to read completely; later files weren't checked.");
  if (tar.error) errors.push({ code: "ARCHIVE_READ_ERROR", message: tar.error });
  report({ filesScanned });

  // Manifests with no lockfile for their ecosystem anywhere: versions are ranges, not exact.
  for (const [ecosystem, paths] of manifests) {
    if (ecosystem === "Maven")
      notes.push(
        `Java/Kotlin build files (${paths.slice(0, 3).join(", ")}) aren't checked yet: Maven and Gradle builds don't commit exact dependency versions.`,
      );
    else if (!lockEcosystems.has(ecosystem))
      notes.push(
        `${paths[0]} has no ${ecosystem} lockfile next to it, so its dependencies weren't checked. Commit the lockfile (${LOCK_HINT[ecosystem]}) so exact versions can be looked up.`,
      );
  }

  // 3. Vulnerable dependencies.
  report({ phase: "checking_dependencies" });
  const { list, files: depFiles } = dedupeDependencies(deps);
  const osv = await lookupVulnerabilities(list, {
    apiUrl: settings.osvApiUrl,
    policy: options.policy,
    userAgent,
    signal,
  });
  if (signal?.aborted) return fail("CANCELLED", "Cancelled.");
  if (osv.status === "unavailable")
    notes.push(
      "The vulnerability database (OSV.dev) couldn't be reached, so dependencies weren't checked this time. Run the code check again later.",
    );
  if (osv.missingDetails > 0)
    notes.push(
      `Details for ${plural(osv.missingDetails, "advisory", "advisories")} couldn't be loaded; they're listed by ID only.`,
    );

  let vulnerablePackages = 0;
  for (const dep of list) {
    const ids = osv.matches.get(depKey(dep));
    if (!ids || ids.length === 0) continue;
    vulnerablePackages += 1;
    const advisories: Advisory[] = ids.map(
      (id) =>
        osv.advisories.get(id) ?? {
          id,
          aliases: [],
          summary: "",
          severity: "medium",
          score: null,
          fixed: new Map(),
          url: `https://osv.dev/vulnerability/${encodeURIComponent(id)}`,
        },
    );
    const top = maxSeverity(advisories.map((a) => a.severity));
    const severity = dep.dev ? LOWER[top] : top;
    const fixedVersions = [
      ...new Set(advisories.flatMap((a) => a.fixed.get(dep.name) ?? [])),
    ].slice(0, 6);
    const inFiles = depFiles.get(depKey(dep)) ?? [dep.file];
    const n = advisories.length;
    findings.push(
      makeFinding({
        ...common(inFiles[0]!),
        detector: "repo-vulnerable-dependency",
        title: `${dep.name} ${dep.version} has ${n} known vulnerabilit${n === 1 ? "y" : "ies"}`,
        description: `The ${dep.ecosystem} package ${dep.name}@${dep.version} (${inFiles.join(", ")}) is listed as affected by ${advisories
          .slice(0, 5)
          .map(
            (a) =>
              `${a.id}${a.aliases[0] && a.aliases[0] !== a.id ? ` (${a.aliases[0]})` : ""}${a.summary ? `: ${a.summary}` : ""} [${a.severity}]`,
          )
          .join(
            "; ",
          )}${n > 5 ? `; and ${n - 5} more` : ""}.${dep.dev ? " It's only a development dependency, so it's rated one level lower." : ""} BugRadar matched the exact locked version against OSV.dev; it didn't check whether your code uses the affected functions.`,
        severity,
        confidence: "confirmed",
        expected: "Locked dependency versions with no known vulnerabilities.",
        actual: `${dep.name}@${dep.version}`,
        remediation: fixedVersions.length
          ? `Upgrade ${dep.name} to a fixed version (${fixedVersions.join(", ")} or later in the same line) and commit the updated lockfile.`
          : `No fixed version is listed yet. Check the advisories for workarounds, or replace ${dep.name}.`,
        key: [repoKey, dep.ecosystem, dep.name, dep.version],
        metadata: meta({
          path: inFiles[0],
          ecosystem: dep.ecosystem,
          package: dep.name,
          version: dep.version,
          advisories: advisories.map((a) => a.id),
          dev: Boolean(dep.dev),
        }),
        evidence: [
          {
            kind: "code",
            summary: `${dep.name}@${dep.version} in ${inFiles[0]}`,
            redactedDetails: {
              files: inFiles,
              advisories: advisories.slice(0, 20).map((a) => ({
                id: a.id,
                aliases: a.aliases,
                severity: a.severity,
                score: a.score,
                summary: a.summary,
                url: a.url,
                fixed: a.fixed.get(dep.name) ?? [],
              })),
            },
          },
        ],
      }),
    );
  }

  const byEcosystem: Record<string, number> = {};
  for (const dep of list) byEcosystem[dep.ecosystem] = (byEcosystem[dep.ecosystem] ?? 0) + 1;
  const repository: RepositorySummary = {
    fullName,
    commit,
    filesScanned,
    filesSkipped,
    truncated: !filesComplete,
    lockfiles: lockfiles.slice(0, 20),
    dependencies: byEcosystem,
    vulnerablePackages,
    advisories: new Set([...osv.matches.values()].flat()).size,
    secrets: secretsFound,
    codeIssues,
    workflowIssues: workflowCount,
    vulnerabilityDatabase: osv.status,
  };
  const dependenciesChecked = filesComplete && osv.status !== "unavailable";

  let reproduced: boolean | null | undefined;
  if (target.targetFingerprint) {
    const dependencyFinding = target.targetDetector === "repo-vulnerable-dependency";
    if (findings.some((f) => f.fingerprint === target.targetFingerprint)) reproduced = true;
    else reproduced = (dependencyFinding ? dependenciesChecked : filesComplete) ? false : null;
  }
  report({ phase: "saving" });
  return {
    status: filesComplete && osv.status !== "unavailable" ? "completed" : "partial",
    summary: summaryBase(repository),
    findings: findings.slice(0, 1_500),
    errors,
    filesComplete,
    dependenciesChecked,
    reproduced,
  };
}
