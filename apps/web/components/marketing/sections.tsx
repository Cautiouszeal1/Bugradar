import type { ReactNode } from "react";
import { LuEyeOff, LuGlobe, LuLock, LuMailCheck, LuShieldCheck } from "react-icons/lu";

import { cn } from "@/lib/utils";

export function Section({
  id,
  title,
  intro,
  children,
  className,
}: {
  id?: string;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} className={cn("mx-auto max-w-6xl scroll-mt-24 px-5 pt-24", className)}>
      <div className="max-w-2xl">
        <h2 className="text-3xl font-bold tracking-tight text-text sm:text-4xl">{title}</h2>
        {intro ? <p className="mt-3 text-lg leading-8 text-muted">{intro}</p> : null}
      </div>
      <div className="mt-10">{children}</div>
    </section>
  );
}

export const CAPABILITIES: Array<{
  name: string;
  checks: string[];
  status: "now" | "later";
  note?: string;
}> = [
  {
    name: "Availability & navigation",
    checks: [
      "Unreachable pages and HTTP errors",
      "Broken internal and external links",
      "Redirect loops and long redirect chains",
      "Missing images and downloads",
    ],
    status: "now",
  },
  {
    name: "Browser & JavaScript",
    checks: [
      "Uncaught exceptions with stack traces",
      "Console errors",
      "Failed scripts, styles, fonts and API calls",
      "Crashes, timeouts and hydration errors",
    ],
    status: "now",
  },
  {
    name: "Forms & interactions",
    checks: [
      "Fields and buttons without accessible names",
      "Required fields that aren't enforced",
      "In-page links to missing sections",
      "Loading states that never finish",
    ],
    status: "now",
    note: "Read-only: forms are never submitted.",
  },
  {
    name: "Responsive layout",
    checks: [
      "Sideways scrolling at 375, 390, 768 and 1440 px",
      "Clipped text and oversized images",
      "Overlapping controls",
      "Mobile menus that don't open",
    ],
    status: "now",
  },
  {
    name: "Accessibility",
    checks: [
      "WCAG 2.2 A/AA rules via axe-core",
      "Alt text, labels, contrast and ARIA",
      "Heading order and document language",
    ],
    status: "now",
    note: "Automated checks cover part of WCAG; manual review is still needed.",
  },
  {
    name: "Performance",
    checks: [
      "Largest Contentful Paint, layout shift and blocking time",
      "Page weight, compression and caching",
      "Oversized images and render-blocking scripts",
      "A lab score per page and the slowest pages",
    ],
    status: "now",
    note: "Lab measurements from BugRadar's browser; real visitors on phones are usually slower.",
  },
  {
    name: "SEO & sharing",
    checks: [
      "Missing, duplicate and overlong titles and descriptions",
      "Canonical tags, noindex and the mobile viewport tag",
      "robots.txt, the XML sitemap and structured data",
      "Social preview (Open Graph) tags",
    ],
    status: "now",
  },
  {
    name: "Security headers & TLS",
    checks: [
      "HTTPS, the http→https redirect and HSTS",
      "Content-Security-Policy and clickjacking protection",
      "Cookie flags, mixed content and certificate expiry",
      "security.txt and version disclosure",
    ],
    status: "now",
    note: "Passive only: nothing is attacked. A missing header is a hardening gap, not proof of a vulnerability.",
  },
  {
    name: "Code & dependencies",
    checks: [
      "Dependencies with known vulnerabilities (OSV.dev)",
      "Committed API keys, tokens and private keys",
      "Risky code patterns, Dockerfiles and compose files",
      "GitHub Actions script injection and unsafe triggers",
    ],
    status: "now",
    note: "Public GitHub repositories you prove you can push to. Private repositories come later.",
  },
];

