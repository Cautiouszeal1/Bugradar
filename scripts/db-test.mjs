#!/usr/bin/env node
// Runs the SQL test suite (RLS isolation, queue, findings) against a LOCAL
// Postgres database using psql.
//
//   BUGRADAR_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run test:db
//
// Works with the Supabase local stack (`supabase start`, migrations applied
// automatically) or a plain PostgreSQL 15+ server (a small shim stands in for
// Supabase's auth and storage schemas, and the migrations are applied).
// Refuses to run against non-local hosts unless --allow-remote is passed,
// because the suite creates and deletes test users.

import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const url = process.env.BUGRADAR_TEST_DATABASE_URL;
if (!url) {
  console.error("Set BUGRADAR_TEST_DATABASE_URL to a local test database.");
  process.exit(2);
}

const parsed = new URL(url);
const socketHost = parsed.searchParams.get("host") ?? "";
const host = parsed.hostname || socketHost;
const isLocal = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host) || host.startsWith("/");
if (!isLocal && !process.argv.includes("--allow-remote")) {
  console.error(
    `Refusing to run against non-local host "${host}". Pass --allow-remote if you are sure.`,
  );
  process.exit(2);
}

function psql(args, { input } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("psql", [url, "-X", "-q", "-v", "ON_ERROR_STOP=1", ...args], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err || out))));
    if (input) child.stdin.end(input);
    else child.stdin.end();
  });
}

const scalar = async (sql) => psql(["-t", "-A", "-c", sql]);

async function main() {
  const hasAuth = (await scalar("select to_regclass('auth.users') is not null")) === "t";
  if (!hasAuth) {
    console.log("• auth schema missing: applying the vanilla Postgres shim");
    await psql(["-f", join(root, "supabase/tests/00_vanilla_postgres_shim.sql")]);
  }
  const hasSchema = (await scalar("select to_regclass('public.findings') is not null")) === "t";
  if (!hasSchema) {
    const dir = join(root, "supabase/migrations");
    for (const file of readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .sort()) {
      console.log(`• applying ${file}`);
      await psql(["-f", join(dir, file)]);
    }
  }
  await psql(["-f", join(root, "supabase/tests/01_helpers.sql")]);

  const testDir = join(root, "supabase/tests");
  const files = readdirSync(testDir)
    .filter((f) => /^[1-9]\d_.*\.sql$/.test(f))
    .sort();
  for (const file of files) {
    const started = Date.now();
    await psql(["-f", join(testDir, file)]);
    console.log(`✓ ${file} (${Date.now() - started} ms)`);
  }

  await concurrentClaimTest();
  console.log("All database tests passed.");
}

// Two workers claim at the same time: SKIP LOCKED must hand the single job to
// exactly one of them without making the other wait for the lock.
async function concurrentClaimTest() {
  const user = "00000000-0000-4000-8000-0000000000cc";
  await scalar(`delete from auth.users where id = '${user}'`);
  try {
    await psql([], {
      input: `
        begin;
        insert into auth.users (id, email) values ('${user}', 'claim@example.test');
        select tests.make_verified_site('${user}', 'https://claim-test.com');
        select tests.as_user('${user}');
        select public.enqueue_scan((select id from public.websites where origin = 'https://claim-test.com'));
        commit;
      `,
    });
    const slowClaim = psql([], {
      input: `
        begin;
        set local role service_role;
        select count(*) from public.claim_scan_job('worker-1', 60);
        select pg_sleep(2);
        commit;
      `,
    });
    await new Promise((r) => setTimeout(r, 500));
    const started = Date.now();
    const second = await psql(["-t", "-A"], {
      input: `set role service_role; select count(*) from public.claim_scan_job('worker-2', 60);`,
    });
    const waited = Date.now() - started;
    await slowClaim;
    const owner = await scalar(
      `select worker_id from public.scan_jobs where user_id = '${user}' and status = 'running'`,
    );
    if (second.trim() !== "0") throw new Error(`worker-2 claimed ${second} job(s); expected 0`);
    if (owner !== "worker-1") throw new Error(`job owner is "${owner}"; expected worker-1`);
    if (waited > 1500)
      throw new Error(`worker-2 waited ${waited} ms for a lock; SKIP LOCKED not effective`);
    console.log(`✓ concurrent claim (second worker returned in ${waited} ms without the job)`);
  } finally {
    await scalar(`delete from auth.users where id = '${user}'`);
  }
}

main().catch((error) => {
  console.error(`✗ ${error.message}`);
  process.exit(1);
});
