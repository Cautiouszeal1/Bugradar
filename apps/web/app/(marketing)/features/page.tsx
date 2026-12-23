import type { Metadata } from "next";

import { FindingCard } from "@/components/findings/finding-card";
import { CapabilityTable, Section } from "@/components/marketing/sections";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = { title: "Features" };

const WORKSPACE = [
  {
    title: "Evidence on every finding",
    body: "Affected URL, browser and viewport, screenshot, console or network details, steps to reproduce, expected and actual behaviour, and a suggested fix.",
  },
  {
    title: "Severity separate from confidence",
    body: "Severity says how much it matters; confidence says how sure the check is. A likely issue never masquerades as a confirmed one.",
  },
  {
    title: "One finding per problem",
    body: "Repeat detections update the same finding with first-seen and last-seen dates instead of piling up duplicates.",
  },
  {
    title: "Status you control",
    body: "Open, acknowledged, in progress, ignored or resolved, with a timeline of every change and internal comments.",
  },
  {
    title: "Verify a fix in one click",
    body: "Rescan just the affected page. If the issue is gone the finding resolves; if not, it reopens with fresh evidence.",
  },
  {
    title: "Reports developers can act on",
    body: "PDF, CSV and Markdown exports, plus disclosure drafts for contacts published in security.txt, sent only after you approve them.",
  },
];

export default function FeaturesPage() {
  return (
    <>
      <section className="mx-auto max-w-6xl px-5 pt-16 sm:pt-20">
        <h1 className="max-w-3xl text-4xl font-bold tracking-tight text-text sm:text-5xl">
          Everything a scan finds comes with proof
        </h1>
        <p className="mt-5 max-w-2xl text-lg leading-8 text-muted">
          BugRadar combines a real browser, network monitoring, layout and performance measurements,
          axe-core accessibility rules, passive security-header checks and code checks for your
          GitHub repository, then turns the results into findings your team can reproduce.
        </p>
      </section>

      <Section title="Checks">
        <CapabilityTable />
      </Section>

      <Section title="A workspace for fixing, not just finding">
        <div className="grid gap-10 lg:grid-cols-[1fr_22rem]">
          <ul className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
            {WORKSPACE.map((item) => (
              <li key={item.title}>
                <h3 className="font-semibold text-text">{item.title}</h3>
                <p className="mt-1.5 text-sm leading-6 text-muted">{item.body}</p>
              </li>
            ))}
          </ul>
          <div className="space-y-3">
            <p className="text-sm text-faint">Sample findings</p>
            <FindingCard
              finding={{
                title: "Uncaught error: Cannot read properties of undefined (reading 'price')",
                category: "javascript",
                severity: "medium",
                confidence: "confirmed",
                status: "in_progress",
                url: "https://shop.example/checkout/review",
                detector: "uncaught-exception",
              }}
            />
            <FindingCard
              finding={{
                title: "Broken link: /docs/getting-started",
                category: "availability",
                severity: "medium",
                confidence: "confirmed",
                status: "fixed_pending_verification",
                url: "https://shop.example/help",
                detector: "broken-internal-link",
              }}
            />
            <FindingCard
              finding={{
                title: "2 controls covered by another control",
                category: "responsive",
                severity: "medium",
                confidence: "likely",
                status: "open",
                url: "https://shop.example/",
                detector: "overlapping-controls",
                viewport: "390x844",
              }}
            />
          </div>
        </div>
      </Section>

      <section className="mx-auto max-w-6xl px-5 pt-24">
        <div className="flex flex-wrap items-center justify-between gap-6 rounded-[var(--radius-panel)] border border-line-strong bg-ink-900 p-8">
          <div>
            <h2 className="text-2xl font-bold text-text">Try it on your own site</h2>
            <p className="mt-1 text-muted">
              Free during the private beta. Verification takes a couple of minutes.
            </p>
          </div>
          <ButtonLink href="/signup" size="lg">
            Start a Free Scan
          </ButtonLink>
        </div>
      </section>
    </>
  );
}
