// MVP happy path through the real UI. The signed-in test needs:
//   - the web app running with VERIFICATION_DEV_ALLOW_LOOPBACK=true,
//   - the worker running with SCANNER_DEV_ALLOW_LOOPBACK=true,
//   - the fixture site on http://127.0.0.1:4010 (npm run fixtures),
//   - E2E_EMAIL / E2E_PASSWORD for a confirmed test account.
// Without those variables only the signed-out checks run.
import { rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";

const tokenFile = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/.verification-token");
const fixtureOrigin = process.env.E2E_FIXTURE_ORIGIN ?? "http://127.0.0.1:4010";
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;

test.describe("signed out", () => {
  test("public pages render without console errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    for (const path of [
      "/",
      "/features",
      "/how-it-works",
      "/pricing",
      "/docs",
      "/security",
      "/contact",
    ]) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(200);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    }
    expect(errors).toEqual([]);
  });

  test("the dashboard requires signing in", async ({ page }) => {
    await page.goto("/app/issues");
    await expect(page).toHaveURL(/\/login\?next=%2Fapp%2Fissues/);
    await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
  });

  test("API routes refuse anonymous requests", async ({ request }) => {
    const scan = await request.get("/api/scans/00000000-0000-4000-8000-000000000000");
    expect(scan.status()).toBe(401);
    expect((await scan.json()).error.code).toBe("UNAUTHENTICATED");
  });
});

test.describe("signed in", () => {
  test.skip(!email || !password, "Set E2E_EMAIL and E2E_PASSWORD to run the signed-in flow.");

  test.afterAll(() => rmSync(tokenFile, { force: true }));

  test("add, verify, scan, triage, report and clean up", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(email!);
    await page.getByLabel("Password").fill(password!);
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page).toHaveURL(/\/app$/);

    // Register the fixture site.
    await page.goto("/app/websites/new");
    await page.getByLabel("Website address").fill(fixtureOrigin);
    await page.getByLabel("Name (optional)").fill("E2E fixture");
    await page.getByRole("button", { name: "Add website" }).click();
    await expect(page.getByRole("heading", { name: "E2E fixture" })).toBeVisible();

    // Verify it with the HTML file method.
    await page.getByLabel("HTML file").check();
    await page.getByRole("button", { name: "Get verification token" }).click();
    const token = (await page.getByLabel("File content").textContent())?.trim() ?? "";
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    writeFileSync(tokenFile, token);
    await page.getByRole("button", { name: "Check now" }).click();
    await expect(page.getByText("Domain verified. You can start a scan now.")).toBeVisible();

    // Scan it and wait for the worker.
    await page.reload();
    await page.getByRole("button", { name: "Start scan" }).click();
    await expect(page).toHaveURL(/\/scans\//);
    await expect(page.getByRole("heading", { name: /^New in this scan \(\d+\)$/ })).toBeVisible({
      timeout: 240_000,
    });

    // Open a finding and change its status.
    await page.goto("/app/issues");
    await page.locator("table a[href^='/app/issues/']").first().click();
    await expect(page.getByRole("heading", { name: "Evidence" })).toBeVisible();
    await page.getByLabel("Change status to").selectOption("acknowledged");
    await page.getByRole("button", { name: "Update status" }).click();
    await expect(page.getByText("Status updated.")).toBeVisible();

    // Export a report and download the PDF.
    await page.goto("/app/reports");
    await page.getByLabel("Title").fill("E2E report");
    await page.getByRole("button", { name: "Create report" }).click();
    await expect(page.getByRole("heading", { name: "E2E report" })).toBeVisible();
    const href = await page.getByRole("link", { name: "PDF" }).getAttribute("href");
    const pdf = await page.request.get(href!);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toBe("application/pdf");

    // Clean up: deleting the website removes its scans, findings and reports.
    await page.goto("/app/websites");
    await page.getByRole("link", { name: /E2E fixture/ }).click();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Delete website" }).click();
    await expect(page).toHaveURL(/\/app\/websites$/);
  });
});
