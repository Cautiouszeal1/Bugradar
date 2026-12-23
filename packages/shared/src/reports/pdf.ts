import { PDFDocument, type PDFFont, type PDFPage, StandardFonts, rgb } from "pdf-lib";

import { SEVERITIES, type Severity } from "../types/domain";
import {
  CATEGORY_LABEL,
  CONFIDENCE_LABEL,
  SEVERITY_LABEL,
  STATUS_LABEL,
  verificationStateLabel,
} from "../utils/labels";
import {
  DISCLOSURE_GUIDANCE,
  REPORT_DISCLAIMER,
  type ReportData,
  countBySeverity,
  sortFindingsForReport,
} from "./types";

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 54;
const INK = rgb(0.09, 0.12, 0.2);
const MUTED = rgb(0.38, 0.43, 0.52);
const RULE = rgb(0.85, 0.87, 0.91);

const SEVERITY_COLOR: Record<Severity, ReturnType<typeof rgb>> = {
  critical: rgb(0.78, 0.12, 0.16),
  high: rgb(0.85, 0.3, 0.06),
  medium: rgb(0.7, 0.47, 0.05),
  low: rgb(0.15, 0.39, 0.85),
  info: rgb(0.39, 0.45, 0.55),
};

// Characters outside Latin-1 that WinAnsi (the standard PDF fonts) can encode.
const WIN_ANSI_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");

/** Standard PDF fonts only cover WinAnsi; replace anything else. */
export function toWinAnsi(text: string): string {
  let out = "";
  for (const ch of text.replace(/\t/g, "  ").replace(/[\u2192\u21d2]/g, "->")) {
    const code = ch.codePointAt(0) ?? 63;
    if (
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa0 && code <= 0xff) ||
      WIN_ANSI_EXTRA.has(ch)
    ) {
      out += ch;
    } else if (ch === "\n") {
      out += "\n";
    } else {
      out += "?";
    }
  }
  return out;
}

class Writer {
  private page!: PDFPage;
  private y = 0;
  readonly pages: PDFPage[] = [];

  constructor(
    private readonly doc: PDFDocument,
    readonly fonts: { regular: PDFFont; bold: PDFFont; mono: PDFFont },
  ) {
    this.newPage();
  }

  private get width() {
    return A4[0] - MARGIN * 2;
  }

  newPage() {
    this.page = this.doc.addPage(A4);
    this.pages.push(this.page);
    this.y = A4[1] - MARGIN;
  }

  ensure(height: number) {
    if (this.y - height < MARGIN + 24) this.newPage();
  }

  space(amount: number) {
    this.y -= amount;
  }

