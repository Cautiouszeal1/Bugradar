import {
  CATEGORY_LABEL,
  CONFIDENCE_LABEL,
  SEVERITY_LABEL,
  STATUS_LABEL,
  verificationStateLabel,
} from "../utils/labels";
import { SEVERITIES } from "../types/domain";
import {
  DISCLOSURE_GUIDANCE,
  REPORT_DISCLAIMER,
  type ReportData,
  type ReportFinding,
  countBySeverity,
  sortFindingsForReport,
} from "./types";

/**
 * Escape text that came from a scanned site so it can't inject Markdown or
 * HTML: no links or images (brackets), raw HTML or autolinks (angle
 * brackets), emphasis, code spans, headings, table cells or strikethrough.
 * Parentheses stay readable because a link needs brackets first.
 */
export function mdEscape(value: string): string {
  return value.replace(/[\\`*_[\]#|<>~]/g, (c) => `\\${c}`).replace(/\r?\n/g, " ");
}

/** Fenced code block whose fence is longer than any backtick run inside. */
export function mdCode(value: string): string {
  const longest = Math.max(2, ...[...value.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}text\n${value}\n${fence}`;
}

function findingSection(f: ReportFinding, index: number): string {
  const lines: string[] = [];
  lines.push(`### ${index}. ${mdEscape(f.title)}`);
  lines.push("");
  lines.push(`| Field | Value |`);
  lines.push(`| --- | --- |`);
  lines.push(`| Severity | ${SEVERITY_LABEL[f.severity]} |`);
  lines.push(`| Confidence | ${CONFIDENCE_LABEL[f.confidence]} |`);
  lines.push(`| Category | ${CATEGORY_LABEL[f.category]} |`);
  lines.push(`| Status | ${STATUS_LABEL[f.status]} (${verificationStateLabel(f.status)}) |`);
  lines.push(`| Affected URL | ${mdEscape(f.url)} |`);
  if (f.browser || f.viewport) {
    lines.push(
      `| Browser / viewport | ${mdEscape([f.browser, f.viewport].filter(Boolean).join(", "))} |`,
    );
  }
  lines.push(`| First seen | ${f.firstSeenAt.slice(0, 16).replace("T", " ")} UTC |`);
  lines.push(`| Last seen | ${f.lastSeenAt.slice(0, 16).replace("T", " ")} UTC |`);
  lines.push("");
  lines.push(mdEscape(f.description));
  if (f.reproductionSteps.length > 0) {
    lines.push("", "**Steps to reproduce**", "");
    f.reproductionSteps.forEach((step, i) => lines.push(`${i + 1}. ${mdEscape(step)}`));
  }
  if (f.expected || f.actual) {
    lines.push("");
    if (f.expected) lines.push(`**Expected:** ${mdEscape(f.expected)}`, "");
    if (f.actual) lines.push(`**Actual:** ${mdEscape(f.actual)}`);
  }
  if (f.remediation) lines.push("", "**Suggested remediation**", "", mdEscape(f.remediation));
  if (f.evidence.length > 0) {
    lines.push("", "**Evidence**", "");
    for (const e of f.evidence) {
      lines.push(
        `- ${mdEscape(e.kind)}: ${mdEscape(e.summary)}${e.reference ? ` (${mdEscape(e.reference)})` : ""}`,
      );
    }
  }
  return lines.join("\n");
}

export function toMarkdown(data: ReportData): string {
  const findings = sortFindingsForReport(data.findings);
  const counts = countBySeverity(findings);
  const out: string[] = [];
  out.push(`# ${mdEscape(data.title)}`, "");
  out.push(`- **Website:** ${mdEscape(data.website.name)} (${mdEscape(data.website.origin)})`);
  if (data.scan) {
    out.push(
      `- **Scan:** ${data.scan.id} (${data.scan.kind}, ${data.scan.status}${
        data.scan.completedAt
          ? `, completed ${data.scan.completedAt.slice(0, 16).replace("T", " ")} UTC`
          : ""
      })`,
    );
    if (data.scan.pagesTested !== null) out.push(`- **Pages tested:** ${data.scan.pagesTested}`);
  }
  out.push(`- **Generated:** ${data.generatedAt.slice(0, 16).replace("T", " ")} UTC`);
  out.push(`- **Findings:** ${findings.length}`, "");
  out.push("| Severity | Count |", "| --- | --- |");
  for (const s of SEVERITIES) out.push(`| ${SEVERITY_LABEL[s]} | ${counts[s]} |`);
  out.push("", `> ${REPORT_DISCLAIMER}`, "");
  if (findings.length === 0) out.push("No findings match this report.", "");
  out.push("## Findings", "");
  findings.forEach((f, i) => out.push(findingSection(f, i + 1), ""));
  if (data.includeDisclosureGuidance) {
    out.push("## Responsible disclosure", "");
    for (const line of DISCLOSURE_GUIDANCE) out.push(`- ${line}`);
    out.push("");
  }
  return out.join("\n");
}
