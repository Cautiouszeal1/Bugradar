import type { Metadata } from "next";
import Link from "next/link";

import { CRAWLER_TOKEN, REPOSITORY_VERIFICATION, VERIFICATION } from "@bugradar/shared";

import { CopyButton } from "@/components/ui/client";

export const metadata: Metadata = { title: "Documentation" };

const TOC = [
  ["#getting-started", "Getting started"],
  ["#verification", "Verifying a domain"],
  ["#scans", "Scans"],
  ["#run-scanner", "Running a scanner"],
  ["#site-checks", "Performance, SEO and security"],
  ["#code-checks", "Code checks"],
  ["#findings", "Findings"],
  ["#reports", "Reports and disclosure"],
  ["#crawler", "About the crawler"],
  ["#limits", "Limits"],
];

const SCANNER_MAC_LINUX =
  "curl -fsSL https://raw.githubusercontent.com/Cautiouszeal1/bugradar/main/scripts/scanner.sh | bash";
const SCANNER_WINDOWS =
  "irm https://raw.githubusercontent.com/Cautiouszeal1/bugradar/main/scripts/scanner.ps1 | iex";

function Command({ value }: { value: string }) {
  return (
    <div className="my-4 flex items-start gap-2">
      <span className="min-w-0 flex-1 rounded-[var(--radius-control)] border border-line bg-ink-950 px-3 py-2 font-mono text-xs break-all text-text">
        {value}
      </span>
      <CopyButton value={value} />
    </div>
  );
}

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
          <li>layout problems at 1440, 768, 390 and 375 px;</li>
          <li>performance, search and security-header checks (next section).</li>
        </ul>
        <p>
          You can cancel a running scan at any time. Scans that stop because of a temporary problem
          are retried automatically, up to three attempts.
        </p>

        <h2 id="run-scanner">Running a scanner</h2>
        <p>
          Scans are run by a scanner: a small program that opens your pages in a real browser. It
          runs in Docker on any Mac, Windows PC or Linux computer, or on a server. Queued scans
          start as soon as one is running, and it keeps scanning in the background while the
          computer is on and online. One command sets it up: it checks Docker, asks for your
          Supabase secret key (hidden as you type, saved only on that computer) and starts the
          scanner in a locked-down container.
        </p>
        <p>
          <strong>Mac or Linux:</strong> open Terminal and run
        </p>
        <Command value={SCANNER_MAC_LINUX} />
        <p>
          <strong>Windows 10 or 11:</strong> open PowerShell and run
        </p>
        <Command value={SCANNER_WINDOWS} />
        <p>
          Run the same command again to see whether the scanner is running. If Docker is missing,
          the command tells you which version to install; Macs on macOS 12 need Docker Desktop
          4.41.2. Give Docker about 2 GB of memory.
        </p>
        <p>
          Phones and tablets, including Android, can&apos;t run the scanner, because it needs a
          desktop browser engine in a container. Use them to start scans and read results while a
          computer or server does the scanning. For scans around the clock, run the same command on
          a small Linux server and add the egress firewall rules from the deployment guide.
        </p>

        <h2 id="site-checks">Performance, SEO and security headers</h2>
        <p>
          These run during every full scan, from what a normal visit already receives. Results
          appear on the website&apos;s page and on each scan.
        </p>
        <h3>Performance</h3>
        <p>
          BugRadar measures Largest Contentful Paint, Cumulative Layout Shift, Total Blocking Time,
          First Contentful Paint and time to first byte on each page, plus page weight, uncompressed
          text, short cache lifetimes, render-blocking scripts and images much larger than
          displayed. The 0–100 score uses the same log-normal curves Lighthouse uses with
          Google&apos;s Core Web Vitals thresholds, but it is BugRadar&apos;s own lab score:
          it&apos;s measured once at desktop size without throttling, so phones on mobile data
          usually see slower numbers. These findings are marked <em>likely</em>.
        </p>
        <h3>SEO and sharing</h3>
        <p>
          Titles and meta descriptions (missing, duplicated or too long), canonical tags, noindex,
          the mobile viewport tag, structured data that doesn&apos;t parse, Open Graph preview tags,
          robots.txt and the XML sitemap. Pages listed in your sitemap are queued after your
          homepage&apos;s own links, so they can be tested too.
        </p>
        <h3>Security headers and TLS</h3>
        <p>
          HTTPS and the http→https redirect, HSTS, Content-Security-Policy (missing, report-only or
          allowing inline scripts), clickjacking protection, nosniff, Referrer-Policy,
          Permissions-Policy, cookie flags (only names and flags are recorded, never values), mixed
          content, certificate expiry, security.txt and version numbers in headers. These are
          passive: nothing is attacked, and a missing header is reported as a hardening gap, not as
          proof of a vulnerability. BugRadar isn&apos;t a substitute for a penetration test.
        </p>

        <h2 id="code-checks">Code checks</h2>
        <p>
          On a website&apos;s page, connect a public GitHub repository (owner/name or its URL). To
          prove you can push to it, commit a file named{" "}
          <code>{REPOSITORY_VERIFICATION.fileName}</code> to the root of the default branch
          containing the line BugRadar shows, then press <strong>Check ownership</strong>. No GitHub
          password or token is ever requested.
        </p>
        <p>A code check downloads the default branch as an archive and, in memory:</p>
        <ul>
          <li>
            reads lockfiles (npm, Yarn, pnpm, pip, Pipenv, Poetry, uv, Bundler, Cargo, Go modules,
            Composer and NuGet) and looks every exact version up in{" "}
            <a href="https://osv.dev" rel="noreferrer">
              OSV.dev
            </a>
            , which collects GitHub, PyPA, RustSec, Go and other advisories;
          </li>
          <li>
            looks for committed credentials with a distinctive format (cloud, GitHub, Stripe,
            Supabase service-role and similar keys, private keys, database URLs with passwords).
            Only the type, file, line and a four-character preview are kept, and keys are never
            tried;
          </li>
          <li>
            flags risky patterns (eval, HTML injection, SQL or shell commands built from strings,
            disabled TLS checks, secrets in public environment variables) in JavaScript, TypeScript,
            Python, PHP, Go and Ruby, plus Dockerfile, compose and committed <code>.env</code>{" "}
            problems;
          </li>
          <li>
            checks GitHub Actions workflows for script injection, pull_request_target workflows that
            run contributed code, write-all tokens and third-party actions not pinned to a commit.
          </li>
        </ul>
        <p>
          Code is never executed or written to disk. Code-pattern findings are <em>likely</em>, not
          proven vulnerabilities. Findings that a later check no longer sees are resolved
          automatically, but only for the parts of the check that ran completely. Private
          repositories (through a GitHub App) and Maven/Gradle projects come later.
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
          <li>
            Once per scan it also requests the http:// homepage (to see whether it redirects),{" "}
            <code>/.well-known/security.txt</code>, <code>/robots.txt</code> and the XML sitemap.
          </li>
        </ul>
        <p>
          To report unwanted scanning, use the <Link href="/contact#abuse">abuse report form</Link>.
        </p>

        <h2 id="limits">Limits</h2>
        <p>
          The free beta plan allows 3 websites (1 verified), 10 scans and 20 fix verifications per
          24 hours, 25 pages per scan, 3 connected repositories and 10 code checks per 24 hours.
          Repository archives over 50 MB are read only up to that size. Your current usage is on the
          Billing page.
        </p>
      </article>
    </div>
  );
}