/** A datasheet rather than a grid of identical cards: category, checks, availability. */
export function CapabilityTable({ compact = false }: { compact?: boolean }) {
  return (
    <div className="overflow-hidden rounded-[var(--radius-panel)] border border-line">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">What BugRadar checks</caption>
        <thead className="bg-ink-900 text-faint">
          <tr>
            <th scope="col" className="w-1/4 px-5 py-3 font-semibold">
              Area
            </th>
            <th scope="col" className="px-5 py-3 font-semibold">
              Checks
            </th>
            <th scope="col" className="w-36 px-5 py-3 font-semibold">
              Availability
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {CAPABILITIES.map((row) => (
            <tr key={row.name} className={row.status === "later" ? "text-faint" : undefined}>
              <th scope="row" className="px-5 py-4 align-top font-semibold text-text">
                {row.name}
              </th>
              <td className="px-5 py-4 align-top">
                <ul className={cn("grid gap-x-6 gap-y-1", !compact && "sm:grid-cols-2")}>
                  {row.checks.map((check) => (
                    <li key={check} className={row.status === "now" ? "text-muted" : undefined}>
                      {check}
                    </li>
                  ))}
                </ul>
                {row.note ? <p className="mt-2 text-xs text-faint">{row.note}</p> : null}
              </td>
              <td className="px-5 py-4 align-top">
                {row.status === "now" ? (
                  <span className="text-sm font-semibold text-resolved">Available now</span>
                ) : (
                  <span className="text-sm">Coming later</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const STEPS: Array<{ title: string; body: string }> = [
  {
    title: "Add your website",
    body: "Enter the domain you want to test. BugRadar only registers the origin, never paths with credentials.",
  },
  {
    title: "Prove you control it",
    body: "Add a DNS TXT record, upload a small HTML file or paste a meta tag. Scans stay locked until this passes.",
  },
  {
    title: "Run a scan",
    body: "A real Chromium browser visits up to 25 pages, records errors and failed requests, and checks layout at four screen sizes.",
  },
  {
    title: "Review the evidence",
    body: "Every finding has the affected URL, steps to reproduce, screenshots or console output, and a suggested fix.",
  },
  {
    title: "Report and verify the fix",
    body: "Export a PDF or CSV, draft a message to the right contact, then rescan just that issue to confirm it's gone.",
  },
];

export function Steps() {
  return (
    <ol className="grid gap-px overflow-hidden rounded-[var(--radius-panel)] border border-line bg-line sm:grid-cols-2 lg:grid-cols-5">
      {STEPS.map((step, index) => (
        <li key={step.title} className="bg-ink-950 p-5">
          <span className="font-mono text-sm text-signal">
            {String(index + 1).padStart(2, "0")}
          </span>
          <h3 className="mt-3 text-base font-semibold text-text">{step.title}</h3>
          <p className="mt-2 text-sm leading-6 text-muted">{step.body}</p>
        </li>
      ))}
    </ol>
  );
}

const SAFETY = [
  {
    icon: LuShieldCheck,
    title: "Only verified domains",
    body: "Deep scans require proof that you control the domain. Someone else's site can't be added and scanned.",
  },
  {
    icon: LuGlobe,
    title: "Public addresses only",
    body: "Every connection, redirect and subresource is checked against private, internal and cloud-metadata ranges before it's made.",
  },
  {
    icon: LuLock,
    title: "Read-only by default",
    body: "No form submissions, logins or purchases. Links that look like logout or delete are skipped, and robots.txt is respected.",
  },
  {
    icon: LuEyeOff,
    title: "Evidence stays private",
    body: "Cookies and tokens are never recorded, secrets are masked, and screenshots are visible only to your account.",
  },
  {
    icon: LuMailCheck,
    title: "You approve every message",
    body: "BugRadar drafts reports for developer contacts it finds in security.txt. Nothing is sent without your review.",
  },
];

export function SafetyList() {
  return (
    <ul className="grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
      {SAFETY.map((item) => (
        <li key={item.title} className="flex gap-4">
          <item.icon aria-hidden className="mt-1 size-5 shrink-0 text-signal" />
          <div>
            <h3 className="font-semibold text-text">{item.title}</h3>
            <p className="mt-1 text-sm leading-6 text-muted">{item.body}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

export const FREE_PLAN_LIMITS: Array<[string, string]> = [
  ["Verified websites", "1 (add up to 3)"],
  ["Scans", "10 per 24 hours"],
  ["Fix verifications", "20 per 24 hours"],
  ["Pages per scan", "25"],
  ["Screen sizes", "375, 390, 768 and 1440 px"],
  ["Reports", "PDF, CSV and Markdown"],
];

export function Faq({ items }: { items: Array<{ q: string; a: ReactNode }> }) {
  return (
    <div className="divide-y divide-line rounded-[var(--radius-panel)] border border-line">
      {items.map((item) => (
        <details key={item.q} className="group px-5 py-4 open:bg-ink-900/60">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold text-text [&::-webkit-details-marker]:hidden">
            {item.q}
            <span
              aria-hidden
              className="text-xl leading-none text-faint transition-transform group-open:rotate-45"
            >
              +
            </span>
          </summary>
          <div className="mt-3 max-w-3xl text-sm leading-7 text-muted">{item.a}</div>
        </details>
      ))}
    </div>
  );
}

export const FAQ_ITEMS: Array<{ q: string; a: ReactNode }> = [
  {
    q: "Can I scan a website I don't own?",
    a: "No. A full scan only starts after you prove control of the domain with a DNS record, an HTML file or a meta tag. If you're assessing a client's site, ask them to add the record or file for you.",
  },
  {
    q: "Is this a penetration test?",
    a: "No. BugRadar runs safe, automated quality checks: broken pages, JavaScript errors, failed requests, layout, accessibility, performance and SEO problems, passive security-header checks and code checks of repositories you own. It never attempts exploits, brute force or unauthorized access, and it can't promise to find every bug.",
  },
  {
    q: "Will a scan change anything on my site?",
    a: "Scans are read-only. BugRadar loads pages like a visitor, doesn't submit forms, skips links that look like logout or delete actions and follows robots.txt by default. The one interaction it performs is opening and closing a mobile menu button.",
  },
  {
    q: "How are false positives handled?",
    a: "Each finding is labelled confirmed, likely or informational. Access-denied pages and external links that block automated checks are never reported as confirmed bugs, and you can mark any finding as ignored.",
  },
  {
    q: "Do I need an AI API key?",
    a: "No. Scanning, findings and reports work without any AI service. Optional AI explanations are planned for later and will be clearly marked as suggestions.",
  },
  {
    q: "Does BugRadar email developers for me?",
    a: "Not automatically. It finds published contacts (such as security.txt), drafts a report and waits for your approval. During the beta you send the approved draft from your own email client.",
  },
];
