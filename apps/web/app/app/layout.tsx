import type { Metadata } from "next";

import { AppSidebar } from "@/components/app-shell/sidebar";
import { requireUser } from "@/lib/auth";
import { unreadNotificationCount } from "@/lib/data";

export const metadata: Metadata = {
  title: { default: "Dashboard", template: "%s · BugRadar" },
  robots: { index: false },
};

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const unread = await unreadNotificationCount();
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-signal-strong focus:px-3 focus:py-2 focus:text-ink-950"
      >
        Skip to content
      </a>
      <AppSidebar email={user.email} unread={unread} />
      <main id="main" className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
        {children}
      </main>
    </div>
  );
}
