import type { Metadata } from "next";
import Link from "next/link";

import { CRAWLER_TOKEN, VERIFICATION } from "@bugradar/shared";

export const metadata: Metadata = { title: "Documentation" };

const TOC = [
  ["#getting-started", "Getting started"],
  ["#verification", "Verifying a domain"],
  ["#scans", "Scans"],
  ["#findings", "Findings"],
  ["#reports", "Reports and disclosure"],
  ["#crawler", "About the crawler"],
  ["#limits", "Limits"],
];

export default function DocsPage() {
  return (
    <div className="mx-auto grid max-w-6xl gap-12 px-5 pt-16 lg:grid-cols-[13rem_1fr]">
      <nav aria-label="On this page" className="hidden lg:block">
        <ul className="sticky top-24 space-y-1 text-sm">
          {TOC.map(([href, label]) => (
            <li key={href}>
              <a
                href={href}
                className="block rounded-md px-2 py-1.5 text-muted hover:bg-ink-850 hover:text-text"
              >
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <article className="prose-docs max-w-3xl">
        <h1 className="text-4xl font-bold tracking-tight text-text">Documentation</h1>
        <p className="mt-4 text-lg">
          How to set up BugRadar, read findings and understand what the scanner does.
        </p>

        <h2 id="getting-started">Getting started</h2>
        <ol>
          <li>Create an account and confirm your email address.</li>
          <li>
            Go to <strong>My Websites → Add website</strong> and enter your domain, for example{" "}
            <code>example.com</code>.
          </li>
          <li>Verify that you control the domain (below).</li>
          <li>
            Press <strong>Start scan</strong>. Progress updates live; a typical 25-page scan takes a
            few minutes.
          </li>
        </ol>

        <h2 id="verification">Verifying a domain</h2>
        <p>
          BugRadar won&apos;t scan a website until you prove you control it. Pick one method; each
          token expires after {VERIFICATION.tokenTtlDays} days.
        </p>
        <h3>DNS TXT record</h3>
        <p>
          Add a TXT record named <code>{VERIFICATION.dnsRecordPrefix}.example.com</code> with the
          value <code>{VERIFICATION.txtValuePrefix}&lt;your token&gt;</code>. DNS changes can take a
          few minutes to appear.
        </p>
        <h3>HTML file</h3>
        <p>
          Serve a file at <code>https://example.com{VERIFICATION.htmlFilePath}</code> whose content
          includes your token. Redirects to another host aren&apos;t followed.
        </p>
        <h3>Meta tag</h3>
        <p>
          Add{" "}
          <code>
            &lt;meta name=&quot;{VERIFICATION.metaName}&quot; content=&quot;&lt;your
            token&gt;&quot;&gt;
          </code>{" "}
          inside the <code>&lt;head&gt;</code> of your homepage. The tag must be in the HTML the
          server sends; tags added by JavaScript aren&apos;t seen.
        </p>
        <p>
          The <code>www.</code> version of a verified domain (or the bare domain, if you verified{" "}
          <code>www.</code>) is treated as the same site. Other subdomains need their own
          verification.
        </p>

        <h2 id="scans">Scans</h2>
        <p>
          A full scan visits up to 25 same-site pages, four links deep, starting at your homepage.
          On each page BugRadar records:
        </p>
        <ul>
          <li>the HTTP status, redirects and load time;</li>
          <li>console errors, uncaught exceptions and failed requests;</li>
          <li>accessibility rule violations (axe-core, WCAG 2.2 A/AA);</li>
          <li>form and interaction problems, such as in-page links to missing sections;</li>
          <li>layout problems at 1440, 768, 390 and 375 px.</li>
        </ul>
        <p>
          You can cancel a running scan at any time. Scans that stop because of a temporary problem
          are retried automatically, up to three attempts.
        </p>

        <h2 id="findings">Findings</h2>
        <p>
          <strong>Severity</strong> (critical, high, medium, low, info) describes impact.{" "}
          <strong>Confidence</strong> describes certainty: <em>confirmed</em> means it was measured
          directly, <em>likely</em> means a heuristic flagged it, <em>informational</em> is
          advisory. The outline of the confidence badge shows the same thing: solid, dashed or
          dotted.
        </p>
        <p>
          The same problem found again updates the existing finding. A resolved finding that comes
          back is reopened automatically. Use <strong>Verify fix</strong> to rescan just the
          affected page: the finding resolves if the problem is gone and reopens if it isn&apos;t.
        </p>

        <h2 id="reports">Reports and disclosure</h2>
        <p>
          Download findings as PDF, CSV or Markdown from the Reports page. Reports are generated
          when you download them, so they always reflect current status.
        </p>
        <p>
          <strong>Developer contacts</strong> come only from published sources:{" "}
          <code>/.well-known/security.txt</code>, security policies and official contact or support
          pages. BugRadar never guesses email addresses. Disclosure drafts must be approved before
          you can mark them sent, and security findings can only go to a contact published for
          security reports.
        </p>

        <h2 id="crawler">About the crawler</h2>
        <p>If you operate a website and see BugRadar in your logs, this is what it does:</p>
        <ul>
          <li>
            It identifies itself with <code>{CRAWLER_TOKEN}</code> in the User-Agent.
          </li>
          <li>
            It only scans domains whose owner has verified control, at most once every few minutes
            per site.
          </li>
          <li>
            It follows robots.txt rules for <code>{CRAWLER_TOKEN}</code> or <code>*</code> unless
            the verified owner turns that off.
          </li>
          <li>
            It never submits forms, logs in, or follows links that look like logout or delete
            actions.
          </li>
          <li>It checks outbound links on scanned pages with a single lightweight request each.</li>
        </ul>
        <p>
          To report unwanted scanning, use the <Link href="/contact#abuse">abuse report form</Link>.
        </p>

        <h2 id="limits">Limits</h2>
        <p>
          The free beta plan allows 3 websites (1 verified), 10 scans and 20 fix verifications per
          24 hours, and 25 pages per scan. Your current usage is on the Billing page.
        </p>
      </article>
    </div>
  );
}
