import {
  CATEGORY_LABEL,
  CONFIDENCE_LABEL,
  SEVERITY_LABEL,
  STATUS_LABEL,
  verificationStateLabel,
} from "../utils/labels";
import { type ReportData, sortFindingsForReport } from "./types";

const HEADER = [
  "Finding ID",
  "Title",
  "Category",
  "Severity",
  "Confidence",
  "Status",
  "Verification",
  "Affected URL",
  "Detector",
  "Browser",
  "Viewport",
  "First seen",
  "Last seen",
  "Description",
  "Reproduction steps",
  "Expected",
  "Actual",
  "Suggested remediation",
  "Evidence",
];

/**
 * Escape one CSV cell. Values that a spreadsheet would treat as a formula
 * (= + - @ tab CR) are prefixed with an apostrophe: findings contain text
 * taken from scanned websites, so this blocks CSV formula injection.
 */
export function csvCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(data: ReportData): string {
  const rows = [HEADER];
  for (const f of sortFindingsForReport(data.findings)) {
    rows.push([
      f.id,
      f.title,
      CATEGORY_LABEL[f.category],
      SEVERITY_LABEL[f.severity],
      CONFIDENCE_LABEL[f.confidence],
      STATUS_LABEL[f.status],
      verificationStateLabel(f.status),
      f.url,
      f.detector,
      f.browser ?? "",
      f.viewport ?? "",
      f.firstSeenAt,
      f.lastSeenAt,
      f.description,
      f.reproductionSteps.map((step, i) => `${i + 1}. ${step}`).join(" | "),
      f.expected ?? "",
      f.actual ?? "",
      f.remediation ?? "",
      f.evidence.map((e) => `${e.kind}: ${e.summary}`).join(" | "),
    ]);
  }
  // BOM so Excel opens UTF-8 correctly; CRLF per RFC 4180.
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
