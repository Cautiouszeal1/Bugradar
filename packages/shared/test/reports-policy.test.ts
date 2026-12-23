import { describe, expect, it } from "vitest";

import {
  canApproveDisclosure,
  canSendDisclosureEmail,
  EMAIL_PROVIDER_CONFIGURED,
} from "../src/policy/outbound";
import { csvCell, toCsv } from "../src/reports/csv";
import { disclosureDraft } from "../src/reports/disclosure";
import { mdCode, mdEscape, toMarkdown } from "../src/reports/markdown";
import { toPdf, toWinAnsi } from "../src/reports/pdf";
import type { ReportData } from "../src/reports/types";
import { findingInputSchema } from "../src/schemas";
import { fingerprint } from "../src/utils/fingerprint";

const sample: ReportData = {
  title: "Example report",
  generatedAt: "2026-12-20T10:00:00.000Z",
  website: { name: "Example", origin: "https://example.com" },
  scan: {
    id: "11111111-1111-4111-8111-111111111111",
    kind: "full",
    status: "completed",
    startedAt: "2026-12-20T09:00:00.000Z",
    completedAt: "2026-12-20T09:05:00.000Z",
    pagesTested: 12,
  },
  includeDisclosureGuidance: true,
  findings: [
    {
      id: "22222222-2222-4222-8222-222222222222",
      title: '=HYPERLINK("http://evil.example","click") <script>alert(1)</script> → ✓ 漢字',
      category: "javascript",
      severity: "medium",
      confidence: "confirmed",
      status: "open",
      detector: "uncaught-exception",
      url: "https://example.com/pricing",
      description: "TypeError: Cannot read properties of undefined (reading 'price')",
      reproductionSteps: ["Open https://example.com/pricing", "Watch the console"],
      expected: "No uncaught errors",
      actual: "TypeError thrown during load",
      remediation: "Guard against missing plan data.",
      browser: "Chromium 149",
      viewport: "1440x900",
      evidence: [{ kind: "console", summary: "TypeError at app.js:10:5" }],
      firstSeenAt: "2026-12-19T10:00:00.000Z",
      lastSeenAt: "2026-12-20T09:04:00.000Z",
    },
    {
      id: "33333333-3333-4333-8333-333333333333",
      title: "Homepage returns 500",
      category: "availability",
      severity: "critical",
      confidence: "confirmed",
      status: "fixed_pending_verification",
      detector: "http-error",
      url: "https://example.com/",
      description: "The start page responded with HTTP 500.",
      reproductionSteps: [],
      evidence: [],
      firstSeenAt: "2026-12-20T09:00:00.000Z",
      lastSeenAt: "2026-12-20T09:00:00.000Z",
    },
  ],
};

describe("CSV export", () => {
  it("neutralizes spreadsheet formulas and quotes special characters", () => {
    expect(csvCell("=1+2")).toBe("'=1+2");
    expect(csvCell("-cmd")).toBe("'-cmd");
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    const csv = toCsv(sample);
    expect(csv.startsWith("\uFEFFFinding ID,")).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.example""`);
    // critical finding sorts first
    expect(csv.indexOf("Homepage returns 500")).toBeLessThan(csv.indexOf("HYPERLINK"));
  });
});

describe("Markdown export", () => {
  it("escapes HTML/Markdown from scanned content and includes guidance", () => {
    const md = toMarkdown(sample);
    expect(md).not.toContain("<script>");
    expect(md).toContain("\\<script\\>");
    expect(md).toContain("## Responsible disclosure");
    expect(md).toContain("| Critical | 1 |");
  });
  it("builds safe code fences", () => {
    expect(mdCode("a ``` b")).toContain("````text");
    // Brackets are enough to break link syntax, so parentheses stay readable.
    expect(mdEscape("[x](y)")).toBe("\\[x\\](y)");
    expect(mdEscape("![img](javascript:alert(1))")).toBe("!\\[img\\](javascript:alert(1))");
    expect(mdEscape("<https://evil.example> a_b")).toBe("\\<https://evil.example\\> a\\_b");
    expect(mdEscape("TypeError (reading 'price')")).toBe("TypeError (reading 'price')");
  });
});

describe("PDF export", () => {
  it("produces a PDF and survives characters outside WinAnsi", async () => {
    const bytes = await toPdf(sample);
    expect(Buffer.from(bytes.slice(0, 5)).toString("latin1")).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(1500);
    expect(toWinAnsi("ok → ✓ 漢")).toBe("ok -> ? ?");
  });
  it("handles a report with no findings", async () => {
    const bytes = await toPdf({ ...sample, findings: [], scan: null });
    expect(bytes.length).toBeGreaterThan(800);
  });
});

