import type { Metadata } from "next";
import Link from "next/link";
import { LuBell } from "react-icons/lu";

import { MarkReadForm, NotificationPrefsForm } from "@/components/forms/account-forms";
import { EmptyState, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";
import { getProfile, listNotifications } from "@/lib/data";
import { cn, timeAgo } from "@/lib/utils";

export const metadata: Metadata = { title: "Notifications" };
export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  const [notifications, profile] = await Promise.all([listNotifications(100), getProfile()]);
  const unread = notifications.filter((n) => !n.read_at).length;
  return (
    <>
      <PageHeader
        title="Notifications"
        description="Scan results and fix verifications."
        actions={
          unread > 0 ? <MarkReadForm notificationId="all" label="Mark all as read" /> : undefined
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_20rem] *:min-w-0">
        <Panel>
          {notifications.length === 0 ? (
            <EmptyState icon={<LuBell />} title="Nothing yet">
              You&apos;ll be notified here when scans finish and fixes are verified.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-line">
              {notifications.map((n) => (
                <li
                  key={n.id}
                  className={cn("flex items-start gap-4 px-5 py-4", !n.read_at && "bg-ink-850/60")}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "mt-2 size-2 shrink-0 rounded-full",
                      n.read_at ? "bg-transparent" : "bg-signal",
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-text">
                      {n.link ? (
                        <Link href={n.link} className="hover:text-signal">
                          {n.title}
                        </Link>
                      ) : (
                        n.title
                      )}
                      {!n.read_at ? <span className="sr-only"> (unread)</span> : null}
                    </p>
                    {n.body ? <p className="mt-0.5 text-sm text-muted">{n.body}</p> : null}
                    <p className="mt-1 text-xs text-faint">{timeAgo(n.created_at)}</p>
                  </div>
                  {!n.read_at ? <MarkReadForm notificationId={n.id} /> : null}
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel>
          <PanelHeader title="Preferences" />
          <div className="p-5">
            <NotificationPrefsForm prefs={profile?.notification_prefs ?? {}} />
          </div>
        </Panel>
      </div>
    </>
  );
}
