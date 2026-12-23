import type { Metadata } from "next";

import { Faq, FREE_PLAN_LIMITS, Section } from "@/components/marketing/sections";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = { title: "Pricing" };

export default function PricingPage() {
  return (
    <>
      <section className="mx-auto max-w-6xl px-5 pt-16 sm:pt-20">
        <h1 className="max-w-3xl text-4xl font-bold tracking-tight text-text sm:text-5xl">
          Free during the private beta
        </h1>
        <p className="mt-5 max-w-2xl text-lg leading-8 text-muted">
          There are no paid plans yet. BugRadar runs on modest infrastructure, so the free plan has
          clear limits that are enforced on the server.
        </p>
      </section>

      <Section title="Free plan">
        <div className="grid gap-8 lg:grid-cols-[1fr_1.4fr]">
          <div className="rounded-[var(--radius-panel)] border border-line-strong bg-ink-900 p-6">
            <p className="text-4xl font-bold text-text">Free</p>
            <p className="mt-2 text-sm text-muted">No credit card. No trial clock.</p>
            <ButtonLink href="/signup" className="mt-6 w-full">
              Start a Free Scan
            </ButtonLink>
          </div>
          <table className="w-full overflow-hidden rounded-[var(--radius-panel)] border border-line text-left text-sm">
            <caption className="sr-only">Free plan limits</caption>
            <tbody className="divide-y divide-line">
              {FREE_PLAN_LIMITS.map(([term, value]) => (
                <tr key={term}>
                  <th scope="row" className="bg-ink-900 px-5 py-3.5 font-semibold text-text">
                    {term}
                  </th>
                  <td className="px-5 py-3.5 text-muted">{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Pricing questions">
        <Faq
          items={[
            {
              q: "Will paid plans be introduced?",
              a: "Probably, once there are real users and the cost of running scans is understood. Paid plans will be announced in advance; there are no discounts or countdowns to rush you.",
            },
            {
              q: "Why are there limits on a free plan?",
              a: "Each scan runs a real browser. Limits keep scans fast for everyone and prevent the service being used to hammer websites.",
            },
            {
              q: "What counts as a scan?",
              a: "Each full scan of a website counts once, however many pages it tests. Verifying a single fix is counted separately and has its own, higher allowance.",
            },
          ]}
        />
      </Section>
    </>
  );
}
