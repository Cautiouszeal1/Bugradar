# BugRadar architecture

BugRadar lets an authorized website owner register a domain, prove control of it,
run safe automated checks in a real browser, review evidence-backed findings,
export reports, find legitimate disclosure contacts and verify fixes with targeted
rescans.

This document describes how the pieces fit together and why. The check-by-check
breakdown lives in [DETECTION-MATRIX.md](./DETECTION-MATRIX.md); current status is in
[BUILD-PROGRESS.md](./BUILD-PROGRESS.md).

## System overview

```text
            ┌────────────────────────── Browser ──────────────────────────┐
            │  Marketing pages, auth, dashboard (React Server Components) │
            └───────────────┬─────────────────────────────────────────────┘
                            │ HTTPS (cookies, server actions, polling)
┌───────────────────────────▼───────────────────────────┐
│ apps/web  — Next.js 16 App Router (Vercel)            │
│  • proxy.ts refreshes Supabase sessions               │
│  • server actions validate input with Zod             │
│  • user-scoped Supabase client  → RLS applies         │
│  • secret-key client only in server-only modules      │
│  • domain verification + contact discovery fetches    │
│    go through the shared SSRF-safe fetcher            │
└───────────────┬───────────────────────────────────────┘
                │ PostgREST / RPC (publishable key + user JWT)
┌───────────────▼───────────────────────────────────────┐
│ Supabase                                              │
│  • Postgres: tables, RLS, SECURITY DEFINER functions, │
│    database-backed job queue (scan_jobs)              │
│  • Auth: email + password                             │
│  • Storage: private "evidence" bucket                 │
└───────────────▲───────────────────────────────────────┘
                │ RPC + Storage (secret key, worker only)
┌───────────────┴───────────────────────────────────────┐
│ packages/scanner — Node worker (container)            │
│  • claims jobs with leases + heartbeats               │
│  • Playwright Chromium, one browser per scan          │
│  • every browser connection goes through an in-process│
│    egress proxy that validates the resolved IP        │
│  • detectors → normalized findings → upsert_findings  │
└───────────────┬───────────────────────────────────────┘
                │ only public IPs, allowed ports
                ▼
        Verified target website
```

`packages/shared` holds everything both sides need: domain types, Zod schemas, URL
normalization, redaction, the IP/hostname policy, the SSRF-safe fetcher, robots.txt
and security.txt parsers, and the CSV / Markdown / PDF report generators.

## Why a separate worker

Browser scans take minutes and need hundreds of megabytes of memory. They cannot
run inside short-lived HTTP requests or serverless functions. The worker is a
plain Node process that can run on a laptop (`npm run dev:worker`) or in a
container (`packages/scanner/Dockerfile`). Web and worker never call each other;
they communicate only through the database, so either can be restarted
independently.

## Trust boundaries and secrets

| Secret                               | Where it lives                              | Used for                                                                                                                          |
| ------------------------------------ | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Publishable key (`sb_publishable_…`) | Browser and server                          | Auth and RLS-protected queries                                                                                                    |
| Secret key (`sb_secret_…`)           | Web server (server-only modules) and worker | Marking a domain verified after a server-side check, audit logs, abuse reports, account deletion, the job queue, evidence uploads |

- `apps/web/lib/supabase/admin.ts` imports `server-only`, so bundling it into a
  client component fails the build.
- Users can never write verification state, findings, scans or jobs directly.
  Those changes happen inside `SECURITY DEFINER` functions that check
  `auth.uid()` and plan limits, or inside service-role-only functions.
- Column-level grants limit what users can update even on their own rows
  (for example only `name`, `respect_robots` and `max_pages` on `websites`).

## Scan lifecycle

| Step                                      | Where                                                                       |
| ----------------------------------------- | --------------------------------------------------------------------------- |
| 1. User submits a domain                  | `features/websites/actions.ts` → `parseWebsiteInput()`                      |
| 2. URL syntax and protocol validated      | `packages/shared/src/utils/url.ts`, `net/hostname.ts`                       |
| 3. Ownership confirmed                    | DNS TXT / HTML file / meta tag, `features/verification/`                    |
| 4. Scan row + queued job created          | `enqueue_scan()` SQL function (checks ownership, verification, limits)      |
| 5. Worker claims job                      | `claim_scan_job()` with `FOR UPDATE SKIP LOCKED` and a lease                |
| 6. Destinations revalidated               | `runScan()` preflight + egress proxy on every connection and redirect       |
| 7. Same-origin discovery                  | `crawler/frontier.ts` (limits, robots.txt, query-variant cap)               |
| 8. Detectors run with bounded concurrency | `engine/scan-engine.ts`, `detectors/*`                                      |
| 9. Normalize + deduplicate                | `findings/make.ts`, then `upsert_findings()` on `(website_id, fingerprint)` |
| 10. Evidence stored privately             | `queue/supabase-queue.ts` → `evidence` bucket under `<user_id>/…`           |
| 11. Progress + summary                    | `heartbeat_scan_job()` every 20 s, `complete_scan_job()`                    |
| 12. Completed / partial / failed          | `complete_scan_job()` / `fail_scan_job()` with error codes                  |
| 13. UI polls status                       | `GET /api/scans/[scanId]` every 3 s while active                            |
| 14. Review and report                     | Findings, reports and disclosure drafts in the dashboard                    |

