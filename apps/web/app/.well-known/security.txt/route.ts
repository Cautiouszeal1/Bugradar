import { appUrl, securityContactEmail } from "@/lib/env";

export const dynamic = "force-dynamic";

/** RFC 9116 security.txt for BugRadar itself (only when a contact is configured). */
export function GET() {
  const contact = securityContactEmail();
  if (!contact) return new Response("Not found", { status: 404 });
  const expires = new Date(Date.now() + 180 * 24 * 3600 * 1000).toISOString();
  const base = appUrl();
  const body = [
    `Contact: mailto:${contact}`,
    `Expires: ${expires}`,
    "Preferred-Languages: en",
    `Canonical: ${base}/.well-known/security.txt`,
    `Policy: ${base}/security#disclosure`,
    "",
  ].join("\n");
  return new Response(body, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=3600",
    },
  });
}
