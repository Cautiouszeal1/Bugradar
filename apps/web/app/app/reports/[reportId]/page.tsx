import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LuDownload, LuExternalLink, LuMail } from "react-icons/lu";

import { canApproveDisclosure, toMarkdown, uuidSchema } from "@bugradar/shared";

import { DeliveryBadge } from "@/components/findings/badges";
import {
  DeleteReportForm,
  DeliveryStatusForm,
  EditDraftForm,
} from "@/components/forms/report-forms";
import { buttonVariants } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/client";
import { DataList, Notice, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";
import { buildReportData, loadReportFindings } from "@/features/reports/report-data";
import { getReport } from "@/lib/data";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/utils";

export const metadata: Metadata = { title: "Report" };
export const dynamic = "force-dynamic";

// Mail apps truncate or reject very long mailto: links.
const MAILTO_BODY_LIMIT = 1800;

export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ reportId: string }>;
  searchParams: Promise<{ truncated?: string }>;
}) {
  const [{ reportId }, { truncated }] = await Promise.all([params, searchParams]);
  if (!uuidSchema.safeParse(reportId).success) notFound();
  const report = await getReport(reportId);
  if (!report) notFound();
  const back = (
    <p className="mb-2 text-sm">
      <Link href="/app/reports" className="text-signal hover:underline">
        ← Reports
      </Link>
    </p>
  );

  if (report.kind === "export") {
    const data = await buildReportData(report);
    const markdown = toMarkdown(data);
    const href = (format: string) => `/api/reports/${report.id}/download?format=${format}`;
    return (
      <>
        {back}
        <PageHeader
          title={report.title}
          description={`${data.website.name}, created ${formatDateTime(report.created_at)}`}
        />
        {truncated ? (
          <Notice tone="warning" className="mb-6">
            This website had more findings than one report holds, so the 200 most severe were
            included.
          </Notice>
        ) : null}
        <div className="grid gap-6 lg:grid-cols-[20rem_1fr] *:min-w-0">
          <div className="space-y-6">
            <Panel>
              <PanelHeader title="Download" />
              <div className="flex flex-col gap-2 p-5">
                <a href={href("pdf")} className={buttonVariants({ variant: "primary" })}>
                  <LuDownload aria-hidden /> PDF
                </a>
                <a href={href("csv")} className={buttonVariants({ variant: "secondary" })}>
                  <LuDownload aria-hidden /> CSV
                </a>
                <a href={href("md")} className={buttonVariants({ variant: "secondary" })}>
                  <LuDownload aria-hidden /> Markdown
                </a>
              </div>
            </Panel>
            <Panel>
              <PanelHeader title="Details" />
              <div className="p-5">
                <DataList
                  items={[
                    ["Website", data.website.origin],
                    ["Findings", data.findings.length],
                    [
                      "Scan",
                      data.scan
                        ? `${data.scan.status}, ${formatDateTime(data.scan.completedAt)}`
                        : "All current findings",
                    ],
                    ["Resolved included", report.include_resolved ? "Yes" : "No"],
                  ]}
                />
              </div>
            </Panel>
            <DeleteReportForm reportId={report.id} />
          </div>
          <Panel>
            <PanelHeader
              title="Markdown"
              action={<CopyButton value={markdown} label="Copy Markdown" />}
            />
            <pre className="max-h-[70vh] overflow-auto p-5 font-mono text-xs leading-5 whitespace-pre-wrap text-muted">
              {markdown}
            </pre>
          </Panel>
        </div>
      </>
    );
  }

  // Disclosure draft
  const supabase = await createSupabaseServerClient();
  const [{ data: contactData }, findings] = await Promise.all([
    report.contact_id
      ? supabase
          .from("developer_contacts")
          .select("id, value, value_kind, intended_for_security, contact_type, verification_state")
          .eq("id", report.contact_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    loadReportFindings(report.website_id, report.finding_ids),
  ]);
  const contact = contactData as {
    id: string;
    value: string;
    value_kind: "email" | "url" | "phone";
    intended_for_security: boolean;
    contact_type: string;
    verification_state: string;
  } | null;
  const status = report.delivery_status ?? "draft";
  const body = report.body_markdown ?? "";
  const approval = canApproveDisclosure({
    contact: contact
      ? { intendedForSecurity: contact.intended_for_security, valueKind: contact.value_kind }
      : null,
    findingCategories: findings.map((f) => f.category),
    body,
  });
  const fullText = `${report.title}\n\n${body}`;
  const mailBody = encodeURIComponent(body);
  const mailto =
    contact?.value_kind === "email"
      ? `mailto:${encodeURIComponent(contact.value)}?subject=${encodeURIComponent(report.title)}${mailBody.length <= MAILTO_BODY_LIMIT ? `&body=${mailBody}` : ""}`
      : null;

  return (
    <>
      {back}
      <PageHeader
        title={report.title}
        description={`Draft for ${report.websites?.name ?? "a website"}, ${findings.length} ${findings.length === 1 ? "finding" : "findings"}`}
        actions={<DeliveryBadge status={status} />}
      />
      <Notice tone="info" className="mb-6">
        BugRadar doesn&apos;t send email. Once approved, copy the text or open it in your own email
        app. The status records what you tell BugRadar happened.
      </Notice>

      <div className="grid gap-6 xl:grid-cols-[1fr_22rem] *:min-w-0">
        <Panel>
          <PanelHeader
            title={status === "draft" ? "Edit draft" : "Message"}
            action={<CopyButton value={fullText} label="Copy text" />}
          />
          <div className="p-5">
            {status === "draft" ? (
              <EditDraftForm reportId={report.id} title={report.title} body={body} />
            ) : (
              <pre className="max-h-[70vh] overflow-auto font-mono text-xs leading-5 whitespace-pre-wrap text-text">
                {body}
              </pre>
            )}
          </div>
        </Panel>

        <div className="space-y-6">
          <Panel>
            <PanelHeader title="Recipient" />
            <div className="space-y-3 p-5 text-sm">
              {contact ? (
                <>
                  <p className="font-mono text-xs break-all text-text">{contact.value}</p>
                  <p className={contact.intended_for_security ? "text-resolved" : "text-muted"}>
                    {contact.intended_for_security
                      ? "Published for security reports."
                      : "General contact: keep security details out."}
                  </p>
                  {contact.verification_state === "expired" ? (
                    <Notice tone="warning">
                      This contact comes from an expired security.txt file and may be out of date.
                    </Notice>
                  ) : null}
                </>
              ) : (
                <p className="text-muted">
                  The contact was removed. Create a new draft to choose another.
                </p>
              )}
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="Next step" />
            <div className="space-y-4 p-5 text-sm">
              {status === "draft" ? (
                <>
                  <p className="text-muted">
                    Read the draft carefully. Approving locks it for sending.
                  </p>
                  {approval.allowed ? (
                    <DeliveryStatusForm
                      reportId={report.id}
                      status="approved"
                      label="Approve draft"
                      variant="primary"
                      confirm="Approve this draft? You've checked the recipient and every detail in the message."
                    />
                  ) : (
                    <Notice tone="warning">{approval.message}</Notice>
                  )}
                </>
              ) : null}
              {status === "approved" ? (
                <>
                  <p className="text-muted">
                    Send it from your own email or the site&apos;s contact form, then record that
                    you sent it.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {mailto ? (
                      <a
                        href={mailto}
                        className={buttonVariants({ variant: "secondary", size: "sm" })}
                      >
                        <LuMail aria-hidden /> Open in email app
                      </a>
                    ) : null}
                    {contact?.value_kind === "url" ? (
                      <a
                        href={contact.value}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        className={buttonVariants({ variant: "secondary", size: "sm" })}
                      >
                        <LuExternalLink aria-hidden /> Open contact page
                      </a>
                    ) : null}
                  </div>
                  {mailto && mailBody.length > MAILTO_BODY_LIMIT ? (
                    <p className="text-xs text-faint">
                      The message is too long for an email link. Copy the text and paste it into the
                      email.
                    </p>
                  ) : null}
                  <DeliveryStatusForm
                    reportId={report.id}
                    status="sent"
                    label="I've sent it"
                    confirm="Record that you sent this message yourself?"
                  />
                  <DeliveryStatusForm
                    reportId={report.id}
                    status="draft"
                    label="Back to draft"
                    variant="secondary"
                  />
                </>
              ) : null}
              {status === "sent" ? (
                <>
                  <p className="text-muted">
                    Sending doesn&apos;t mean it was read. Record a reply when you get one.
                  </p>
                  <DeliveryStatusForm
                    reportId={report.id}
                    status="acknowledged"
                    label="They acknowledged it"
                    variant="primary"
                  />
                  <DeliveryStatusForm
                    reportId={report.id}
                    status="delivery_failed"
                    label="It bounced or failed"
                    variant="danger"
                    withNote
                  />
                </>
              ) : null}
              {status === "delivery_failed" ? (
                <>
                  {report.delivery_error ? (
                    <p className="text-muted">Note: {report.delivery_error}</p>
                  ) : null}
                  <DeliveryStatusForm
                    reportId={report.id}
                    status="approved"
                    label="Try again"
                    variant="primary"
                  />
                  <DeliveryStatusForm
                    reportId={report.id}
                    status="draft"
                    label="Back to draft"
                    variant="secondary"
                  />
                </>
              ) : null}
              {status === "acknowledged" ? (
                <p className="text-resolved">The recipient acknowledged this report.</p>
              ) : null}
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="Timeline" />
            <div className="p-5">
              <DataList
                items={[
                  ["Drafted", formatDateTime(report.created_at)],
                  ["Approved", formatDateTime(report.approved_at)],
                  ["Sent (recorded by you)", formatDateTime(report.sent_at)],
                  ["Acknowledged", formatDateTime(report.acknowledged_at)],
                ]}
              />
            </div>
          </Panel>
          <DeleteReportForm reportId={report.id} />
        </div>
      </div>
    </>
  );
}