  private wrap(text: string, font: PDFFont, size: number, width: number): string[] {
    const lines: string[] = [];
    for (const paragraph of toWinAnsi(text).split("\n")) {
      let line = "";
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        // Break words longer than the line (long URLs, stack frames).
        let rest = word;
        while (font.widthOfTextAtSize(rest, size) > width) {
          let cut = rest.length;
          while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > width) cut--;
          if (line) {
            lines.push(line);
            line = "";
          }
          lines.push(rest.slice(0, cut));
          rest = rest.slice(cut);
        }
        const candidate = line ? `${line} ${rest}` : rest;
        if (font.widthOfTextAtSize(candidate, size) <= width) line = candidate;
        else {
          if (line) lines.push(line);
          line = rest;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  text(
    text: string,
    opts: {
      font?: PDFFont;
      size?: number;
      color?: ReturnType<typeof rgb>;
      indent?: number;
      gap?: number;
    } = {},
  ) {
    const font = opts.font ?? this.fonts.regular;
    const size = opts.size ?? 10;
    const indent = opts.indent ?? 0;
    const leading = size * 1.4;
    for (const line of this.wrap(text, font, size, this.width - indent)) {
      this.ensure(leading);
      this.page.drawText(line, {
        x: MARGIN + indent,
        y: this.y - size,
        size,
        font,
        color: opts.color ?? INK,
      });
      this.y -= leading;
    }
    this.y -= opts.gap ?? 4;
  }

  field(label: string, value: string) {
    const size = 9;
    const labelWidth = 92;
    const lines = this.wrap(value, this.fonts.regular, size, this.width - labelWidth);
    this.ensure(size * 1.4 * Math.min(lines.length, 3));
    this.page.drawText(toWinAnsi(label), {
      x: MARGIN,
      y: this.y - size,
      size,
      font: this.fonts.bold,
      color: MUTED,
    });
    for (const line of lines) {
      this.ensure(size * 1.4);
      this.page.drawText(line, {
        x: MARGIN + labelWidth,
        y: this.y - size,
        size,
        font: this.fonts.regular,
        color: INK,
      });
      this.y -= size * 1.4;
    }
  }

  rule() {
    this.ensure(10);
    this.page.drawLine({
      start: { x: MARGIN, y: this.y - 4 },
      end: { x: A4[0] - MARGIN, y: this.y - 4 },
      thickness: 0.6,
      color: RULE,
    });
    this.y -= 12;
  }

  severityTag(severity: Severity) {
    this.ensure(18);
    const label = SEVERITY_LABEL[severity];
    const width = this.fonts.bold.widthOfTextAtSize(label, 8) + 10;
    this.page.drawRectangle({
      x: MARGIN,
      y: this.y - 13,
      width,
      height: 13,
      color: SEVERITY_COLOR[severity],
    });
    this.page.drawText(label, {
      x: MARGIN + 5,
      y: this.y - 9.5,
      size: 8,
      font: this.fonts.bold,
      color: rgb(1, 1, 1),
    });
    this.y -= 18;
  }
}

export async function toPdf(data: ReportData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(toWinAnsi(data.title));
  doc.setCreator("BugRadar");
  doc.setProducer("BugRadar");
  doc.setCreationDate(new Date(data.generatedAt));

  const fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    mono: await doc.embedFont(StandardFonts.Courier),
  };
  const w = new Writer(doc, fonts);
  const findings = sortFindingsForReport(data.findings);
  const counts = countBySeverity(findings);

  w.text(data.title, { font: fonts.bold, size: 20, gap: 8 });
  w.field("Website", `${data.website.name} (${data.website.origin})`);
  if (data.scan) {
    w.field("Scan", `${data.scan.id} (${data.scan.kind}, ${data.scan.status})`);
    if (data.scan.completedAt)
      w.field("Completed", `${data.scan.completedAt.slice(0, 16).replace("T", " ")} UTC`);
    if (data.scan.pagesTested !== null) w.field("Pages tested", String(data.scan.pagesTested));
  }
  w.field("Generated", `${data.generatedAt.slice(0, 16).replace("T", " ")} UTC`);
  w.field(
    "Findings",
    `${findings.length} total: ${SEVERITIES.map((s) => `${counts[s]} ${SEVERITY_LABEL[s].toLowerCase()}`).join(", ")}`,
  );
  w.space(6);
  w.text(REPORT_DISCLAIMER, { size: 8.5, color: MUTED, gap: 10 });
  w.rule();

  if (findings.length === 0) w.text("No findings match this report.");

  findings.forEach((f, i) => {
    w.ensure(90);
    w.severityTag(f.severity);
    w.text(`${i + 1}. ${f.title}`, { font: fonts.bold, size: 12, gap: 6 });
    w.field("Category", CATEGORY_LABEL[f.category]);
    w.field("Confidence", CONFIDENCE_LABEL[f.confidence]);
    w.field("Status", `${STATUS_LABEL[f.status]} (${verificationStateLabel(f.status)})`);
    w.field("Affected URL", f.url);
    if (f.browser || f.viewport)
      w.field("Browser", [f.browser, f.viewport].filter(Boolean).join(", "));
    w.field("First seen", `${f.firstSeenAt.slice(0, 16).replace("T", " ")} UTC`);
    w.field("Last seen", `${f.lastSeenAt.slice(0, 16).replace("T", " ")} UTC`);
    w.space(4);
    w.text(f.description, { size: 9.5 });
    if (f.reproductionSteps.length > 0) {
      w.text("Steps to reproduce", { font: fonts.bold, size: 9.5, gap: 2 });
      f.reproductionSteps.forEach((step, n) =>
        w.text(`${n + 1}. ${step}`, { size: 9.5, indent: 10, gap: 1 }),
      );
      w.space(3);
    }
    if (f.expected) w.text(`Expected: ${f.expected}`, { size: 9.5 });
    if (f.actual) w.text(`Actual: ${f.actual}`, { size: 9.5 });
    if (f.remediation) {
      w.text("Suggested remediation", { font: fonts.bold, size: 9.5, gap: 2 });
      w.text(f.remediation, { size: 9.5 });
    }
    if (f.evidence.length > 0) {
      w.text("Evidence", { font: fonts.bold, size: 9.5, gap: 2 });
      for (const e of f.evidence)
        w.text(`${e.kind}: ${e.summary}`, { font: fonts.mono, size: 8, indent: 10, gap: 1 });
    }
    w.space(4);
    w.rule();
  });

  if (data.includeDisclosureGuidance) {
    w.ensure(120);
    w.text("Responsible disclosure", { font: fonts.bold, size: 13, gap: 6 });
    for (const line of DISCLOSURE_GUIDANCE) w.text(`• ${line}`, { size: 9.5, indent: 6, gap: 2 });
  }

  const total = w.pages.length;
  w.pages.forEach((page, index) => {
    const label = `BugRadar report, page ${index + 1} of ${total}`;
    page.drawText(label, {
      x: MARGIN,
      y: MARGIN - 20,
      size: 8,
      font: fonts.regular,
      color: MUTED,
    });
  });

  return doc.save();
}