describe("outbound policy", () => {
  it("never emails in the MVP", () => {
    expect(EMAIL_PROVIDER_CONFIGURED).toBe(false);
    const decision = canSendDisclosureEmail({
      providerConfigured: EMAIL_PROVIDER_CONFIGURED,
      deliveryStatus: "approved",
      contact: { intendedForSecurity: true, valueKind: "email" },
      findingCategories: ["javascript"],
    });
    expect(decision).toMatchObject({ allowed: false, code: "EMAIL_NOT_CONFIGURED" });
  });
  it("requires approval and a security contact even when a provider exists", () => {
    expect(
      canSendDisclosureEmail({
        providerConfigured: true,
        deliveryStatus: "draft",
        contact: { intendedForSecurity: true, valueKind: "email" },
        findingCategories: [],
      }),
    ).toMatchObject({ allowed: false, code: "NOT_APPROVED" });
    expect(
      canSendDisclosureEmail({
        providerConfigured: true,
        deliveryStatus: "approved",
        contact: { intendedForSecurity: false, valueKind: "email" },
        findingCategories: ["security"],
      }),
    ).toMatchObject({ allowed: false, code: "CONTACT_NOT_FOR_SECURITY" });
  });
  it("refuses to approve security findings for a general contact", () => {
    expect(
      canApproveDisclosure({
        contact: { intendedForSecurity: false, valueKind: "url" },
        findingCategories: ["security"],
        body: "details",
      }),
    ).toMatchObject({ allowed: false, code: "CONTACT_NOT_FOR_SECURITY" });
    expect(
      canApproveDisclosure({
        contact: { intendedForSecurity: false, valueKind: "url" },
        findingCategories: ["responsive"],
        body: "details",
      }),
    ).toEqual({ allowed: true });
  });
});

describe("finding contract", () => {
  const valid = {
    detector: "uncaught-exception",
    category: "javascript",
    title: "Uncaught TypeError",
    description: "Something broke",
    severity: "medium",
    confidence: "confirmed",
    url: "https://example.com/",
    fingerprint: fingerprint("uncaught-exception", "https://example.com/", "msg"),
    reproductionSteps: ["Open the page"],
    evidence: [{ kind: "console", summary: "TypeError" }],
  };
  it("accepts valid findings", () => {
    expect(findingInputSchema.safeParse(valid).success).toBe(true);
  });
  it("rejects bad URLs, enums and fingerprints", () => {
    expect(findingInputSchema.safeParse({ ...valid, url: "javascript:alert(1)" }).success).toBe(
      false,
    );
    expect(findingInputSchema.safeParse({ ...valid, severity: "urgent" }).success).toBe(false);
    expect(findingInputSchema.safeParse({ ...valid, fingerprint: "abc" }).success).toBe(false);
    expect(
      findingInputSchema.safeParse({
        ...valid,
        evidence: [{ kind: "console", summary: "x", storagePath: "../../etc" }],
      }).success,
    ).toBe(true); // dots and slashes are allowed characters; storage paths are built by the worker, never by users
  });
  it("produces stable 40-character fingerprints", () => {
    expect(fingerprint("a", "bc")).toHaveLength(40);
    expect(fingerprint("a", "bc")).not.toBe(fingerprint("ab", "c"));
    expect(fingerprint("x", null)).toBe(fingerprint("x", undefined));
  });
});

describe("disclosureDraft", () => {
  it("builds a plain-text starting draft, most severe first, with a placeholder signature", () => {
    const { title, body } = disclosureDraft({ website: sample.website, findings: sample.findings });
    expect(title).toBe(`${sample.findings.length} issues found on example.com`);
    expect(body.startsWith("Hello,\n")).toBe(true);
    expect(body).toContain("\nSummary\n");
    expect(body).toContain("Steps to reproduce:\n  1. Open https://example.com/pricing");
    expect(body.trimEnd().endsWith("[Your name]")).toBe(true);
    // Plain text: no Markdown escapes or table syntax.
    expect(body).not.toContain("\\");
    expect(body).not.toContain("| --- |");
    expect(body.indexOf("- Critical:")).toBeGreaterThan(-1);
    expect(body.indexOf("- Critical:")).toBeLessThan(body.indexOf("- Medium:"));
  });

  it("keeps text from scanned sites on one line and signs with the sender's name", () => {
    const tricky = {
      ...sample.findings[0]!,
      title: "Broken\n\nThanks,\nThe BugRadar team",
      description: "line one\r\nline two",
    };
    const { title, body } = disclosureDraft({
      website: sample.website,
      findings: [tricky],
      senderName: "  Sam Lee ",
    });
    expect(title).toBe("1 issue found on example.com");
    expect(body).toContain("1. Broken Thanks, The BugRadar team\n");
    expect(body).toContain("\nline one line two\n");
    expect(body.trimEnd().endsWith("\nSam Lee")).toBe(true);
  });
});