## Job queue

The queue is a Postgres table, so the MVP needs no Redis.

- **Claiming:** `claim_scan_job(worker_id, lease_seconds)` picks the oldest runnable
  job with `FOR UPDATE SKIP LOCKED`, so two workers can never take the same job.
- **Leases and heartbeats:** a claimed job holds a lease (120 s by default). The
  worker extends it every 20 s and receives the scan's current status in return,
  which is how cancellation reaches a running scan.
- **Crash recovery:** a job whose lease expired is claimable again; this counts as
  an attempt.
- **Retries:** `fail_scan_job(..., retryable)` re-queues with exponential backoff
  (30 s, 60 s, 120 s …) until `max_attempts` (3).
- **Dead letter:** after the last attempt the job becomes `dead` and the scan
  `failed`, with the last error kept for debugging.
- **Cancellation:** `cancel_scan()` cancels a queued scan immediately or sets
  `cancel_requested`; the worker aborts at the next heartbeat and records
  `cancelled`.

## Scanner safety model

Scanned websites are untrusted input. The protections are layered so that a gap
in one layer does not expose internal networks.

1. **Authorization:** a full scan requires a verified domain (`enqueue_scan`).
2. **URL policy:** only `http:` / `https:`, no credentials in URLs, ports limited to
   an allowlist (`80,443` by default).
3. **Hostname policy:** IP literals, single-label names and internal suffixes
   (`localhost`, `.local`, `.internal`, `.lan`, `.home.arpa` …) are rejected.
4. **DNS validation:** every A/AAAA record must be public. Loopback, private,
   CGNAT, link-local (including `169.254.169.254` metadata), multicast,
   documentation, benchmarking, reserved, ULA, NAT64, 6to4 and Teredo ranges are
   blocked (`packages/shared/src/net/ip.ts`).
5. **Connection-time pinning:** Node requests use a custom `lookup` that connects
   to the exact address that was validated, defeating DNS rebinding.
6. **Redirects:** followed manually; each hop is revalidated, loops are detected,
   and verification fetches refuse cross-host redirects.
7. **Browser egress proxy:** Chromium is launched with a proxy that runs inside
   the worker (`safety/egress-proxy.ts`). Every HTTP request and HTTPS/WebSocket
   tunnel is resolved, validated and pinned there. The proxy requires per-scan
   credentials and caps bytes per connection.
8. **Browser lockdown:** `--host-resolver-rules` stops Chromium resolving names
   itself (everything must use the proxy), WebRTC is restricted to proxied
   traffic, downloads are refused, service workers are blocked.
9. **Resource limits:** page, depth, request-per-page, response-size, navigation
   timeout, total scan time and concurrency limits.
10. **Infrastructure egress (deployment step):** run the worker in a container as
    a non-root user with no host secrets and no Docker socket, and block private
    ranges and metadata endpoints at the network level (`docs/DEPLOYMENT.md`).
    Application-level checks are defence in depth, not a substitute.
11. **Redaction:** authorization headers and cookies are never captured; query
    secrets, JWTs, API-key patterns, emails and card numbers are masked in
    evidence and logs (`utils/redact.ts`).
12. **Rate limits:** per-user daily scan quotas, one active scan per website, a
    minimum interval between scans of the same site, and per-user limits on
    verification attempts and contact discovery.

Non-destructive by default: the scanner never submits forms, never logs in, never
clicks submit/purchase controls and skips links that look state-changing
(`/logout`, `/delete`, `/unsubscribe` …). The only interaction it performs is
toggling a mobile menu button that declares `aria-expanded` and `aria-controls`.

## Domain verification

Three methods, each with a random 64-hex-character token that expires after 7 days:

