"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import type { ScanKind, ScanStatus } from "@bugradar/shared";

import { ScanStatusBadge } from "@/components/findings/badges";

interface Snapshot {
  status: ScanStatus;
  kind?: ScanKind;
  progress: {
    phase?: string;
    pagesTested?: number;
    pagesDiscovered?: number;
    findings?: number;
    filesScanned?: number;
    currentUrl?: string;
    attempt?: number;
    lastError?: string;
  };
  maxPages: number;
}

const ACTIVE: ScanStatus[] = ["queued", "running", "cancel_requested"];

// Code checks have no page count, so progress follows the phase.
const REPOSITORY_STEP: Record<string, number> = {
  downloading: 15,
  reading_files: 45,
  checking_dependencies: 75,
  saving: 92,
};

const PHASES: Record<string, string> = {
  starting: "Starting the browser",
  preflight: "Checking the destination",
  crawling: "Testing pages",
  link_checks: "Checking links",
  downloading: "Downloading the repository",
  reading_files: "Reading files",
  checking_dependencies: "Looking up known vulnerabilities",
  saving: "Saving findings",
  retrying: "Waiting to retry",
  done: "Finished",
};

/** Live progress: polls the status endpoint every 3 s while the scan is active. */
export function ScanProgress({ scanId, initial }: { scanId: string; initial: Snapshot }) {
  const router = useRouter();
  const [snapshot, setSnapshot] = useState(initial);
  const wasActive = useRef(ACTIVE.includes(initial.status));

  useEffect(() => {
    if (!ACTIVE.includes(snapshot.status)) {
      if (wasActive.current) {
        wasActive.current = false;
        router.refresh();
      }
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/scans/${scanId}`, { cache: "no-store" });
        if (response.ok && !cancelled) setSnapshot((await response.json()) as Snapshot);
      } catch {
        // Try again on the next tick.
      }
    }, 3_000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [snapshot, scanId, router]);

  const repository = snapshot.kind === "repository";
  const tested = snapshot.progress.pagesTested ?? 0;
  const discovered = snapshot.progress.pagesDiscovered ?? 0;
  const total = Math.max(1, Math.min(snapshot.maxPages, Math.max(discovered, tested)));
  const percent =
    snapshot.status === "queued"
      ? 4
      : repository
        ? (REPOSITORY_STEP[snapshot.progress.phase ?? ""] ?? 8)
        : Math.min(100, Math.round((tested / total) * 100));
  const phase =
    snapshot.status === "queued" && snapshot.progress.phase !== "retrying"
      ? "Waiting for a scanner"
      : (PHASES[snapshot.progress.phase ?? ""] ?? "Working");

  if (!ACTIVE.includes(snapshot.status)) return null;
  return (
    <div
      className="rounded-[var(--radius-panel)] border border-signal/40 bg-ink-900 p-5"
      aria-live="polite"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <ScanStatusBadge status={snapshot.status} />
          <span className="text-sm text-muted">{phase}</span>
        </div>
        <span className="text-sm tabular-nums text-muted">
          {repository
            ? `${snapshot.progress.filesScanned ?? 0} files read, ${snapshot.progress.findings ?? 0} findings so far`
            : `${tested} of ${Math.max(tested, discovered)} pages tested, ${snapshot.progress.findings ?? 0} findings so far`}
        </span>
      </div>
      <div
        className="mt-3 h-2 overflow-hidden rounded-full bg-ink-800"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label="Scan progress"
      >
        <div
          className="h-full rounded-full bg-signal-strong transition-[width] duration-700"
          style={{ width: `${percent}%` }}
        />
      </div>
      {snapshot.progress.currentUrl ? (
        <p className="mt-2 truncate font-mono text-xs text-faint">{snapshot.progress.currentUrl}</p>
      ) : null}
      {snapshot.status === "queued" && snapshot.progress.phase !== "retrying" ? (
        <p className="mt-3 text-sm text-muted">
          Scans start as soon as a scanner is running. If this stays queued, start one on any
          computer with Docker: <Link href="/docs#run-scanner">set up a scanner</Link>.
        </p>
      ) : null}
      {snapshot.progress.phase === "retrying" && snapshot.progress.lastError ? (
        <p className="mt-2 text-sm text-medium">
          Attempt {snapshot.progress.attempt} failed ({snapshot.progress.lastError}). It will be
          retried automatically.
        </p>
      ) : null}
    </div>
  );
}
