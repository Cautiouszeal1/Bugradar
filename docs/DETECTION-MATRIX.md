# Detection matrix

Every check BugRadar knows about, how it is detected, its default severity and
confidence, and whether it is implemented. Detector IDs match the `detector`
column stored on each finding.

- **Confidence:** `confirmed` = measured directly; `likely` = heuristic that can be
  wrong; `informational` = advisory.
- **Severity** is a default. Context raises or lowers it (for example a failure on
  the start page is treated as more severe than the same failure on a deep page).
- Statuses: **MVP** = implemented now; **Phase 2/3** = planned, shown as "Coming
  later" in the product; **By design** = intentionally not done.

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

## F. Performance and SEO (`performance`, `seo`) — Phase 2

Lighthouse metrics (LCP, CLS, INP), large and render-blocking resources, missing
title/description, canonical issues, sitemap/robots availability, structured data
and Open Graph metadata. **Not implemented.**

## G. Security posture (`security`) — Phase 3, passive only

HTTPS availability, certificate validity, HSTS, CSP, X-Content-Type-Options,
Referrer-Policy, Permissions-Policy, cookie flags, mixed content, CORS
observations and security.txt validity. **Not implemented** (the MVP already
reports `insecure-form-action` and `private-network-request`, and parses
security.txt for contact discovery).

Never planned: brute force, credential stuffing, exploit payloads, SQL injection
or SSRF exploitation, destructive fuzzing, or any attempt at unauthorized access.
A missing header alone will never be reported as an exploitable vulnerability.

## H. Repository analysis (`repository`) — Phase 2

Semgrep, dependency inventory, known-vulnerable versions (OSV) and committed
secrets, only after a repository is explicitly connected through a least-privilege
GitHub App. **Not implemented.**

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
