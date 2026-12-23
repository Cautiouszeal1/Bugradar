import type { Metadata } from "next";
import Link from "next/link";

import { SafetyList, Section, Steps } from "@/components/marketing/sections";

export const metadata: Metadata = { title: "How it works" };

export default function HowItWorksPage() {
  return (
    <>
      <section className="mx-auto max-w-6xl px-5 pt-16 sm:pt-20">
        <h1 className="max-w-3xl text-4xl font-bold tracking-tight text-text sm:text-5xl">
          How a BugRadar scan works
        </h1>
        <p className="mt-5 max-w-2xl text-lg leading-8 text-muted">
          From adding a domain to confirming a fix, every step is designed so that only the owner
          can scan a site, and only safe, read-only checks run.
        </p>
      </section>

      <Section title="The workflow">
        <Steps />
      </Section>

      <Section
        title="What happens during a scan"
        intro="Scans run in a separate worker, never inside the web request that started them."
      >
        <ol className="grid max-w-3xl gap-6">
          {[
            [
              "Destination check",
              "The worker resolves the domain again and refuses private, internal or cloud-metadata addresses, even though the domain was verified earlier.",
            ],
            [
              "robots.txt",
              "Rules for BugRadarBot (or *) decide which pages may be crawled. Site owners can switch this off in their website settings.",
            ],
            [
              "Page discovery",
              "Starting at the homepage, same-site links are followed breadth-first, up to 25 pages and four links deep. Duplicate and tracking-parameter URLs are merged.",
            ],
            [
              "Browser checks",
              "Each page loads once in Chromium. BugRadar records console errors, uncaught exceptions and failed requests, runs axe-core, then resizes the page to 768, 390 and 375 px to measure layout.",
            ],
            [
              "Link checks",
              "Links that weren't visited are checked with a lightweight request. External sites that block bots aren't reported as broken.",
            ],
            [
              "Findings",
              "Results are deduplicated against earlier scans, stored with redacted evidence, and you get a notification with the totals.",
            ],
          ].map(([title, body], index) => (
            <li key={title} className="grid grid-cols-[2.5rem_1fr] gap-4">
              <span className="font-mono text-sm text-signal">
                {String(index + 1).padStart(2, "0")}
              </span>
              <div>
                <h3 className="font-semibold text-text">{title}</h3>
                <p className="mt-1 text-sm leading-6 text-muted">{body}</p>
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <Section title="Safety rules">
        <SafetyList />
        <p className="mt-10 text-sm text-faint">
          Details for site operators are in{" "}
          <Link href="/docs#crawler" className="text-signal underline">
            About the crawler
          </Link>
          .
        </p>
      </Section>
    </>
  );
}