| Method    | What the owner does                                                         | What BugRadar checks                                             |
| --------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| DNS TXT   | Add `_bugradar-challenge.<host>` TXT `bugradar-verification=<token>`        | TXT records via DNS                                              |
| HTML file | Serve `/bugradar-verification.html` containing the token                    | Fetched through the SSRF-safe fetcher, same-host redirects only  |
| Meta tag  | Add `<meta name="bugradar-verification" content="<token>">` to the homepage | Homepage HTML (no JavaScript executed), same-host redirects only |

Refusing cross-host redirects prevents someone using an open redirect on a site
they do not control. Passing a check calls `mark_domain_verified()` with the
secret key; users cannot call it themselves. Verification never exempts a target
from the SSRF checks, which run again when every scan starts.

`www.` is treated as an alias of the verified hostname (and vice versa) because
sites commonly redirect between them; no other subdomain is in scope.

## Findings

- Every detector returns `FindingInput` objects (`packages/shared/src/types/domain.ts`),
  validated with Zod before storage.
- **Fingerprint** = SHA-256 of detector, normalized URL and a detector-specific
  stable key (for example the failing resource URL or the axe rule). A finding is
  unique per `(website_id, fingerprint)`; repeat detections update
  `last_seen_at`, `last_scan_id` and `occurrence_count` instead of duplicating.
- **Severity** reflects impact and context (a 500 on the homepage is critical, on a
  deep page high). **Confidence** is separate: `confirmed` (measured directly),
  `likely` (heuristic) or `informational`.
- **Status flow:** `open → acknowledged → in_progress → fixed_pending_verification
→ resolved`, plus `ignored`. A resolved finding detected again becomes
  `reopened` automatically.
- **Verify fix** queues a verification scan of the finding's page. If the same
  fingerprint is reproduced the finding is reopened; otherwise it is resolved.
  A page that cannot be loaded leaves the status unchanged and records an
  inconclusive event.

## Evidence

Screenshots (JPEG, viewport only, only for pages with findings) go to the private
`evidence` bucket at `<user_id>/<website_id>/<scan_id>/<hash>.jpg`. Storage RLS
allows reading only paths that start with your own user ID; the dashboard shows
them through short-lived signed URLs. Console and network evidence is stored as
redacted JSON. Each finding keeps evidence from its three most recent scans.

## Contact discovery and disclosure

Discovery (`packages/shared/src/contacts/discover.ts`, run by a rate-limited server
action) reads only what a site publishes for this purpose:

1. `/.well-known/security.txt`, then the legacy `/security.txt` (RFC 9116). Only
   `text/plain` responses count, so an HTML "soft 404" is ignored. Contacts are
   `valid` only when the file is served over HTTPS and has a future `Expires`.
2. Contact, support and vulnerability-disclosure pages linked from the homepage,
   on the same site, and only if robots.txt allows them (when the website respects
   robots.txt). Each page must answer HTTP 200 to be saved.
3. Role addresses (support@, contact@, security@ …) published as `mailto:` links
   on those pages, on the site's own domain. Anything outside the role list is
   ignored, so personal addresses are never collected, and no address is guessed.

Only security.txt contacts, disclosure-policy pages and security role addresses
are marked `intended_for_security`.

Contact drafts are plain text (they go into an email or a contact form) and move
through `draft → approved → sent → acknowledged` (or `delivery_failed`). The MVP
has no email provider, so BugRadar never sends anything: after approval you copy
the draft or open it in your own mail client and record that you sent it.
Approval is refused if a draft with security findings is addressed to a general
contact; the rule is enforced in TypeScript for a clear message and again in
`set_report_delivery_status()`.

## Reports

Reports are generated on demand from current database data, as PDF (pdf-lib),
CSV (formula-injection safe) or Markdown, and include responsible disclosure
guidance. Generating on demand means a downloaded report always reflects the
latest status.

## Usage limits

Limits live in the `plan_limits` table and are enforced inside SQL functions, so
they cannot be bypassed by calling the API directly. The free private-beta plan:
3 websites, 1 verified website, 10 scans and 20 verification scans per day, 25
pages per scan, 1 active scan at a time and at least 2 minutes between scans of
the same site; 3 connected repositories and 10 code checks per day.

## Passive checks and code checks

Full scans also run three passive checks, gated by `SCANNER_CHECK_*` (on by
default) and switched on for exactly the matching category in a fix
verification, so a verdict never comes from a check that didn't run:

