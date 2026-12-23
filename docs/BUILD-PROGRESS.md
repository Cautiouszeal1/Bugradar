# Build progress

Status: ✅ done and verified by running it · 🟡 built and checked, but not yet run
end to end against a real Supabase project · ⬜ not started

The build environment had no access to the npm registry, so Next.js, the Supabase
client libraries, axe-core and Vitest could not be installed there. Everything that
could run without them was run; the rest is marked 🟡 and listed under "Not yet
verified" below.

| Phase                               | Status | Evidence                                                                                                                                      |
| ----------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Architecture                     | ✅     | [ARCHITECTURE.md](./ARCHITECTURE.md)                                                                                                          |
| 2. Detection matrix                 | ✅     | [DETECTION-MATRIX.md](./DETECTION-MATRIX.md)                                                                                                  |
| 3. Monorepo structure               | ✅     | npm workspaces: `apps/web`, `packages/shared`, `packages/scanner`                                                                             |
| 4. Migrations, RLS, SQL functions   | ✅     | `npm run test:db` passes on PostgreSQL 16: 4 suites plus a concurrent-claim test                                                              |
| 5. Design system and public site    | 🟡     | All public pages rendered to HTML with React 19 and the compiled Tailwind CSS, then reviewed in screenshots at 1440 px and 390 px             |
| 6. Auth and dashboard shell         | 🟡     | Typechecked and rendered; sign-up, sign-in and password reset not yet run against Supabase Auth                                               |
| 7. Websites and domain verification | 🟡     | Token parsing unit-tested and verification SQL tested; the HTTP checks use the tested SSRF-safe fetcher; not yet run end to end               |
| 8. Scan queue and isolated worker   | ✅     | Worker lifecycle tests pass (success, cancel, shutdown and retry, invalid job, verification); the bundle builds; `npm run stop:worker` tested |
| 9. Detection categories A–E         | ✅     | Scanner integration tests pass in Chromium; the two axe-core tests are skipped until axe-core is installed                                    |
| 10. Findings, evidence, history UI  | 🟡     | All 16 dashboard pages (19 states) rendered through the real data layer against sample rows without errors, and reviewed in screenshots       |
| 11. Reports                         | 🟡     | PDF, CSV, Markdown and contact-draft generators unit-tested; download route and pages typechecked and rendered                                |
| 12. Contact discovery               | ✅     | Integration tests against a local site (security.txt, robots.txt, soft 404s, private-address refusal); UI rendered                            |
| 13. Tests                           | 🟡     | Unit, integration and database tests pass; the end-to-end spec is written and typechecked but has not been run                                |
| 14. Setup, deployment, limitations  | ✅     | [README.md](../README.md), [DEPLOYMENT.md](./DEPLOYMENT.md), [TESTING.md](./TESTING.md)                                                       |

## Results of the last full run

| Check                                         | Result                                                                 |
| --------------------------------------------- | ---------------------------------------------------------------------- |
| Unit tests (`packages/shared/test`)           | 101 passed                                                             |
| Integration tests (scanner, worker, contacts) | 28 passed, 2 skipped (axe-core not installed)                          |
| Database tests (`npm run test:db`)            | 4 suites and the concurrent-claim test passed                          |
| TypeScript: shared, scanner, tests            | No errors, including unused locals and parameters                      |
| TypeScript: web app                           | No errors against local stand-in types for React, Next.js and Supabase |
| Prettier                                      | All files formatted                                                    |
| Pages rendered with sample data               | 29 of 29 routes rendered without errors                                |

## Not yet verified

- `npm install`, `next build` and `next dev`. The web app was typechecked against
  hand-written stand-in types for React, Next.js, Supabase and Recharts, which are
  looser than the real ones, so `npm run typecheck` may still report issues.
- ESLint with `typescript-eslint` and `eslint-config-next`. A TypeScript
  unused-code check and a check for unescaped JSX characters ran instead.
- The two axe-core integration tests.
- Supabase-specific behaviour: Auth emails and redirects, PostgREST embedded
  selects such as `websites(name)`, Storage uploads and signed URLs.
- The end-to-end spec in `tests/e2e`.
- The worker's Docker image build.

## Bugs found by tests and reviews, and fixed

- `isStateChangingUrl` skipped content slugs such as `/how-to-remove-stains`; it now
  matches whole path segments.
- `finding_evidence.storage_path` CHECK used `{1,512}`; PostgreSQL caps regex
  repetition at 255, so every evidence insert would have failed.
- Evidence retention ordered by `now()`, which is constant inside a transaction; it
  now uses `clock_timestamp()`.
- The link checker would have requested `/logout`-style links; state-changing URLs
  are now skipped, and a test asserts the fixture's logout route is never hit.
- A request blocked by the egress proxy was reported as a failed API request and a
  console error; blocked destinations are now attributed correctly.
- Screenshots showed the finding and contact columns squeezed to about 90 px beside
  the badges; the tables now give the text column the free space, and on phones the
  status moves into the finding cell.
- Contact drafts were escaped Markdown, so recipients would have seen `\(` and table
  pipes; drafts are now plain text, and the Markdown export escapes only what can
  form links, HTML or formatting.
- Without `NEXT_PUBLIC_APP_URL`, the crawler's User-Agent linked to an address the
  operator doesn't control; production now requires it.
- `npm run scan:local` would scan any address; anything but localhost now needs
  `--authorized`.
- Website additions and deletions and manual status changes were missing from the
  audit log; they are recorded now, and a test confirms account deletion still
  cascades cleanly.
- Notification preferences had no size limit; they are capped at 1,000 bytes.
