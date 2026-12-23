"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import type { IconType } from "react-icons";
import {
  LuBell,
  LuBug,
  LuCreditCard,
  LuFileText,
  LuGlobe,
  LuHistory,
  LuLayoutDashboard,
  LuLogOut,
  LuMenu,
  LuPlug,
  LuScanSearch,
  LuSettings,
  LuUsers,
  LuX,
} from "react-icons/lu";

import { Logo } from "@/components/brand/logo";
import { cn } from "@/lib/utils";

const NAV: Array<{ href: string; label: string; icon: IconType; exact?: boolean }> = [
  { href: "/app", label: "Overview", icon: LuLayoutDashboard, exact: true },
  { href: "/app/websites", label: "My Websites", icon: LuGlobe },
  { href: "/app/scans/new", label: "New Scan", icon: LuScanSearch, exact: true },
  { href: "/app/scans", label: "Scan History", icon: LuHistory },
  { href: "/app/issues", label: "Bugs & Issues", icon: LuBug },
  { href: "/app/contacts", label: "Developer Contacts", icon: LuUsers },
  { href: "/app/reports", label: "Reports", icon: LuFileText },
  { href: "/app/notifications", label: "Notifications", icon: LuBell },
  { href: "/app/integrations", label: "Integrations", icon: LuPlug },
  { href: "/app/billing", label: "Billing", icon: LuCreditCard },
  { href: "/app/settings", label: "Settings", icon: LuSettings },
];

function isActive(pathname: string, href: string, exact?: boolean) {
  if (exact) return pathname === href;
  if (href === "/app/scans")
    return (
      pathname === href || (pathname.startsWith("/app/scans/") && pathname !== "/app/scans/new")
    );
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AppSidebar({ email, unread }: { email: string | null; unread: number }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  const nav = (
    <nav aria-label="Dashboard" className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4">
      {NAV.map((item) => {
        const active = isActive(pathname, item.href, item.exact);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            onClick={() => setOpen(false)}
            className={cn(
              "flex items-center gap-3 rounded-[var(--radius-control)] px-3 py-2 text-sm transition-colors",
              active
                ? "bg-ink-800 font-semibold text-text"
                : "text-muted hover:bg-ink-850 hover:text-text",
            )}
          >
            <item.icon
              aria-hidden
              className={cn("size-4 shrink-0", active ? "text-signal" : "text-faint")}
            />
            <span className="flex-1">{item.label}</span>
            {item.href === "/app/notifications" && unread > 0 ? (
              <span
                className="rounded-full bg-signal-strong px-1.5 text-xs font-bold text-ink-950"
                aria-label={`${unread} unread`}
              >
                {unread > 99 ? "99+" : unread}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );

  const footer = (
    <div className="border-t border-line px-4 py-4">
      <p className="truncate text-sm text-muted" title={email ?? undefined}>
        {email ?? "Signed in"}
      </p>
      <form action="/auth/signout" method="post" className="mt-2">
        <button
          type="submit"
          className="flex items-center gap-2 text-sm text-faint hover:text-text"
        >
          <LuLogOut aria-hidden className="size-4" /> Sign out
        </button>
      </form>
    </div>
  );

  return (
    <>
      {/* Mobile top bar */}
      <div className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-ink-950/90 px-4 backdrop-blur lg:hidden">
        <Link href="/app" aria-label="BugRadar overview">
          <Logo />
        </Link>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="grid size-10 place-items-center rounded-md border border-line text-muted"
          aria-expanded={open}
          aria-controls="app-sidebar"
        >
          <LuMenu aria-hidden className="size-5" />
          <span className="sr-only">Open navigation</span>
        </button>
      </div>

      {open ? (
        <div
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          onClick={() => setOpen(false)}
          aria-hidden
        />
      ) : null}

      <aside
        id="app-sidebar"
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-line bg-ink-950 transition-transform lg:sticky lg:top-0 lg:h-dvh lg:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex h-16 items-center justify-between px-5">
          <Link href="/app" aria-label="BugRadar overview">
            <Logo />
          </Link>
          <button type="button" onClick={() => setOpen(false)} className="text-muted lg:hidden">
            <LuX aria-hidden className="size-5" />
            <span className="sr-only">Close navigation</span>
          </button>
        </div>
        {nav}
        {footer}
      </aside>
    </>
  );
}
