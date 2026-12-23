# Deploying BugRadar

A production deployment has three parts:

| Part        | What it runs                                        | Where                                           |
| ----------- | --------------------------------------------------- | ----------------------------------------------- |
| Supabase    | Postgres (with the job queue), Auth, evidence files | A dedicated Supabase project                    |
| Web app     | `apps/web` (Next.js 16)                             | Vercel, or any Node 22 host                     |
| Scan worker | `packages/scanner` in a container                   | A VM or container host where you control egress |

There is no Redis or message broker: the web app and the worker communicate only
through the database. Keep production, staging and local development on separate
Supabase projects.

## 1. Supabase

1. Create the production project and link it from your machine or CI:

   ```sh
   npx supabase link --project-ref <production-ref>
   npx supabase db push
   ```

   Apply schema changes only as new migration files, never by editing tables in
   the dashboard, so every environment stays reproducible.

2. **Authentication > URL Configuration**: set the Site URL to your web address
   (for example `https://bugradar.example`) and add
   `https://bugradar.example/auth/callback` and
   `https://bugradar.example/auth/confirm` as redirect URLs.
3. **Authentication > Emails**: configure custom SMTP. Supabase's built-in sender
   only reaches your team and is heavily rate-limited. This is only for sign-up and
   password-reset emails; BugRadar itself never emails anyone.
4. **Authentication > Providers > Email**: keep "Confirm email" on and set the
   minimum password length to 10, matching the app's own validation.
5. **Project Settings > API Keys**: create two secret keys, one for the web app and
   one for the worker, so each can be rotated on its own. The publishable key is
   the only key that may reach a browser.
6. Backups: the free plan has none. Use a paid plan with daily backups, or
   schedule your own `pg_dump`, before inviting real users.

The migrations revoke all default table access and grant only the columns and
functions the app needs, so new tables are never exposed by accident.

## 2. Web app on Vercel

1. Import the repository and set **Root Directory** to `apps/web`. Vercel detects
   the npm workspace and installs from the repository root.
2. **Settings > Build and Deployment**: Node.js 22.x.
3. Environment variables (mark the secret as sensitive):

   | Variable                               | Value                                           |
   | -------------------------------------- | ----------------------------------------------- |
   | `NEXT_PUBLIC_APP_URL`                  | `https://bugradar.example`                      |
   | `NEXT_PUBLIC_SUPABASE_URL`             | `https://<production-ref>.supabase.co`          |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…`                              |
   | `SUPABASE_SECRET_KEY`                  | the web app's `sb_secret_…`                     |
   | `SECURITY_CONTACT_EMAIL`               | optional; publishes `/.well-known/security.txt` |
   | `NEXT_PUBLIC_CONTACT_EMAIL`            | optional; shown on `/contact`                   |

   Never set `VERIFICATION_DEV_ALLOW_LOOPBACK` (it is ignored in production
   anyway).

4. Point preview deployments at a staging Supabase project, not production data.

The web app makes a few outbound requests of its own (domain verification,
contact discovery, and reading `bugradar-verification.txt` and `SECURITY.md` from
`raw.githubusercontent.com` for connected repositories). They go through the same
SSRF-safe fetcher as the worker: public addresses and ports 80/443 only, DNS
checked and pinned, redirects revalidated, small response limits and 8-second
timeouts.

Any other Node 22 host works too: `npm run build --workspace @bugradar/web`, then
`npm start --workspace @bugradar/web` behind HTTPS.

## 3. Scan worker

### One-command setup (any Mac, Windows PC or Linux computer)

```sh
# macOS or Linux (Terminal)
curl -fsSL https://raw.githubusercontent.com/Cautiouszeal1/bugradar/main/scripts/scanner.sh | bash
```

```powershell
# Windows 10 or 11 (PowerShell)
irm https://raw.githubusercontent.com/Cautiouszeal1/bugradar/main/scripts/scanner.ps1 | iex
```

The script checks Docker (and says which version to install; Docker Desktop
4.41.2 is the newest for macOS 12), asks for the Supabase secret key with hidden
input, checks the key against Supabase, writes `~/.bugradar-scanner/.env`
readable only by the current user, downloads the prebuilt image
`ghcr.io/cautiouszeal1/bugradar-scanner` (built by
`.github/workflows/scanner-image.yml` for Intel and ARM) or builds it locally if
the download is unavailable, and starts it with the same container hardening as
below. Run the command again to see the status; `scanner.sh` (or `scanner.ps1`)
in `~/.bugradar-scanner` also takes `start`, `stop`, `logs`, `update` and
`uninstall`.

A laptop has no egress firewall in front of the container, so the application
checks are the only network layer there. That is fine for scanning your own
sites; for a shared or always-on scanner, use a Linux server with the firewall
rules below. Phones and tablets can't run the scanner.

The image is published as a public package linked to this repository, so the
scripts download it without signing in. If a fork publishes it as private, make
it public under Packages, bugradar-scanner, Package settings, Change visibility.

### Build and run

```sh
# from the repository root
docker build -f packages/scanner/Dockerfile -t bugradar-scanner .
cp packages/scanner/.env.example packages/scanner/.env   # then fill it in
docker compose -f packages/scanner/docker-compose.yml up -d --build
```

Worker settings for production:

- `SUPABASE_URL`, `SUPABASE_SECRET_KEY` (the worker's own key)
- `NEXT_PUBLIC_APP_URL`: required; the crawler's User-Agent links to its
  `/docs#crawler` page so site owners can see who is visiting
- `SCANNER_WORKER_ID`: unique per instance
- Never set `SCANNER_DEV_ALLOW_LOOPBACK` (the worker refuses to start with it when
  `NODE_ENV=production`), and keep `SCANNER_ALLOWED_PORTS=80,443`.
