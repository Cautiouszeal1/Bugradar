#!/usr/bin/env node
// Stops a local scan worker started with `npm run dev:worker` or
// `npm start --workspace @bugradar/scanner` in another terminal. The worker
// finishes cleanly: Chromium closes and any running job is released for retry.
//
//   npm run stop:worker
import { readFileSync, rmSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const pidFile = fileURLToPath(new URL("../packages/scanner/.worker.pid", import.meta.url));

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

let pid;
try {
  pid = Number(readFileSync(pidFile, "utf8").trim());
} catch {
  console.log("No local worker is running (packages/scanner/.worker.pid not found).");
  process.exit(0);
}
if (!Number.isInteger(pid) || pid <= 1 || !alive(pid)) {
  rmSync(pidFile, { force: true });
  console.log("No local worker is running (removed a stale PID file).");
  process.exit(0);
}

process.kill(pid, "SIGINT");
console.log(`Asked worker ${pid} to stop. Waiting for it to release its job and close Chromium…`);
for (let i = 0; i < 60 && alive(pid); i++) await sleep(500);
if (alive(pid)) {
  console.log(`Worker ${pid} is still finishing. Run this command again to force it to exit.`);
  process.exit(1);
}
console.log("Worker stopped.");
