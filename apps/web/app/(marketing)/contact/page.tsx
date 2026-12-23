import type { Metadata } from "next";

import { AbuseForm } from "@/components/forms/abuse-form";
import { publicContactEmail, securityContactEmail } from "@/lib/env";

export const metadata: Metadata = { title: "Contact" };

export default function ContactPage() {
  const contact = publicContactEmail();
  const security = securityContactEmail();
  return (
    <div className="mx-auto grid max-w-6xl gap-14 px-5 pt-16 lg:grid-cols-2">
      <section>
        <h1 className="text-4xl font-bold tracking-tight text-text">Contact</h1>
        {contact ? (
          <p className="mt-4 text-lg leading-8 text-muted">
            Questions about BugRadar? Email{" "}
            <a className="text-signal underline" href={`mailto:${contact}`}>
              {contact}
            </a>
            .
          </p>
        ) : (
          <p className="mt-4 text-lg leading-8 text-muted">
            A contact address hasn&apos;t been set up for this deployment yet. The operator can set{" "}
            <code className="rounded bg-ink-800 px-1.5 py-0.5 text-sm">
              NEXT_PUBLIC_CONTACT_EMAIL
            </code>{" "}
            to show one here.
          </p>
        )}
        {security ? (
          <p className="mt-4 text-muted">
            For security vulnerabilities in BugRadar, use{" "}
            <a className="text-signal underline" href={`mailto:${security}`}>
              {security}
            </a>
            .
          </p>
        ) : null}
      </section>
      <section
        id="abuse"
        className="scroll-mt-24 rounded-[var(--radius-panel)] border border-line bg-ink-900 p-6"
      >
        <h2 className="text-xl font-bold text-text">Report abuse</h2>
        <p className="mt-1 mb-6 text-sm text-muted">
          Tell us if BugRadar scanned a website without the owner&apos;s permission or caused a
          problem. Reports are reviewed by a person.
        </p>
        <AbuseForm />
      </section>
    </div>
  );
}
