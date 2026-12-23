# Testing BugRadar

Five layers, from fastest to slowest. None of them touch a third-party website:
the scanner and discovery tests run against servers they start on `127.0.0.1`.

| Layer       | Command                    | Needs                                    | Covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------- | -------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit        | `npm test`                 | Nothing                                  | IP and hostname policy (IPv4, IPv6, mapped and NAT64 forms), URL normalization, the SSRF-safe fetcher (redirects to private addresses, rebinding, port rules, POST), redaction, robots.txt, security.txt, contact-link extraction, report generators, outbound-message policy, repository input and ownership file; scanner: security-header, CSP and cookie analysis, the lab score curves, sitemap parsing, the tar reader, every lockfile parser, CVSS v3.1 scores, OSV severity mapping, secret, code, Dockerfile, compose and GitHub Actions rules |
| Types       | `npm run typecheck`        | `npm install`                            | All workspaces and the tests (`next typegen` runs first for the web app)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Integration | `npm run test:integration` | Playwright Chromium                      | The real scan engine in Chromium against `tests/fixtures/site`: every detector, the egress proxy blocking a private "secret" server, robots.txt, state-changing links never requested, cancellation, worker job lifecycle, contact discovery; passive security, performance (slow LCP, layout shift, long task, heavy page) and SEO fixtures, sitemap queueing, fix verification of passive findings; code checks against a local stand-in for GitHub's archive download and the OSV.dev API                                                            |
| Database    | `npm run test:db`          | Local PostgreSQL 16                      | Migrations, RLS isolation between users, column grants, plan limits, the job queue (claims, leases, retries, cancellation, concurrent `SKIP LOCKED` claims), finding deduplication, evidence retention, fix verification, audit trail, account deletion, repositories (ownership, limits, code checks, resolving findings that disappear, verification through a code check), per-page metrics                                                                                                                                                          |
| End to end  | `npm run test:e2e`         | Running web app, worker and fixture site | Public pages, sign-in redirect, API auth, and the MVP flow: add a site, verify it, scan, triage a finding, export a PDF, delete the site                                                                                                                                                                                                                                                                                                                                                                                                                |

## Unit and type checks

```sh
npm run check        # typecheck + lint + unit tests
```

## Integration tests

```sh
npx playwright install chromium   # once
npm run test:integration
```

The two accessibility tests are skipped when `axe-core` isn't installed; after
`npm install` it is, and they run.

## Database tests

The SQL suites in `supabase/tests` run with `psql` against a local database. The
runner applies a small shim that stands in for Supabase's `auth` schema and roles,
then the migrations, then each suite inside a transaction that is rolled back.

```sh
createdb bugradar_test
BUGRADAR_TEST_DATABASE_URL=postgresql://localhost/bugradar_test npm run test:db
```

The runner refuses non-local hosts unless you pass `--allow-remote`. Never point
it at a real project.

## End-to-end tests

Without credentials only the signed-out checks run:

```sh
npm run dev:web            # in another terminal
npm run test:e2e
```

For the full flow, use a staging Supabase project and a confirmed test account:

1. `apps/web/.env.local`: `VERIFICATION_DEV_ALLOW_LOOPBACK=true`
2. `packages/scanner/.env`: `SCANNER_DEV_ALLOW_LOOPBACK=true`,
   `SCANNER_ALLOWED_PORTS=80,443,4010`
3. Start `npm run dev:web`, `npm run dev:worker` and `npm run fixtures`.
4. Run:

   ```sh
   E2E_EMAIL=you+e2e@example.com E2E_PASSWORD='…' npm run test:e2e
   ```

The test writes the verification token to `tests/fixtures/.verification-token`,
removes it afterwards, and deletes the website it created. `E2E_BASE_URL` and
`E2E_FIXTURE_ORIGIN` override the defaults (`http://localhost:3000`,
`http://127.0.0.1:4010`).

## What was run while building

See [BUILD-PROGRESS.md](./BUILD-PROGRESS.md) for the latest results and for what
could not be run in the build environment.
