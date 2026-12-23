// Starting text for a report the user sends to a site's published contact.
// Plain text, because it goes into an email or a contact form; the user edits
// and approves it, and BugRadar never sends it on its own.

import { CONFIDENCE_LABEL, SEVERITY_LABEL } from "../utils/labels";
import { plural } from "../utils/text";
import { type ReportFinding, sortFindingsForReport } from "./types";

export interface DisclosureDraftInput {
  website: { name: string; origin: string };
  findings: readonly ReportFinding[];
  /** Name the user signs with; left as a placeholder when unknown. */
  senderName?: string | null;
}

/** Collapse whitespace so text from a scanned site can't add lines of its own. */
const oneLine = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();

const day = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      });
};

function section(f: ReportFinding, index: number): string {
  const lines: string[] = [];
  lines.push(`${index}. ${oneLine(f.title)}`);
  lines.push(`Page: ${oneLine(f.url)}`);
  lines.push(
    `Severity: ${SEVERITY_LABEL[f.severity]} (${CONFIDENCE_LABEL[f.confidence].toLowerCase()})`,
  );
  const seen = [
    oneLine([f.browser, f.viewport].filter(Boolean).join(" at ")),
    `last seen ${day(f.lastSeenAt)} (UTC)`,
  ]
    .filter(Boolean)
    .join(", ");
  lines.push(`Seen with: ${seen}`);
  lines.push("", oneLine(f.description));
  if (f.reproductionSteps.length > 0) {
    lines.push("", "Steps to reproduce:");
    f.reproductionSteps.forEach((step, i) => lines.push(`  ${i + 1}. ${oneLine(step)}`));
  }
  if (f.expected) lines.push(`Expected: ${oneLine(f.expected)}`);
  if (f.actual) lines.push(`Actual: ${oneLine(f.actual)}`);
  if (f.remediation) lines.push(`Suggested fix: ${oneLine(f.remediation)}`);
  return lines.join("\n");
}

export function disclosureDraft(input: DisclosureDraftInput): { title: string; body: string } {
  const findings = sortFindingsForReport(input.findings);
  let host = input.website.name;
  try {
    host = new URL(input.website.origin).hostname;
  } catch {
    // keep the name
  }
  const title = `${plural(findings.length, "issue")} found on ${host}`.slice(0, 120);
  const out: string[] = [];
  out.push("Hello,", "");
  out.push(
    `While testing ${oneLine(input.website.origin)} with BugRadar, an automated website checker, I found ${plural(findings.length, "issue")} that you may want to look at. Details are below.`,
    "",
  );
  out.push("Summary");
  for (const f of findings)
    out.push(`- ${SEVERITY_LABEL[f.severity]}: ${oneLine(f.title)}`, `  ${oneLine(f.url)}`);
  for (const [i, f] of findings.entries()) out.push("", section(f, i + 1));
  out.push("", "About these findings");
  out.push(
    "They come from automated checks, which can be wrong, so please confirm them on your side. The checks load pages and click safe controls such as menu buttons, as a visitor would. They don't submit forms or try to get around access controls.",
    "",
  );
  out.push("Thanks for your time,", oneLine(input.senderName) || "[Your name]");
  return { title, body: out.join("\n") };
}
