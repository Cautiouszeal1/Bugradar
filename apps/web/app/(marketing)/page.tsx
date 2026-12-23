import Link from "next/link";

import { ProductPreview } from "@/components/marketing/product-preview";
import {
  CapabilityTable,
  Faq,
  FAQ_ITEMS,
  FREE_PLAN_LIMITS,
  SafetyList,
  Section,
  Steps,
} from "@/components/marketing/sections";
import { ButtonLink } from "@/components/ui/button";

export default async function LandingPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  const { account } = await searchParams;
  return (
    <>
      {account === "deleted" ? (
        <p role="status" className="mx-auto mt-6 max-w-6xl px-5 text-sm text-resolved">
          Your account and all its data were deleted.
        </p>
      ) : null}
      <section className="mx-auto grid max-w-6xl items-center gap-14 px-5 pt-16 pb-6 sm:pt-24 lg:grid-cols-[1.05fr_1fr]">
        <div>
          <h1 className="max-w-xl text-[2.6rem] leading-[1.05] font-bold tracking-[-0.03em] text-text sm:text-6xl">
            Find bugs before your users do.
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-8 text-muted">
            Test authorized websites, discover issues, collect technical evidence and help
            development teams fix problems before they affect users.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <ButtonLink href="/signup" size="lg">
              Start a Free Scan
            </ButtonLink>
            <ButtonLink href="/features" variant="secondary" size="lg">
              Explore Features
            </ButtonLink>
          </div>
          <p className="mt-6 max-w-md text-sm text-faint">
            Free during the private beta. Requires proof that you control the domain. No AI key or
            credit card needed.
          </p>
        </div>
        <ProductPreview />
      </section>

      <Section
        id="checks"
        title="What a scan checks"
        intro="A real Chromium browser loads each page, listens to the console and network, and measures the layout at four screen sizes."
      >
        <CapabilityTable />
      </Section>

      <Section
        id="how"
        title="From domain to verified fix"
        intro="Five steps, and nothing is scanned until you've proved the site is yours."
      >
        <Steps />
      </Section>

      <Section
        id="safety"
        title="Safe to point at production"
        intro="Scanned websites are treated as untrusted. These rules hold for every scan."
      >
        <SafetyList />
        <p className="mt-10 text-sm text-faint">
          BugRadar is not a penetration test and can&apos;t guarantee it finds every bug.{" "}
          <Link href="/security" className="text-signal underline">
            How BugRadar handles security
          </Link>
        </p>
      </Section>

      <Section
        id="pricing"
        title="Free while we learn what it costs"
        intro="BugRadar is in private beta. There are no paid plans yet, and limits are enforced so the free service stays reliable."
      >
        <div className="grid gap-8 lg:grid-cols-[1fr_1.2fr]">
          <div className="rounded-[var(--radius-panel)] border border-line-strong bg-ink-900 p-6">
            <p className="text-sm font-semibold text-signal">Private beta</p>
            <p className="mt-2 text-4xl font-bold text-text">Free</p>
            <p className="mt-2 text-sm text-muted">
              Paid plans will come later, once real usage and running costs are understood. Nothing
              you set up now will be locked away.
            </p>
            <ButtonLink href="/signup" className="mt-6 w-full">
              Start a Free Scan
            </ButtonLink>
          </div>
          <dl className="grid content-start gap-px overflow-hidden rounded-[var(--radius-panel)] border border-line bg-line sm:grid-cols-2">
            {FREE_PLAN_LIMITS.map(([term, value]) => (
              <div key={term} className="bg-ink-950 p-5">
                <dt className="text-sm text-faint">{term}</dt>
                <dd className="mt-1 font-semibold text-text">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </Section>

      <Section id="faq" title="Questions">
        <Faq items={FAQ_ITEMS} />
      </Section>
    </>
  );
}
