import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LuExternalLink, LuFileText } from "react-icons/lu";

import {
  CATEGORY_LABEL,
  detectorMethod,
  SECURITY_SENSITIVE_CATEGORIES,
  STATUS_LABEL,
  uuidSchema,
} from "@bugradar/shared";

import {
  ConfidenceBadge,
  ScanStatusBadge,
  SeverityBadge,
  StatusBadge,
} from "@/components/findings/badges";
import { EvidenceList } from "@/components/findings/evidence-view";
import { ScanProgress } from "@/components/scans/scan-progress";
import {
  CommentForm,
  DeleteCommentForm,
  StatusForm,
  VerifyFixForm,
} from "@/components/forms/finding-forms";
import { ButtonLink } from "@/components/ui/button";
import { DataList, Notice, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";
import { getFinding, getFindingDetails, getWebsite } from "@/lib/data";
import { formatDateTime, timeAgo } from "@/lib/utils";

export const metadata: Metadata = { title: "Finding" };
export const dynamic = "force-dynamic";

const EVENT_LABEL: Record<string, string> = {
  created: "First detected",
  status_changed: "Status changed",
  reopened: "Reopened",
  resolved_not_seen: "Resolved: no longer found",
  verification_requested: "Fix verification requested",
  verification_passed: "Fix verified",
  verification_failed: "Fix verification: still present",
  verification_inconclusive: "Fix verification inconclusive",
};

export default async function FindingPage({ params }: { params: Promise<{ findingId: string }> }) {
  const { findingId } = await params;
  if (!uuidSchema.safeParse(findingId).success) notFound();
  const finding = await getFinding(findingId);
  if (!finding) notFound();
  const [details, website] = await Promise.all([
    getFindingDetails(findingId),
    getWebsite(finding.website_id),
  ]);
  const codeFinding = finding.category === "repository";
  // Code findings are re-checked by a code check of their repository, which
  // doesn't depend on the website's domain verification.
  const verified = codeFinding || website?.verification_status === "verified";
  const activeVerification = details.verifications.find((s) =>
    ["queued", "running", "cancel_requested"].includes(s.status),
  );
  const verifying = Boolean(activeVerification);
  const sensitive = SECURITY_SENSITIVE_CATEGORIES.includes(finding.category);
  const steps = Array.isArray(finding.reproduction_steps) ? finding.reproduction_steps : [];

  return (
    <>
      <p className="mb-2 text-sm">
        <Link href="/app/issues" className="text-signal hover:underline">
          ← Bugs &amp; Issues
        </Link>
      </p>
      <PageHeader
        title={finding.title}
        description={`${CATEGORY_LABEL[finding.category]} on ${finding.websites?.name ?? "this website"}`}
      />
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <SeverityBadge severity={finding.severity} />
        <ConfidenceBadge confidence={finding.confidence} />
        <StatusBadge status={finding.status} />
      </div>

      {activeVerification ? (
        <div className="mb-6">
          <ScanProgress
            scanId={activeVerification.id}
            initial={{
              status: activeVerification.status,
              kind: activeVerification.kind,
              progress: activeVerification.progress ?? {},
              maxPages: 1,
            }}
          />
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[1fr_21rem] *:min-w-0">
        <div className="min-w-0 space-y-6">
          <Panel>
            <PanelHeader title="What was found" />
            <div className="space-y-5 p-5 text-sm leading-6">
              <p className="text-text">{finding.description}</p>
              <DataList
                items={[
                  [
                    codeFinding ? "File on GitHub" : "Affected URL",
                    <a
                      key="u"
                      href={finding.url}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="inline-flex items-center gap-1 font-mono text-xs break-all text-signal hover:underline"
                    >
                      {finding.url} <LuExternalLink aria-hidden className="size-3.5 shrink-0" />
                    </a>,
                  ],
                  ["Detection method", detectorMethod(finding.detector)],
                  ...(codeFinding
                    ? []
                    : ([
                        [
                          "Browser and viewport",
                          [finding.browser, finding.viewport].filter(Boolean).join(", ") || "—",
                        ],
                      ] as Array<[string, string]>)),
                  ["First seen", formatDateTime(finding.first_seen_at)],
                  [
                    "Last seen",
                    `${formatDateTime(finding.last_seen_at)} (${timeAgo(finding.last_seen_at)})`,
                  ],
                  ["Times seen", finding.occurrence_count],
                ]}
              />
              {finding.confidence !== "confirmed" ? (
                <Notice tone="info">
                  {finding.confidence === "likely"
                    ? "Likely issue: the evidence points to a real problem, but check it on your site before acting."
                    : "Informational: worth knowing, but not necessarily a bug."}
                </Notice>
              ) : null}
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="Reproduce it" />
            <div className="space-y-5 p-5 text-sm leading-6">
              {steps.length > 0 ? (
                <ol className="list-decimal space-y-1.5 pl-5 text-text">
                  {steps.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
              ) : (
                <p className="text-muted">No reproduction steps were recorded.</p>
              )}
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-[var(--radius-control)] border border-line p-4">
                  <p className="text-xs font-semibold text-faint">Expected</p>
                  <p className="mt-1 text-text">{finding.expected ?? "—"}</p>
                </div>
                <div className="rounded-[var(--radius-control)] border border-critical/30 p-4">
                  <p className="text-xs font-semibold text-faint">Actual</p>
                  <p className="mt-1 text-text">{finding.actual ?? "—"}</p>
                </div>
              </div>
              {finding.remediation ? (
                <div>
                  <p className="text-xs font-semibold text-faint">Suggested fix</p>
                  <p className="mt-1 text-text">{finding.remediation}</p>
                </div>
              ) : null}
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title="Evidence"
              description="Collected by the scanner and redacted before storage. Screenshot links expire after five minutes."
            />
            <EvidenceList evidence={details.evidence} />
          </Panel>

          <Panel>
            <PanelHeader title="Internal notes" />
            <div className="space-y-4 p-5">
              {details.comments.length > 0 ? (
                <ul className="space-y-3">
                  {details.comments.map((c) => (
                    <li
                      key={c.id}
                      className="rounded-[var(--radius-control)] border border-line bg-ink-950 p-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-sm whitespace-pre-wrap text-text">{c.body}</p>
                        <DeleteCommentForm commentId={c.id} findingId={finding.id} />
                      </div>
                      <p className="mt-1 text-xs text-faint">{formatDateTime(c.created_at)}</p>
                    </li>
                  ))}
                </ul>
              ) : null}
              <CommentForm findingId={finding.id} />
            </div>
          </Panel>
        </div>

        <div className="space-y-6">
          <Panel>
            <PanelHeader title="Verify fix" />
            <div className="space-y-3 p-5 text-sm">
              <p className="text-muted">
                {codeFinding
                  ? "Runs a new code check of the repository to see whether the issue is gone. It counts against your daily code checks."
                  : "Re-test only this page to see whether the issue is gone. It counts against your daily verification scans."}
              </p>
              {!verified ? (
                <Notice tone="warning">
                  The website must be verified before it can be rescanned.
                </Notice>
              ) : null}
              {verifying ? (
                <p className="text-muted">
                  {codeFinding
                    ? "A code check is already queued or running."
                    : "A verification scan is already queued or running."}
                </p>
              ) : null}
              <VerifyFixForm
                findingId={finding.id}
                websiteId={finding.website_id}
                disabled={!verified || verifying || finding.status === "ignored"}
              />
              {details.verifications.length > 0 ? (
                <ul className="divide-y divide-line border-t border-line pt-2">
                  {details.verifications.map((s) => (
                    <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                      <Link
                        href={`/app/websites/${s.website_id}/scans/${s.id}`}
                        className="text-signal hover:underline"
                      >
                        {timeAgo(s.requested_at)}
                      </Link>
                      <ScanStatusBadge status={s.status} />
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="Status" />
            <div className="p-5">
              <StatusForm findingId={finding.id} status={finding.status} />
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="Report" />
            <div className="space-y-3 p-5 text-sm">
              <p className="text-muted">
                {sensitive
                  ? "Draft a disclosure for the site's published security contact. You review and send it yourself."
                  : "Draft a report for the site's published contact. You review and send it yourself."}
              </p>
              <ButtonLink
                href={`/app/reports?finding=${finding.id}&website=${finding.website_id}#draft`}
                variant="secondary"
                size="sm"
              >
                <LuFileText aria-hidden /> Draft a report
              </ButtonLink>
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="History" />
            <ol className="space-y-3 p-5">
              {details.events.map((e) => (
                <li key={e.id} className="border-l-2 border-line pl-3 text-sm">
                  <p className="text-text">
                    {EVENT_LABEL[e.event_type] ?? e.event_type}
                    {e.to_status && e.event_type === "status_changed"
                      ? `: ${STATUS_LABEL[e.to_status as keyof typeof STATUS_LABEL] ?? e.to_status}`
                      : ""}
                  </p>
                  {e.note ? <p className="text-muted">{e.note}</p> : null}
                  <p className="text-xs text-faint">
                    {e.actor === "system" ? "BugRadar" : "You"}, {timeAgo(e.created_at)}
                  </p>
                </li>
              ))}
              {details.events.length === 0 ? (
                <li className="text-sm text-muted">No history yet.</li>
              ) : null}
            </ol>
          </Panel>
        </div>
      </div>
    </>
  );
}
