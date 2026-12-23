import type { Metadata } from "next";
import Link from "next/link";
import { LuFileText, LuGlobe } from "react-icons/lu";

import { SECURITY_SENSITIVE_CATEGORIES, SEVERITY_LABEL, uuidSchema } from "@bugradar/shared";

import { DeliveryBadge } from "@/components/findings/badges";
import { DisclosureDraftForm, ExportReportForm } from "@/components/forms/report-forms";
import { ButtonLink, buttonVariants } from "@/components/ui/button";
import {
  EmptyState,
  Label,
  PageHeader,
  Panel,
  PanelHeader,
  Select,
} from "@/components/ui/primitives";
import { listContacts, listFindings, listReports, listScans, listWebsites } from "@/lib/data";
import { formatDay, timeAgo } from "@/lib/utils";

export const metadata: Metadata = { title: "Reports" };
export const dynamic = "force-dynamic";

const CONTACT_TYPE_LABEL: Record<string, string> = {
  security_txt_contact: "security.txt contact",
  security_policy: "Disclosure policy",
  contact_page: "Contact page",
  support_page: "Support page",
  repository_security_policy: "Repository security policy",
};

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ website?: string; finding?: string }>;
}) {
  const params = await searchParams;
  const [websites, reports, scans] = await Promise.all([
    listWebsites(),
    listReports(),
    listScans({ limit: 100 }),
  ]);
  const draftWebsite = websites.find((w) => w.id === params.website) ?? null;
  const preselected =
    params.finding && uuidSchema.safeParse(params.finding).success ? [params.finding] : [];
  const [contacts, draftFindings] = draftWebsite
    ? await Promise.all([
        listContacts(draftWebsite.id),
        listFindings({ website: draftWebsite.id, status: "active" }),
      ])
    : [[], { rows: [], total: 0 }];

  const siteOptions = websites.map((w) => ({
    id: w.id,
    name: w.name,
    scans: scans
      .filter(
        (s) =>
          s.website_id === w.id &&
          s.kind === "full" &&
          (s.status === "completed" || s.status === "partial"),
      )
      .slice(0, 10)
      .map((s) => ({ id: s.id, label: `Scan of ${formatDay(s.completed_at ?? s.requested_at)}` })),
  }));

  if (websites.length === 0) {
    return (
      <>
        <PageHeader title="Reports" />
        <Panel>
          <EmptyState
            icon={<LuGlobe />}
            title="Add a website first"
            action={<ButtonLink href="/app/websites/new">Add website</ButtonLink>}
          >
            Reports are built from scan findings.
          </EmptyState>
        </Panel>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Reports"
        description="Export findings as PDF, CSV or Markdown, or draft a report for a site's published contact."
      />
      <div className="grid gap-6 xl:grid-cols-2 xl:items-start *:min-w-0">
        <Panel>
          <PanelHeader
            title="Export a report"
            description="A snapshot of which findings to include. Downloads always show their latest details."
          />
          <div className="p-5">
            <ExportReportForm websites={siteOptions} defaultWebsiteId={draftWebsite?.id} />
          </div>
        </Panel>

        <Panel id="draft" className="scroll-mt-6">
          <PanelHeader
            title="Draft a report for a contact"
            description="You review every draft and send it yourself. BugRadar never emails anyone."
          />
          <div className="space-y-5 p-5">
            <form method="get" className="flex flex-wrap items-end gap-3">
              <div className="min-w-56 flex-1">
                <Label htmlFor="draft-website">Website</Label>
                <Select
                  id="draft-website"
                  name="website"
                  defaultValue={draftWebsite?.id ?? ""}
                  className="mt-1.5"
                >
                  <option value="" disabled>
                    Choose a website
                  </option>
                  {websites.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </Select>
              </div>
              <button type="submit" className={buttonVariants({ variant: "secondary" })}>
                Continue
              </button>
            </form>
            {draftWebsite ? (
              contacts.length === 0 ? (
                <p className="text-sm text-muted">
                  No contacts found for {draftWebsite.name} yet.{" "}
                  <Link
                    href={`/app/contacts?website=${draftWebsite.id}`}
                    className="text-signal hover:underline"
                  >
                    Discover published contacts
                  </Link>{" "}
                  first.
                </p>
              ) : draftFindings.rows.length === 0 ? (
                <p className="text-sm text-muted">
                  {draftWebsite.name} has no unresolved findings to report.
                </p>
              ) : (
                <DisclosureDraftForm
                  websiteId={draftWebsite.id}
                  contacts={contacts.map((c) => ({
                    id: c.id,
                    value: c.value,
                    typeLabel: CONTACT_TYPE_LABEL[c.contact_type] ?? c.contact_type,
                    intendedForSecurity: c.intended_for_security,
                  }))}
                  findings={draftFindings.rows.map((f) => ({
                    id: f.id,
                    title: f.title,
                    severityLabel: SEVERITY_LABEL[f.severity],
                    security: SECURITY_SENSITIVE_CATEGORIES.includes(f.category),
                  }))}
                  preselected={preselected}
                />
              )
            ) : null}
          </div>
        </Panel>
      </div>

      <Panel className="mt-6">
        <PanelHeader title="Your reports" />
        {reports.length === 0 ? (
          <EmptyState icon={<LuFileText />} title="No reports yet">
            Reports you create appear here.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {reports.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/app/reports/${r.id}`}
                  className="flex flex-wrap items-center gap-4 px-5 py-3.5 hover:bg-ink-850"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-text">{r.title}</p>
                    <p className="text-xs text-faint">
                      {r.kind === "export" ? "Export" : "Contact draft"},{" "}
                      {r.websites?.name ?? "Website"}, {r.finding_ids.length}{" "}
                      {r.finding_ids.length === 1 ? "finding" : "findings"}
                    </p>
                  </div>
                  {r.kind === "disclosure" && r.delivery_status ? (
                    <DeliveryBadge status={r.delivery_status} />
                  ) : null}
                  <span className="w-24 text-right text-sm text-muted">
                    {timeAgo(r.created_at)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