- Optional: `SCANNER_CHECK_SECURITY`, `SCANNER_CHECK_PERFORMANCE` and
  `SCANNER_CHECK_SEO` (all `true` by default) turn the passive checks off for full
  scans; fix verifications of those findings still run their own check.
  `SCANNER_REPO_MAX_MB` (default 50) caps the repository archive a code check
  downloads.

Code checks download `https://github.com/<owner>/<repo>/archive/HEAD.tar.gz`
(which redirects to `codeload.github.com`) and query `https://api.osv.dev`. Both
are public HTTPS destinations, so the egress rules below already allow them. The
archive is read in memory: nothing from it is written to disk or executed.

The image runs as the unprivileged `pwuser`, and the compose file runs it with a
read-only root filesystem, a small `/tmp`, no Linux capabilities,
`no-new-privileges`, and memory, CPU and process limits. Give each worker about
1.5 GB of memory. To scale, run more containers: jobs are claimed with
`FOR UPDATE SKIP LOCKED`, each worker runs one scan at a time, and a job whose
worker dies is retried when its lease expires.

Never mount the Docker socket, host directories or cloud credentials into the
container, and don't attach an instance role or service account with
permissions.

Chromium's own sandbox is off inside the container because Docker's default
seccomp profile blocks the user namespaces it needs; the locked-down container is
the isolation boundary. To run Chromium's sandbox as well, use a seccomp profile
that allows user namespaces and set `SCANNER_CHROMIUM_SANDBOX=true`.

### Egress firewall (required)

The worker already refuses private destinations: it resolves DNS itself, checks
every IPv4 and IPv6 address, pins the connection to the checked address, and its
egress proxy repeats the check for every browser connection and redirect. That is
one layer. Production also needs the network to enforce the same rules, so a bug
in the application can't reach your internal network or a cloud metadata service.

On a Linux Docker host, after `docker compose up` has created the `br-bugradar`
bridge, run as root:

```sh
IF=br-bugradar
iptables -N BUGRADAR-EGRESS 2>/dev/null || iptables -F BUGRADAR-EGRESS
iptables -A BUGRADAR-EGRESS -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
# DNS only to the resolvers set in docker-compose.yml
for r in 1.1.1.1 9.9.9.9; do
  iptables -A BUGRADAR-EGRESS -d "$r" -p udp --dport 53 -j RETURN
  iptables -A BUGRADAR-EGRESS -d "$r" -p tcp --dport 53 -j RETURN
done
# No private, loopback, link-local (cloud metadata), shared, multicast or reserved ranges
for net in 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 \
           192.0.0.0/24 192.0.2.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 \
           203.0.113.0/24 224.0.0.0/4 240.0.0.0/4; do
  iptables -A BUGRADAR-EGRESS -d "$net" -j DROP
done
# Web traffic only
iptables -A BUGRADAR-EGRESS -p tcp -m multiport --dports 80,443 -j RETURN
iptables -A BUGRADAR-EGRESS -j DROP
iptables -C DOCKER-USER -i "$IF" -j BUGRADAR-EGRESS 2>/dev/null || iptables -I DOCKER-USER -i "$IF" -j BUGRADAR-EGRESS
```

Make the rules survive reboots (for example with `iptables-persistent`). The scan
network has no IPv6, so IPv6 destinations are unreachable; if you enable IPv6 on
it, add equivalent `ip6tables` rules blocking `::1/128`, `fc00::/7`, `fe80::/10`,
`ff00::/8` and your provider's metadata address.

Check the rules from inside the container. The first command must print
`blocked`, the second `200`:

```sh
docker compose -f packages/scanner/docker-compose.yml exec scanner node -e \
  "fetch('http://169.254.169.254/', {signal: AbortSignal.timeout(5000)}).then(r => console.log('REACHABLE', r.status), () => console.log('blocked'))"
docker compose -f packages/scanner/docker-compose.yml exec scanner node -e \
  "fetch('https://example.com', {signal: AbortSignal.timeout(10000)}).then(r => console.log(r.status))"
```

Cloud notes:

- AWS: disable the instance metadata service, or require IMDSv2 with a hop limit
  of 1 (containers on a bridge network can't reach it), and attach no instance
  profile. Put workers in a subnet with no VPC peering or private endpoints.
- Google Cloud: run the VM without a service account, or with one that has no
  roles; the rules above block `metadata.google.internal` (169.254.169.254).
- Container platforms where you can't set host firewall rules (Fly.io, Render,
  Railway): the application checks still apply, including blocking private IPv6
  networks such as Fly's `fdaa::/16`, but prefer a VM where you control egress.

## 4. Operating it

- **Logs**: the worker writes one JSON object per line. Watch for `queue error`,
  `scan failed`, `scan crashed` and `heartbeat failed`.
- **Failed jobs**: jobs that exhausted their retries have `status = 'dead'` in
  `scan_jobs`, with the last error.
- **Abuse reports** from `/contact#abuse` are stored in `abuse_reports`, which only
  the service role can read. Review them in the SQL Editor:
  `select * from public.abuse_reports order by created_at desc;`
- **Stopping scans of a site**: delete the website (Table Editor, or
  `delete from public.websites where hostname = '…';`). Its queued jobs go with
  it, and a running scan stops at its next heartbeat, within about 20 seconds.
  To stop an account entirely, delete or ban the user under
  **Authentication > Users**; deleting cascades to all of the account's data.
- **Rotating keys**: create a new secret key, deploy it to the web app or the
  worker, then delete the old key in the dashboard.
- **Updating Chromium**: bump `playwright` in `packages/scanner/package.json` and
  the `mcr.microsoft.com/playwright` tag in the Dockerfile together.
