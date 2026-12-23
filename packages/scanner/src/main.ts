// BugRadar scan worker. Polls the database queue, runs one scan at a time and
// shuts down cleanly on Ctrl+C / SIGTERM (the running job is released and
// retried by another worker).

import { rmSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { loadScannerConfig } from "./config";
import { loadAxeSource } from "./detectors/accessibility";
import { SupabaseQueue } from "./queue/supabase-queue";
import { processJob } from "./worker";

// packages/scanner/.worker.pid, from both src/main.ts and dist/main.js, so that
// `npm run stop:worker` can stop a worker started in another terminal.
const PID_FILE = fileURLToPath(new URL("../.worker.pid", import.meta.url));

function writePidFile() {
  try {
    writeFileSync(PID_FILE, String(process.pid));
  } catch {
    // Read-only filesystem (the container): stop it with `docker compose stop`.
  }
}

function removePidFile() {
  rmSync(PID_FILE, { force: true });
}

/** Plain-language next step for the queue errors people hit while setting up. */
export function queueErrorHint(message: string): string | undefined {
  const text = message.toLowerCase();
  if (
    text.includes("permission denied") ||
    text.includes("invalid api key") ||
    text.includes("jwt")
  ) {
    return "SUPABASE_SECRET_KEY isn't the secret key. Copy the sb_secret_ key from Supabase (Project Settings, API Keys) and run the setup again.";
  }
  if (text.includes("could not find the function") || text.includes("does not exist")) {
    return "The database isn't set up. Run supabase/setup.sql in the Supabase SQL editor.";
  }
  if (
    text.includes("fetch failed") ||
    text.includes("enotfound") ||
    text.includes("econnrefused")
  ) {
    return "Can't reach Supabase. Check this computer's internet connection and SUPABASE_URL.";
  }
  return undefined;
}

function log(message: string, details?: Record<string, unknown>) {
  console.log(JSON.stringify({ time: new Date().toISOString(), message, ...details }));
}

async function main() {
  const config = loadScannerConfig();
  if (!config.supabaseUrl || !config.supabaseSecretKey) {
    console.error(
      "Missing SUPABASE_URL or SUPABASE_SECRET_KEY. Copy the scanner block of .env.example into packages/scanner/.env.\n" +
        "To try the scanner without Supabase, start the fixture site (npm run fixtures) and run: npm run scan:local -- http://localhost:4010 --allow-loopback --ports 4010",
    );
    process.exit(1);
  }
  const queue = new SupabaseQueue(config.supabaseUrl, config.supabaseSecretKey, config.workerId);
  const shutdown = new AbortController();
  let stopping = false;
  const stop = (signalName: string) => {
    if (stopping) {
      log("forced exit");
      process.exit(1);
    }
    stopping = true;
    log("shutting down", { signal: signalName });
    shutdown.abort("shutdown");
  };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));
  writePidFile();
  process.on("exit", removePidFile);

  log("worker started", {
    workerId: config.workerId,
    maxPages: config.engine.maxPages,
    concurrency: config.engine.concurrency,
    allowedPorts: config.engine.policy.allowedPorts,
    devLoopback: Boolean(config.engine.policy.allowLoopback),
    chromiumSandbox: config.engine.chromium.sandbox,
    axeCore: loadAxeSource() ? "available" : "missing (accessibility checks will be skipped)",
  });

  let idleErrors = 0;
  while (!stopping) {
    try {
      const job = await queue.claim();
      idleErrors = 0;
      if (!job) {
        await sleep(config.pollIntervalMs, undefined, { signal: shutdown.signal }).catch(
          () => undefined,
        );
        continue;
      }
      await processJob(job, queue, config.engine, log, shutdown.signal);
    } catch (error) {
      idleErrors += 1;
      const backoff = Math.min(60_000, config.pollIntervalMs * 2 ** Math.min(idleErrors, 5));
      const message = error instanceof Error ? error.message : String(error);
      log("queue error", { error: message, retryInMs: backoff, hint: queueErrorHint(message) });
      await sleep(backoff, undefined, { signal: shutdown.signal }).catch(() => undefined);
    }
  }
  log("worker stopped");
}

main().catch((error) => {
  // Configuration problems get a one-line message; anything else keeps its stack.
  const message = error instanceof Error ? error.message : String(error);
  console.error(message.startsWith("Invalid scanner configuration") ? message : error);
  process.exit(1);
});
