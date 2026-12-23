# BugRadar

BugRadar tests websites you own or are authorized to test. You register a domain,
prove you control it, and BugRadar loads its pages in a real Chromium browser. It
records broken links, HTTP errors, JavaScript exceptions, failed requests, layout
problems at four screen sizes, form issues and accessibility violations, each
with the evidence behind it. You can triage findings, export PDF, CSV or Markdown
reports, find the contacts a site publishes for bug reports, draft a report you
send yourself, and rescan one finding to confirm a fix.

Status: private-beta MVP. What has and hasn't been verified is listed in
[docs/BUILD-PROGRESS.md](docs/BUILD-PROGRESS.md).

BugRadar is not a penetration test, and automated checks can't find every bug.

## Run a scanner

Scans need a scanner running somewhere. On any Mac or Linux computer with Docker:

```sh
curl -fsSL https://raw.githubusercontent.com/Cautiouszeal1/bugradar/main/scripts/scanner.sh | bash
```

On Windows (PowerShell): `irm https://raw.githubusercontent.com/Cautiouszeal1/bugradar/main/scripts/scanner.ps1 | iex`.
See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#3-scan-worker) for servers and the egress firewall.

## How it is built

- `apps/web`: Next.js 16 (App Router) for the public site, sign-in and dashboard.
- `packages/scanner`: a Node worker that claims scan jobs from the database and
  drives Playwright Chromium. Every browser connection goes through an egress proxy
  that only allows public addresses on allowed ports.
- `packages/shared`: types, validation, URL and IP safety checks, the SSRF-safe
  fetcher, parsers and report generators used by both.
- `supabase/`: Postgres migrations with Row Level Security, the job queue, storage
  for evidence, and SQL tests.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the pieces fit together.

## Requirements

