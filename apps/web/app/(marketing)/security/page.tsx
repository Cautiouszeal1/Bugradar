import type { Metadata } from "next";
import Link from "next/link";

import { securityContactEmail } from "@/lib/env";

export const metadata: Metadata = { title: "Security" };

export default function SecurityPage() {
  const contact = securityContactEmail();
  return (
    <article className="prose-docs mx-auto max-w-3xl px-5 pt-16">
      <h1 className="text-4xl font-bold tracking-tight text-text">Security</h1>
      <p className="mt-4 text-lg">
        How BugRadar protects your data, how the scanner stays safe, and how to report a
        vulnerability in BugRadar itself.
      </p>

      <h2>Your data</h2>
      <ul>
        <li>
          Every table is protected by row-level security: accounts can only read and change their
          own websites, scans, findings and reports.
        </li>
        <li>
          Screenshots and evidence live in a private storage bucket and are shown through links that
          expire after a few minutes.
        </li>
        <li>
          Cookie values and authorization headers from scanned sites are never recorded (cookie
          checks keep only names and flags). Tokens, keys, email addresses and card numbers are
          masked before evidence is stored.
        </li>
        <li>
          Privileged keys stay on the server and in the scan worker; the browser never receives
          them.
        </li>
      </ul>

      <h2>Scanner safety</h2>
      <ul>
        <li>
          Only verified domains can be scanned, and the destination is checked again when each scan
          starts.
        </li>
        <li>
          Every connection the browser makes goes through a proxy that refuses private, loopback,
          link-local, cloud-metadata and other reserved addresses, and ports other than 80 and 443.
        </li>
        <li>
          Redirects are checked hop by hop, and DNS answers are pinned so a domain can&apos;t switch
          to an internal address mid-scan.
        </li>
        <li>
          Scans are read-only, rate-limited per account and per website, and limited in pages, time
          and data transferred.
        </li>
        <li>
          Code checks read only public repositories whose owner proved push access. The archive is
          read in memory and never executed or written to disk, and committed secrets are reported
          by type and line without storing them or trying them.
        </li>
      </ul>
      <p>
        BugRadar is not a penetration testing tool. It does not attempt exploits, brute force,
        injection or any form of unauthorized access.
      </p>

      <h2 id="disclosure">Responsible disclosure</h2>
      {contact ? (
        <p>
          Found a vulnerability in BugRadar? Email <a href={`mailto:${contact}`}>{contact}</a> with
          steps to reproduce. Please give us reasonable time to fix it before disclosing it
          publicly, don&apos;t access data that isn&apos;t yours, and don&apos;t degrade the
          service. Our <a href="/.well-known/security.txt">security.txt</a> has the same details.
        </p>
      ) : (
        <p>
          A security contact hasn&apos;t been configured for this deployment yet. The operator can
          set <code>SECURITY_CONTACT_EMAIL</code> to publish one here and in{" "}
          <code>/.well-known/security.txt</code>.
        </p>
      )}

      <h2>Report abuse</h2>
      <p>
        If you believe BugRadar scanned your website without permission, use the{" "}
        <Link href="/contact#abuse">abuse report form</Link>.
      </p>
    </article>
  );
}
