# Detection matrix

Every check BugRadar knows about, how it is detected, its default severity and
confidence, and whether it is implemented. Detector IDs match the `detector`
column stored on each finding.

- **Confidence:** `confirmed` = measured directly; `likely` = heuristic that can be
  wrong; `informational` = advisory.
- **Severity** is a default. Context raises or lowers it (for example a failure on
  the start page is treated as more severe than the same failure on a deep page).
- Statuses: **MVP**/**implemented** = available now; **Phase 2/3** = planned,
  shown as "Coming later" in the product; **By design** = intentionally not done.

Viewports used for layout checks: 375×812, 390×844, 768×1024 and 1440×900
(configurable per scan).

## A. Availability and navigation (`availability`)

| Check                          | Detector               | How it is detected                                                                                                                             | Severity                             | Confidence    | Status |
| ------------------------------ | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------- | ------ |
| Page unreachable               | `page-unreachable`     | DNS, TCP or TLS failure on the start URL or a crawled page (retried once)                                                                      | critical on start page, else high    | confirmed     | MVP    |
| HTTP 4xx/5xx                   | `http-error`           | Status of the main document: any 5xx, or 4xx on the start page                                                                                 | critical on start page, high for 5xx | confirmed     | MVP    |
| Access restricted              | `access-restricted`    | 401/403/429 responses; often intentional access control, so never reported as a confirmed bug                                                  | info                                 | informational | MVP    |
| Broken internal link           | `broken-internal-link` | Same-site link target returns 404/410/5xx or is unreachable (from navigation or a HEAD→GET check)                                              | medium                               | confirmed     | MVP    |
| Broken external link           | `broken-external-link` | HEAD→GET check, reported only for 404/410/DNS failure; 401/403/429/999 ignored because sites block bots. Stored separately from internal links | low                                  | likely        | MVP    |
| Redirect loop                  | `redirect-loop`        | Redirects followed manually; a repeated URL or more than 10 hops                                                                               | high on start page, else medium      | confirmed     | MVP    |
| Excessive redirect chain       | `redirect-chain`       | More than 3 hops before the final page                                                                                                         | low                                  | confirmed     | MVP    |
| Navigation destination failure | `broken-internal-link` | Every link a user could click is checked, so a failing destination is reported against the pages that link to it                               | medium                               | confirmed     | MVP    |
| Missing page resource          | `failed-resource`      | See B                                                                                                                                          |                                      |               | MVP    |
| Image load failure             | `image-load-failure`   | Image request fails or returns ≥ 400; one finding per image URL, listing affected pages                                                        | low                                  | confirmed     | MVP    |
| Download link failure          | `broken-download-link` | Link to a file (`.pdf`, `.zip`, `.docx` … or `download` attribute) fails a HEAD→GET check                                                      | medium                               | confirmed     | MVP    |

## B. Browser and JavaScript (`javascript`, `network`)

| Check                            | Detector                  | How it is detected                                                                                                                                      | Severity                            | Confidence | Status |
| -------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | ---------- | ------ |
| Uncaught page exception          | `uncaught-exception`      | Playwright `pageerror`; message + redacted stack kept                                                                                                   | medium                              | confirmed  | MVP    |
| Console error                    | `console-error`           | Playwright `console` events of type `error`, minus "Failed to load resource" noise covered by network checks                                            | low                                 | confirmed  | MVP    |
| Failed script/style/font request | `failed-resource`         | `requestfailed` or response ≥ 400 for scripts, stylesheets and fonts; one finding per resource URL                                                      | medium (script/style), low (font)   | confirmed  | MVP    |
| Failed fetch/XHR                 | `failed-api-request`      | fetch/XHR failure or response ≥ 400; aborted requests ignored                                                                                           | medium for 5xx/failure, low for 4xx | confirmed  | MVP    |
| Request to a private address     | `private-network-request` | The page tried to load something from localhost or a private IP (often a leftover development URL). The egress proxy blocks it; the attempt is reported | medium                              | confirmed  | MVP    |
| Browser page crash               | `page-crash`              | Playwright `crash` event                                                                                                                                | high                                | confirmed  | MVP    |
| Navigation timeout               | `navigation-timeout`      | Page did not reach `load` within `SCANNER_TIMEOUT_MS`                                                                                                   | medium                              | likely     | MVP    |
| Hydration / rendering error      | `hydration-error`         | Console or page errors matching known React/Next.js/Vue/Svelte hydration messages                                                                       | medium                              | likely     | MVP    |

## C. Forms and interactions (`forms_interactions`)

| Check                                             | Detector                                   | How it is detected                                                                                                 | Severity        | Confidence | Status                   |
| ------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | --------------- | ---------- | ------------------------ |
| Form control has no accessible label              | `axe:label`, `axe:select-name`             | axe-core rules                                                                                                     | from axe impact | confirmed  | MVP (needs `axe-core`)   |
| Button has no accessible name                     | `axe:button-name`, `axe:input-button-name` | axe-core rules                                                                                                     | from axe impact | confirmed  | MVP (needs `axe-core`)   |
| Required field validation appears absent          | `required-not-enforced`                    | Label marked `*` or "required" but the control has neither `required` nor `aria-required`                          | low             | likely     | MVP                      |
| Safe interaction appears to do nothing            | `menu-toggle-unresponsive`                 | See D (mobile menu toggle)                                                                                         | medium          | likely     | MVP                      |
| Navigation control fails                          | `broken-anchor`                            | In-page link (`#id`) whose target does not exist; plus broken link checks                                          | low             | confirmed  | MVP                      |
| Loading state never completes                     | `loading-stuck`                            | `aria-busy="true"`, an indeterminate `role="progressbar"` or visible "Loading…" text still present ~4 s after load | medium          | likely     | MVP                      |
| Form posts over insecure HTTP                     | `insecure-form-action`                     | Form `action` resolves to `http://` on an HTTPS page                                                               | medium          | confirmed  | MVP                      |
| Form submission, login, checkout, payment testing | —                                          | Requires explicit authorization and a test environment                                                             | —               | —          | By design: not performed |

## D. Responsive layout (`responsive`)

| Check                            | Detector                   | How it is detected                                                                                                             | Severity | Confidence    | Status  |
| -------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------- | ------------- | ------- |
| Horizontal document overflow     | `horizontal-overflow`      | `scrollWidth` exceeds the viewport; widest offending elements recorded; one finding per page listing affected viewports        | medium   | confirmed     | MVP     |
| Element outside viewport         | `horizontal-overflow`      | Reported as overflow offenders. A standalone check is not implemented because off-canvas menus produce false positives         | —        | —             | Partial |
| Text clipping/overflow           | `text-clipping`            | `overflow: hidden` with scroll size larger than the box, excluding ellipsis, line-clamp and visually hidden text               | low      | likely        | MVP     |
| Overlapping interactive elements | `overlapping-controls`     | Bounding boxes overlap ≥ 25% and the covered control is not the topmost element at its centre                                  | medium   | likely        | MVP     |
| Images wider than container      | `image-overflow`           | Rendered image wider than its parent's content box, outside scroll containers                                                  | low      | likely        | MVP     |
| Mobile navigation failure        | `menu-toggle-unresponsive` | At 375 px, a menu button with `aria-expanded` + `aria-controls` is toggled; reported if nothing opens. Toggled back afterwards | medium   | likely        | MVP     |
| Very small touch target          | `small-touch-target`       | Controls under 24×24 CSS px at mobile widths (inline text links excluded, per WCAG 2.5.8)                                      | info     | informational | MVP     |

## E. Accessibility (`accessibility`)

axe-core runs on every tested page with the WCAG 2.0/2.1/2.2 A and AA rule tags,
plus the best-practice rules `heading-order`, `page-has-heading-one`,
`landmark-one-main` and `tabindex`. One finding per rule per page; up to five
affected elements are kept as evidence.

| Check                          | Example axe rules                                                              | Severity    | Confidence | Status |
| ------------------------------ | ------------------------------------------------------------------------------ | ----------- | ---------- | ------ |
| Missing image alternative text | `image-alt`, `input-image-alt`, `svg-img-alt`                                  | from impact | confirmed  | MVP    |
| Missing form label             | `label`, `select-name` (shown under C)                                         | from impact | confirmed  | MVP    |
| Invalid ARIA                   | `aria-valid-attr`, `aria-valid-attr-value`, `aria-roles`, `aria-required-attr` | from impact | confirmed  | MVP    |
| Missing accessible name        | `button-name`, `link-name`, `aria-command-name`                                | from impact | confirmed  | MVP    |
| Contrast failures              | `color-contrast`                                                               | from impact | confirmed  | MVP    |
| Heading hierarchy concerns     | `heading-order`, `page-has-heading-one`, `empty-heading`                       | from impact | confirmed  | MVP    |
| Document language missing      | `html-has-lang`, `html-lang-valid`                                             | from impact | confirmed  | MVP    |
| Keyboard focus concerns        | `tabindex`, `scrollable-region-focusable`, `frame-focusable-content`           | from impact | confirmed  | MVP    |

Impact mapping: critical → high, serious → medium, moderate → low, minor → info.
Every accessibility finding states that automated checks cover only part of WCAG
and that a manual review is still needed. axe "incomplete" results (needs review)
are not turned into findings.

## F. Performance (`performance`) — implemented

Lab measurements in BugRadar's Chromium at 1440×900, read right after load
(before axe and viewport changes), no network or CPU throttling. Thresholds are
Google's Core Web Vitals. The per-page 0–100 score uses Lighthouse's log-normal
curve shape (FCP 10%, LCP 25%, TBT 30%, CLS 25%, renormalised over measured
metrics); it is BugRadar's own lab score, not a Lighthouse score.

| Detector                             | What triggers it                                                       | Severity     | Confidence |
| ------------------------------------ | ---------------------------------------------------------------------- | ------------ | ---------- |
| `perf-lcp`                           | Largest Contentful Paint > 2.5 s (> 4 s)                               | low (medium) | likely     |
| `perf-cls`                           | Cumulative Layout Shift (largest session window) > 0.1 (> 0.25)        | low (medium) | likely     |
| `perf-tbt`                           | Total Blocking Time after first paint > 200 ms (> 600 ms)              | low (medium) | likely     |
| `perf-ttfb`                          | Time to first byte > 800 ms (> 1.8 s)                                  | low (medium) | likely     |
| `perf-page-weight`                   | Transferred bytes > 2.5 MB (> 5 MB)                                    | low (medium) | likely     |
| `perf-oversized-images`              | Image ≥ 2× its displayed size (× DPR) in both directions and > 400k px | low          | likely     |
| `perf-render-blocking`               | ≥ 3 scripts in `<head>` without async/defer/module                     | info         | likely     |
| `perf-dom-size`                      | > 1,500 elements                                                       | info         | likely     |
| `perf-uncompressed-text` (site-wide) | HTML/JS/CSS/JSON > 20 KB with no content-encoding                      | low          | confirmed  |
| `perf-no-cache` (site-wide)          | ≥ 3 static files with no-store or max-age < 10 min                     | info         | confirmed  |

## G. SEO and sharing (`seo`) — implemented

| Detector                                                       | What triggers it                                                 | Severity      | Confidence |
| -------------------------------------------------------------- | ---------------------------------------------------------------- | ------------- | ---------- |
| `seo-title-missing`                                            | No `<title>` or an empty one                                     | medium        | confirmed  |
| `seo-title-length`                                             | Title < 10 or > 65 characters                                    | info          | confirmed  |
| `seo-description-missing`                                      | No meta description                                              | low           | confirmed  |
| `seo-description-length`                                       | Description < 50 or > 165 characters                             | info          | confirmed  |
| `seo-viewport-missing`                                         | No `<meta name="viewport">`                                      | medium        | confirmed  |
| `seo-canonical-multiple`                                       | More than one canonical link                                     | low           | confirmed  |
| `seo-canonical-offsite`                                        | Canonical points to another domain                               | info          | likely     |
| `seo-canonical-broken`                                         | Same-site canonical answers 404/410/5xx (safe GET/HEAD)          | low           | confirmed  |
| `seo-noindex`                                                  | `noindex` in meta robots or X-Robots-Tag (homepage: medium)      | info / medium | likely     |
| `seo-h1-multiple`                                              | More than one `<h1>`                                             | info          | confirmed  |
| `seo-structured-data-invalid`                                  | JSON-LD block that isn't valid JSON                              | low           | confirmed  |
| `seo-duplicate-title`, `seo-duplicate-description` (site-wide) | Same text on several pages (keyed by the text)                   | low, info     | confirmed  |
| `seo-open-graph-missing`                                       | Homepage lacks og:title or og:image                              | info          | confirmed  |
| `seo-robots-missing`                                           | /robots.txt answers 4xx                                          | info          | confirmed  |
| `seo-sitemap-missing`, `seo-sitemap-invalid`                   | No sitemap; declared sitemap isn't a `<urlset>`/`<sitemapindex>` | info, low     | confirmed  |

Missing alt text, document language and heading checks come from axe-core
(section E). Same-site sitemap URLs (up to 200; two child sitemaps of an index)
are queued after the homepage's own links.

## H. Security headers and TLS (`security`) — implemented, passive only

Everything comes from responses a normal visit receives, plus one request each
for the http:// homepage (redirects followed only while they stay on plain HTTP
and on the site) and `/.well-known/security.txt`. Header findings are site-wide
(one finding listing the affected pages) and say they are hardening gaps.
HTTPS-only checks are skipped for local development addresses.

| Detector                                                    | What triggers it                                                                                                          | Severity        | Confidence |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------- | ---------- |
| `https-missing`                                             | Site served over plain HTTP                                                                                               | medium          | confirmed  |
| `http-not-redirected`                                       | http:// homepage doesn't redirect to https:// (low when HSTS is set)                                                      | low / medium    | confirmed  |
| `tls-certificate-expiring`                                  | Certificate expires in < 21 days (< 7: high)                                                                              | medium / high   | confirmed  |
| `security-header-hsts`, `security-header-hsts-short`        | No HSTS on HTTPS pages; max-age < 180 days                                                                                | low, info       | confirmed  |
| `security-header-csp`, `-csp-report-only`, `-csp-weak`      | No CSP; report-only; script sources allowing unsafe-inline (without nonce/hash/strict-dynamic), unsafe-eval or any source | low, info, low  | confirmed  |
| `security-header-clickjacking`                              | Neither CSP frame-ancestors nor X-Frame-Options DENY/SAMEORIGIN                                                           | low             | confirmed  |
| `security-header-nosniff`                                   | No `X-Content-Type-Options: nosniff`                                                                                      | low             | confirmed  |
| `security-header-referrer`, `-referrer-unsafe`              | No Referrer-Policy; unsafe-url / no-referrer-when-downgrade                                                               | info, low       | confirmed  |
| `security-header-permissions`                               | No Permissions-Policy                                                                                                     | info            | confirmed  |
| `security-header-disclosure`                                | X-Powered-By or a versioned Server header                                                                                 | info            | confirmed  |
| `insecure-cookie-secure`                                    | Cookie without Secure on an HTTPS site (session-like: medium)                                                             | low / medium    | confirmed  |
| `insecure-cookie-httponly`                                  | Session-like cookie (sess, sid, auth, token…; not csrf/xsrf) without HttpOnly                                             | low             | confirmed  |
| `insecure-cookie-samesite-none`, `insecure-cookie-samesite` | SameSite=None without Secure; no SameSite attribute                                                                       | low, info       | confirmed  |
| `mixed-content`                                             | http:// scripts/styles/frames (medium) or images/media (low) on an HTTPS page                                             | medium / low    | confirmed  |
| `security-txt-missing`, `-expired`, `-invalid`              | No security.txt; Expires in the past; no Contact or other RFC 9116 problems                                               | info, low, info | confirmed  |
| `cors-wildcard-credentials`                                 | `Access-Control-Allow-Origin: *` with credentials                                                                         | info            | confirmed  |

Only cookie names and flags are recorded, never values. Chromium's "Mixed
Content" console messages are left to `mixed-content` instead of creating
console-error findings.

Never planned: brute force, credential stuffing, exploit payloads, SQL injection
or SSRF exploitation, destructive fuzzing, or any attempt at unauthorized access.
A missing header alone is never reported as an exploitable vulnerability.

## I. Code and dependencies (`repository`) — implemented for public GitHub repositories

A repository is connected to a website and checked only after the user commits
`bugradar-verification.txt` (with a per-repository token) to its default branch.
The default branch is downloaded as a tarball (≤ 50 MB by default) and read in
memory; nothing is written to disk or executed. `node_modules`, `vendor`, build
output and binary files are skipped; code files over 1 MB and lockfiles over
25 MB are skipped. Private repositories (GitHub App) are Phase 2.

| Detector                     | What triggers it                                                                                                                                                                                                                                                        | Severity                                                                                                                  | Confidence |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `repo-vulnerable-dependency` | A locked version listed as affected in OSV.dev (one finding per package version)                                                                                                                                                                                        | the advisory's own rating (GHSA), else CVSS v3 base score, else medium; one level lower for development-only dependencies | confirmed  |
| `repo-secret`                | Credential formats: private keys, AWS, GitHub, GitLab, Slack, Stripe live, OpenAI, Anthropic, npm, SendGrid, Google API keys, Supabase service-role JWTs, database URLs with passwords                                                                                  | critical–medium by type                                                                                                   | likely     |
| `repo-code:<rule>`           | Built-in patterns: public env vars holding secrets, eval, new Function, unsanitised HTML insertion, shell or SQL built from strings, TLS verification off, JWT alg none, CORS any-origin with credentials, Math.random for tokens; Python, PHP, Go and Ruby equivalents | high–low                                                                                                                  | likely     |
| `repo-config:<rule>`         | Committed `.env` with values, container runs as root, secrets in ENV/ARG, curl piped to a shell, unpinned base image, privileged containers, Docker socket mounts                                                                                                       | medium–info                                                                                                               | likely     |
| `repo-workflow:<rule>`       | Script injection from event fields in `run:`, pull_request_target checking out PR code, `permissions: write-all`, third-party actions not pinned to a SHA                                                                                                               | high–info                                                                                                                 | likely     |

Lockfiles: package-lock.json / npm-shrinkwrap.json (v1–v3), yarn.lock (classic
and Berry), pnpm-lock.yaml (v5–v9), requirements\*.txt (exact pins), Pipfile.lock,
poetry.lock, uv.lock, pdm.lock, Gemfile.lock, Cargo.lock, go.mod, composer.lock
and NuGet packages.lock.json. Maven/Gradle are not supported (no committed
lockfile with exact versions).

Secrets are stored as type, file, line and a four-character preview; the value
only feeds a one-way fingerprint and is never tried against its service. Findings
a later check no longer sees are resolved automatically, but dependency findings
only when OSV.dev answered and file findings only when the whole archive was
read. Semgrep's community rules are not used because their licence doesn't allow
use in a hosted service; the rules above are BugRadar's own.

## False-positive controls

- 401/403/429 are informational, not broken.
- External links are only "likely" broken and ignore bot-blocking status codes.
- Aborted requests (`net::ERR_ABORTED`) are ignored: they are usually analytics
  beacons cancelled by navigation.
- Repeated identical errors are grouped by a normalized message (numbers, hex IDs
  and URLs stripped) instead of creating one finding each.
- Per-page caps: 10 console errors, 15 accessibility rules, 5 examples per layout
  issue.
- Healthy fixture pages are part of the integration tests and must produce zero
  findings.