- macOS 12 Monterey or later (an 8 GB MacBook Air is enough), Linux or Windows.
- Node.js 22 LTS, version 22.18 or later, and npm 10.
- A free [Supabase](https://supabase.com) project. Docker is not needed.
- No AI key, paid API or credit card.

## Set up on your Mac

### 1. Install Node.js 22

With [nvm](https://github.com/nvm-sh/nvm):

```sh
nvm install 22
nvm use          # the repo's .nvmrc selects Node 22
node --version   # v22.18.0 or later
```

Node 24 needs macOS 13.5 or later, so stay on Node 22 on Monterey.

### 2. Install dependencies and Chromium

```sh
npm install
npx playwright install chromium
```

`npm install` creates `package-lock.json`; commit it. Playwright is pinned to
1.61, whose Chromium 149 still supports macOS 12. To use an installed Chrome
instead, set `SCANNER_CHROMIUM_EXECUTABLE_PATH` in `packages/scanner/.env`.

### 3. Create the Supabase project and database

1. Create a project at [supabase.com](https://supabase.com/dashboard).
2. Apply the migrations in `supabase/migrations`, in file-name order. Either:
   - paste each file into the dashboard's **SQL Editor** and run it, oldest
     first; or
   - use the Supabase CLI:

     ```sh
     npx supabase login
     npx supabase init      # once; answer "N" to the editor questions
     npx supabase link --project-ref <your-project-ref>
     npx supabase db push
     ```

3. In **Authentication > URL Configuration**, set the Site URL to
   `http://localhost:3000` and add these redirect URLs:
   `http://localhost:3000/auth/callback` and `http://localhost:3000/auth/confirm`.

Supabase's built-in email service only sends to your project's team members and
allows a few messages an hour. Signing up with your own address works. For other
people, configure custom SMTP under **Authentication > Emails**.

### 4. Add your keys

In the dashboard, open **Project Settings > API Keys** and copy the project URL,
the publishable key (`sb_publishable_…`) and a secret key (`sb_secret_…`).

```sh
cp apps/web/.env.example apps/web/.env.local
cp packages/scanner/.env.example packages/scanner/.env
```

Fill in `apps/web/.env.local`:

```sh
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
SUPABASE_SECRET_KEY=sb_secret_...
```

Fill in `packages/scanner/.env`:

```sh
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SECRET_KEY=sb_secret_...
```

The secret key bypasses Row Level Security. It stays in these two server-side
files, is never sent to the browser, and must never be committed.

### 5. Run it

Use two terminals:

```sh
npm run dev:web      # http://localhost:3000
npm run dev:worker   # the scan worker
```

Open http://localhost:3000, create an account, and add a website you own.

## Try it on the local test site

The repository includes a fixture website with deliberate bugs, so you can try
the whole flow without touching a real site.

1. Allow local addresses, for development only:
   - `apps/web/.env.local`: `VERIFICATION_DEV_ALLOW_LOOPBACK=true`
   - `packages/scanner/.env`: `SCANNER_DEV_ALLOW_LOOPBACK=true` and
     `SCANNER_ALLOWED_PORTS=80,443,4010`

   With `NODE_ENV=production`, the web app ignores its setting and the worker
   refuses to start with its own.

2. Start the fixture site in a third terminal, then restart the web app and the
   worker so they pick up the new settings:

   ```sh
   npm run fixtures     # http://127.0.0.1:4010
   ```

3. In the dashboard, add `http://127.0.0.1:4010`, choose **HTML file** and get a
   token. Paste the token into `tests/fixtures/.verification-token` (the fixture
   serves it as its verification file), then press **Check now**.
4. Press **Start scan**. Progress updates every few seconds, and findings appear
   when the scan finishes.
5. Open a finding to see its evidence, change its status, export a report, or
   press **Verify fix** to rescan only that page.

To try the scanner without Supabase at all:

```sh
npm run fixtures
npm run scan:local -- http://127.0.0.1:4010 --allow-loopback --ports 4010
```

Results go to `packages/scanner/scan-output/`. For any address other than
localhost, `scan:local` requires `--authorized`, confirming you own the site or
have written permission to test it.

## Everyday commands

| Command                    | What it does                                                    |
| -------------------------- | --------------------------------------------------------------- |
| `npm run dev:web`          | Web app with hot reload on http://localhost:3000                |
| `npm run dev:worker`       | Scan worker; polls the queue every 5 seconds                    |
| `npm run stop:worker`      | Stops a worker running in another terminal (see below)          |
| `npm run fixtures`         | Local test website on http://127.0.0.1:4010                     |
| `npm run scan:local -- …`  | One scan from the command line, without Supabase                |
| `npm run check`            | Typecheck, lint and unit tests                                  |
| `npm run test:integration` | Scanner, worker and contact discovery tests in real Chromium    |
| `npm run test:db`          | SQL tests for RLS, the queue and findings (local Postgres only) |
| `npm run test:e2e`         | Browser tests against a running app (see docs/TESTING.md)       |
| `npm run build`            | Production builds of the worker and the web app                 |
| `npm run format`           | Format everything with Prettier                                 |

## Stopping the worker

- In its terminal, press `Ctrl+C`. The worker stops polling, closes Chromium and
  releases a running job so it is retried later. Press `Ctrl+C` twice to exit
  immediately.
- From another terminal, run `npm run stop:worker`. It sends the same clean stop
  signal to the worker recorded in `packages/scanner/.worker.pid`.
- In Docker, run `docker compose -f packages/scanner/docker-compose.yml stop`.

Scans also stop on their own after `SCANNER_SCAN_TIMEOUT_MS` (15 minutes by
default), and you can cancel any scan from its page in the dashboard.

## Keeping it light on an 8 GB Mac

- Only one Chromium runs at a time, testing up to `SCANNER_MAX_CONCURRENCY=2`
  pages in parallel. Set it to `1` if the Mac struggles.
- Keep `SCANNER_MAX_PAGES` small (25 by default); 10 is plenty for trying it out.
- Use the hosted Supabase project rather than the local Docker stack.
- Stop the worker when you aren't scanning; it holds no browser while idle.

## Tests

`npm run check` and `npm run test:integration` need nothing beyond the setup
above. `npm run test:db` needs a local PostgreSQL 16 and refuses to run against a
remote database. [docs/TESTING.md](docs/TESTING.md) describes every test layer
and how to run it.

## Project layout

```text
apps/web/             Next.js app: app/ routes, components/, features/ (server actions), lib/
packages/shared/      Shared types, schemas, network safety, parsers, report generators
packages/scanner/     Worker: queue client, scan engine, detectors, egress proxy, Dockerfile
supabase/migrations/  Schema, RLS and grants, SQL functions, storage bucket
supabase/tests/       SQL tests run by npm run test:db
tests/                Fixture site, integration tests and end-to-end tests
docs/                 Architecture, detection matrix, deployment, testing, build progress
```

## Safety rules the code enforces

- Deep scans need proof of domain control (DNS TXT record, HTML file or meta tag).
- Only `http` and `https`, only ports 80 and 443 by default. Private, loopback,
  link-local, multicast, reserved and cloud-metadata addresses are refused, after
  DNS resolution, on every connection and every redirect.
- Scans are read-only: no form submissions, no logins, no state-changing links
  such as logout or delete, no downloads, and robots.txt is respected.
- Cookies, tokens, secrets and email addresses are redacted from evidence, and
  evidence is visible only to its owner.
- Per-user and per-site limits, scan cancellation and an abuse report form.
- BugRadar never sends email. Report drafts are approved and sent by you.

## Limitations

- The worker needs its own long-running process or container; it can't run on
  Vercel's serverless functions.
- Network egress must also be restricted at the infrastructure level in
  production. The application checks are one layer, not the whole defense; see
  [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
- Single-page apps that never change the URL are tested as one page.
- Automated accessibility checks cover only part of WCAG; manual review is still
  needed for conformance.
- Performance numbers are BugRadar's own lab measurements (desktop size, no
  throttling), not Lighthouse or field data; phones on mobile data are usually
  slower.
- Code checks read public GitHub repositories only, and Maven/Gradle projects
  aren't supported. Code-pattern findings are pattern matches to review, not
  proven vulnerabilities.
- Coming later, and marked as such in the app: private repositories through a
  GitHub App, scheduled monitoring, email notifications and delivery, team
  workspaces, Slack/Jira/Linear integrations, AI explanations and paid plans.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): components, trust boundaries, scan lifecycle, deviations from the brief
- [docs/DETECTION-MATRIX.md](docs/DETECTION-MATRIX.md): every check, how it decides, and its severity and confidence
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): Supabase, Vercel and the worker container in production
- [docs/TESTING.md](docs/TESTING.md): test layers and how to run them
- [docs/BUILD-PROGRESS.md](docs/BUILD-PROGRESS.md): what is done and verified
