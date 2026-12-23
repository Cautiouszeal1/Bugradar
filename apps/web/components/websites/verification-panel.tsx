import { VERIFICATION, verificationRecordName } from "@bugradar/shared";

import { CheckVerificationForm, StartVerificationForm } from "@/components/forms/website-forms";
import { CopyButton } from "@/components/ui/client";
import { Notice, Panel, PanelHeader } from "@/components/ui/primitives";
import type { VerificationRow, WebsiteRow } from "@/lib/data";
import { formatDateTime, timeAgo } from "@/lib/utils";

export function Snippet({ label, value }: { label: string; value: string }) {
  const id = `snippet-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <div>
      <p id={id} className="text-sm text-faint">
        {label}
      </p>
      <div className="mt-1 flex items-start gap-2">
        <code
          aria-labelledby={id}
          className="min-w-0 flex-1 rounded-[var(--radius-control)] border border-line bg-ink-950 px-3 py-2 font-mono text-xs break-all text-text"
        >
          {value}
        </code>
        <CopyButton value={value} />
      </div>
    </div>
  );
}

export function VerificationPanel({
  website,
  verification,
}: {
  website: WebsiteRow;
  verification: VerificationRow | null;
}) {
  const pending = verification?.status === "pending" ? verification : null;
  return (
    <Panel>
      <PanelHeader
        title="Verify that you control this domain"
        description="Scans stay locked until this check passes. It protects other people's websites from being scanned without permission."
      />
      <div className="space-y-6 p-5">
        {pending ? (
          <div className="space-y-5">
            {pending.method === "dns_txt" ? (
              <>
                <p className="text-sm text-muted">
                  Add this TXT record at your DNS provider, then press Check now. New records can
                  take a few minutes to appear.
                </p>
                <Snippet
                  label="Record name (host)"
                  value={verificationRecordName(website.hostname)}
                />
                <p className="text-xs text-faint">
                  Most providers (Namecheap, GoDaddy, Cloudflare, Vercel) add your domain to the
                  host automatically, so enter only{" "}
                  <code className="font-mono text-muted">
                    {verificationRecordName(website.hostname).replace(
                      new RegExp(`\\.?${registrableHint(website.hostname)}$`),
                      "",
                    ) || VERIFICATION.dnsRecordPrefix}
                  </code>{" "}
                  in the host field.
                </p>
                <Snippet
                  label="Record value"
                  value={`${VERIFICATION.txtValuePrefix}${pending.token}`}
                />
              </>
            ) : pending.method === "html_file" ? (
              <>
                <p className="text-sm text-muted">
                  Create a file that contains the token and make it available at the address below.
                  Redirects to another host are not followed.
                </p>
                <Snippet
                  label="File address"
                  value={`${website.origin}${VERIFICATION.htmlFilePath}`}
                />
                <Snippet label="File content" value={pending.token} />
              </>
            ) : (
              <>
                <p className="text-sm text-muted">
                  Paste this tag inside the &lt;head&gt; of your homepage. It must be in the HTML
                  your server sends, not added by JavaScript.
                </p>
                <Snippet
                  label="Meta tag"
                  value={`<meta name="${VERIFICATION.metaName}" content="${pending.token}">`}
                />
              </>
            )}
            {pending.last_error ? (
              <Notice tone="warning" title={`Last check ${timeAgo(pending.last_checked_at)}`}>
                {pending.last_error}
              </Notice>
            ) : null}
            <div className="flex flex-wrap items-start justify-between gap-4">
              <CheckVerificationForm websiteId={website.id} />
              <p className="text-xs text-faint">
                Token expires {formatDateTime(pending.expires_at)}
              </p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted">
            {website.verification_status === "expired"
              ? "The previous token expired. Choose a method to get a new one."
              : "Choose how you'd like to prove ownership."}
          </p>
        )}
        <div className={pending ? "border-t border-line pt-5" : undefined}>
          <StartVerificationForm websiteId={website.id} current={pending?.method} />
        </div>
      </div>
    </Panel>
  );
}

/** Best guess at the part of the hostname a DNS provider appends (the last two labels). */
function registrableHint(hostname: string): string {
  return hostname.split(".").slice(-2).join(".").replace(/\./g, "\\.");
}
