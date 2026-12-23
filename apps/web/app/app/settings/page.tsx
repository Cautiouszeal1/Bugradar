import type { Metadata } from "next";

import { DeleteAccountForm, ProfileForm } from "@/components/forms/account-forms";
import { NewPasswordForm } from "@/components/forms/auth-forms";
import { DataList, Notice, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";
import { requireUser } from "@/lib/auth";
import { getProfile, listAuditLog } from "@/lib/data";
import { formatDateTime } from "@/lib/utils";

export const metadata: Metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

const ACTION_LABEL: Record<string, string> = {
  "website.created": "Added a website",
  "website.deleted": "Deleted a website",
  "domain_verification.started": "Started domain verification",
  "domain_verification.succeeded": "Verified a domain",
  "scan.requested": "Started a scan",
  "scan.cancel_requested": "Cancelled a scan",
  "finding.status_changed": "Changed a finding's status",
  "report.delivery_status": "Changed a report's delivery status",
  "contacts.discover": "Ran contact discovery",
};

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string }>;
}) {
  const [user, profile, audit, { saved }] = await Promise.all([
    requireUser(),
    getProfile(),
    listAuditLog(25),
    searchParams,
  ]);
  return (
    <>
      <PageHeader title="Settings" />
      {saved === "password" ? (
        <Notice tone="success" className="mb-6">
          Password changed.
        </Notice>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-2 *:min-w-0">
        <Panel>
          <PanelHeader title="Account" />
          <div className="space-y-6 p-5">
            <DataList
              items={[
                ["Email", user.email ?? "—"],
                ["Plan", profile?.plan === "free" ? "Free (private beta)" : (profile?.plan ?? "—")],
              ]}
            />
            <ProfileForm displayName={profile?.display_name ?? ""} />
          </div>
        </Panel>
        <Panel>
          <PanelHeader title="Change password" />
          <div className="p-5">
            <NewPasswordForm from="settings" />
          </div>
        </Panel>
        <Panel>
          <PanelHeader
            title="Recent account activity"
            description="Security-relevant actions on your account, newest first."
          />
          {audit.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted">No activity recorded yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {audit.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center justify-between gap-4 px-5 py-2.5 text-sm"
                >
                  <span className="text-text">{ACTION_LABEL[entry.action] ?? entry.action}</span>
                  <span className="text-xs whitespace-nowrap text-faint">
                    {formatDateTime(entry.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel className="border-critical/30">
          <PanelHeader
            title="Delete account"
            description="Removes your account, websites, scans, findings, evidence, contacts and reports permanently."
          />
          <div className="p-5">
            <DeleteAccountForm />
          </div>
        </Panel>
      </div>
    </>
  );
}