- **Security headers and TLS** (`detectors/security.ts`): main-document headers
  from every tested page (`response.headersArray()`), cookie attributes (names
  only), the certificate from the preflight request, one request to the http://
  homepage (redirects followed only while plain HTTP and on the site), security.txt,
  and a DOM probe for http:// resources on HTTPS pages.
- **Performance** (`detectors/performance.ts`): an init script registers
  PerformanceObservers before navigation; the probe reads FCP, LCP, CLS (session
  windows) and TBT right after load and before axe or resizing; resource sizes come
  from `request.sizes()`. Per-page metrics are stored in `discovered_pages.metrics`.
- **SEO** (`detectors/seo.ts`): head tags per page, robots.txt, the sitemap (whose
  same-site URLs join the crawl after the homepage's links), and canonical targets
  checked with the safe link checker.

Code checks are a third scan kind, `repository`, handled by the same worker and
queue:

1. The web app stores the repository (`website_repositories`) with a random
   64-hex token. The user commits `bugradar-verification.txt` with that token; a
   server action reads it from `raw.githubusercontent.com` with the SSRF-safe
   fetcher and records the result with `record_repository_verification`
   (service role only).
2. `enqueue_repository_scan` checks ownership, verification, plan limits and
   spacing, then queues a job with `{repositoryId, owner, name}`.
3. The worker downloads the default-branch tarball through `safeFetch` (size and
   time limits, redirects only to GitHub hosts), streams it through gunzip and a
   tar reader in memory, and never writes or runs anything from it.
4. Lockfiles are parsed for exact versions and looked up in batches at OSV.dev;
   secret, code, configuration and workflow rules run over the text files.
5. `finalize_repository_scan` resolves this repository's findings that were not
   seen again, only for the parts that ran completely, and settles a
   "Verify fix" request.

## Deliberate deviations from the brief

| Brief                                                        | What was built                                                                                                                       | Why                                                                                                                                                                 |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` (legacy names still read as fallback)                                  | Supabase is retiring the legacy keys; new projects only have the new ones                                                                                           |
| React Hook Form                                              | Server actions + `useActionState`                                                                                                    | Validation must happen on the server anyway; this ships less client JavaScript and works without JavaScript                                                         |
| TanStack Table                                               | Server-rendered tables filtered by URL parameters                                                                                    | Lists are small and filtered server-side; no client table state needed                                                                                              |
| `lucide-react`                                               | Lucide icons via `react-icons/lu`                                                                                                    | Same icon set with a single pinned version; Next.js optimizes its imports                                                                                           |
| shadcn/ui CLI                                                | shadcn-style components written into `components/ui`                                                                                 | Same ownership model (code lives in the repo) without generator setup                                                                                               |
| `SCANNER_WORKER_SECRET`                                      | Not used                                                                                                                             | The worker talks only to Supabase with the secret key; there is no worker HTTP API to protect                                                                       |
| AI / email / GitHub App variables                            | Omitted from `.env.example`                                                                                                          | Those features are not implemented; the brief asks to include only variables that are used                                                                          |
| Lighthouse for performance                                   | Lab metrics collected in the scan's own Chromium visit (Performance APIs, network sizes), scored with Lighthouse's log-normal curves | Running Lighthouse means a second browser launch per page; reusing the visit keeps a scan light enough for an 8 GB machine. The score is labelled as BugRadar's own |
| Semgrep for repository analysis                              | Built-in pattern rules for JS/TS, Python, PHP, Go, Ruby, Dockerfile, compose and GitHub Actions                                      | Semgrep's community rules are licensed for internal use only, not inside a hosted service                                                                           |
| GitHub App for repositories                                  | Public repositories, ownership proven by committing a token file; GitHub App later                                                   | Works without any GitHub credentials; a GitHub App needs app registration and private-key handling first                                                            |
| Lockfile pinned in repo                                      | Exact versions in `package.json` where it matters; lockfile created by the first `npm install`                                       | The build environment had no registry access; commit the generated `package-lock.json`                                                                              |

## Local development on an 8 GB MacBook

- Use a hosted Supabase project instead of the local Docker stack.
- The worker runs one Chromium at a time with `SCANNER_MAX_CONCURRENCY=2` pages.
- Viewport checks resize the already-loaded page instead of reloading it four times.
- Stop the worker with `Ctrl+C`, or `npm run stop:worker` from another terminal: it
  finishes cleanly, closes Chromium and releases its job for retry.
- The fixture site (`npm run fixtures`) and the `*_DEV_ALLOW_LOOPBACK` settings let
  you try the full flow locally; in production the web app ignores its setting and
  the worker refuses to start with its own.
