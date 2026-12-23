import Link from "next/link";
import { LuGithub } from "react-icons/lu";

import { REPOSITORY_VERIFICATION, repositoryVerificationLine } from "@bugradar/shared";

import { ScanStatusBadge } from "@/components/findings/badges";
import {
  AddRepositoryForm,
  CheckOwnershipForm,
  RemoveRepositoryForm,
  StartCodeCheckForm,
} from "@/components/repositories/repository-forms";
import { Notice, Panel, PanelHeader } from "@/components/ui/primitives";
import { Snippet } from "@/components/websites/verification-panel";
import type { RepositoryRow, ScanRow } from "@/lib/data";
import { cn, timeAgo } from "@/lib/utils";

const STATUS = {
  pending: { label: "Ownership not checked yet", tone: "bg-medium/12 text-medium" },
  failed: { label: "Ownership check failed", tone: "bg-high/12 text-high" },
  verified: { label: "Ownership verified", tone: "bg-resolved/12 text-resolved" },
} as const;

/** Code & dependency checks: connect, prove ownership, run, see the latest result. */
export function RepositoryPanel({
  websiteId,
  repositories,
  scans,
  scanActive,
}: {
  websiteId: string;
  repositories: RepositoryRow[];
  scans: ScanRow[];
  scanActive: boolean;
}) {
  return (
    <Panel>
      <PanelHeader
        title="Code & dependencies"
        description="Checks a public GitHub repository for dependencies with known vulnerabilities, committed keys, risky code patterns, Dockerfile and GitHub Actions problems."
      />
      <div className="divide-y divide-line">
        {repositories.map((repo) => {
          const full = `${repo.owner}/${repo.name}`;
          const status = STATUS[repo.verification_status];
          const repoScans = scans.filter(
            (s) => s.kind === "repository" && s.config?.repositoryId === repo.id,
          );
          const latest = repoScans.find(
            (s) => (s.status === "completed" || s.status === "partial") && !s.target_finding_id,
          );
          const running = repoScans.find((s) =>
            ["queued", "running", "cancel_requested"].includes(s.status),
          );
          const summary = latest?.summary?.repository;
          return (
            <div key={repo.id} className="space-y-4 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <a
                    href={`https://github.com/${full}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex max-w-full items-center gap-2 font-mono text-sm text-text hover:text-signal"
                  >
                    <LuGithub aria-hidden className="size-4 shrink-0" />
                    <span className="truncate">{full}</span>
                  </a>
                  <p className="mt-1">
                    <span
                      className={cn(
                        "inline-flex rounded-md px-2 py-0.5 text-xs font-semibold",
                        status.tone,
                      )}
                    >
                      {status.label}
                    </span>
                  </p>
                </div>
                <div className="flex flex-wrap items-start gap-2">
                  {repo.verification_status === "verified" ? (
                    <div>
                      <StartCodeCheckForm repositoryId={repo.id} disabled={scanActive} />
                      {scanActive && !running ? (
                        <p className="mt-1 max-w-48 text-xs text-faint">
                          Available when the current scan finishes.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  <RemoveRepositoryForm repositoryId={repo.id} websiteId={websiteId} name={full} />
                </div>
              </div>

              {repo.verification_status !== "verified" ? (
                <div className="space-y-4">
                  <p className="text-sm text-muted">
                    Commit a file named{" "}
                    <code className="font-mono text-text">{REPOSITORY_VERIFICATION.fileName}</code>{" "}
                    to the root of the default branch with this line, push it, then check ownership.
                  </p>
                  <Snippet
                    label={`${full}: file content`}
                    value={repositoryVerificationLine(repo.verification_token)}
                  />
                  {repo.last_error ? (
                    <Notice tone="warning" title={`Last check ${timeAgo(repo.last_checked_at)}`}>
                      {repo.last_error}
                    </Notice>
                  ) : null}
                  <CheckOwnershipForm repositoryId={repo.id} />
                </div>
              ) : running ? (
                <p className="text-sm text-muted">
                  A code check is running.{" "}
                  <Link
                    href={`/app/websites/${websiteId}/scans/${running.id}`}
                    className="text-signal hover:underline"
                  >
                    Follow its progress
                  </Link>
                </p>
              ) : latest && summary ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] border border-line bg-ink-950 px-4 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-text">
                      <ScanStatusBadge status={latest.status} /> Last checked{" "}
                      {timeAgo(latest.completed_at)}
                    </p>
                    <p className="mt-1 text-xs text-muted">
                      {summary.vulnerablePackages} vulnerable{" "}
                      {summary.vulnerablePackages === 1 ? "package" : "packages"}, {summary.secrets}{" "}
                      possible {summary.secrets === 1 ? "secret" : "secrets"},{" "}
                      {summary.codeIssues + summary.workflowIssues} code and workflow issues in{" "}
                      {summary.filesScanned} files
                    </p>
                  </div>
                  <Link
                    href={`/app/websites/${websiteId}/scans/${latest.id}`}
                    className="text-signal hover:underline"
                  >
                    Open results
                  </Link>
                </div>
              ) : (
                <p className="text-sm text-muted">
                  Ownership is verified. Run a code check to see results here.
                </p>
              )}
            </div>
          );
        })}
        <div className="space-y-3 p-5">
          <AddRepositoryForm websiteId={websiteId} />
          <p className="text-xs text-faint">
            Private repositories (through a GitHub App) are coming later. The code is downloaded
            read-only, scanned in memory and never run.
          </p>
        </div>
      </div>
    </Panel>
  );
}
