import { NextResponse } from "next/server";

import { toCsv, toMarkdown, uuidSchema } from "@bugradar/shared";
import { toPdf } from "@bugradar/shared/server";

import { buildReportData } from "@/features/reports/report-data";
import { getUser } from "@/lib/auth";
import { getReport } from "@/lib/data";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const error = (code: string, message: string, status: number) =>
  NextResponse.json(
    { error: { code, message } },
    { status, headers: { "cache-control": "no-store" } },
  );

function fileStem(origin: string | undefined, createdAt: string): string {
  let host = "website";
  try {
    if (origin) host = new URL(origin).hostname;
  } catch {
    // keep the default
  }
  return `bugradar-${host.replace(/[^a-z0-9.-]/gi, "")}-${createdAt.slice(0, 10)}`;
}

/** Report download (PDF, CSV or Markdown). RLS limits it to the owner. */
export async function GET(request: Request, { params }: { params: Promise<{ reportId: string }> }) {
  const user = await getUser();
  if (!user) return error("UNAUTHENTICATED", "Sign in to continue.", 401);
  const { reportId } = await params;
  if (!uuidSchema.safeParse(reportId).success)
    return error("VALIDATION_ERROR", "Invalid report ID.", 400);
  const format = new URL(request.url).searchParams.get("format") ?? "pdf";
  if (!["pdf", "csv", "md", "txt"].includes(format))
    return error("VALIDATION_ERROR", "Format must be pdf, csv, md or txt.", 400);

  const report = await getReport(reportId);
  if (!report) return error("NOT_FOUND", "Report not found.", 404);
  const stem = fileStem(report.websites?.origin, report.created_at);
  const headers = (type: string, ext: string) => ({
    "content-type": type,
    "content-disposition": `attachment; filename="${stem}.${ext}"`,
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  });

  // A contact draft downloads as the plain text the user wrote.
  if (report.kind === "disclosure") {
    if (format !== "txt")
      return error("VALIDATION_ERROR", "Contact drafts download as plain text (format=txt).", 400);
    return new NextResponse(`${report.title}\n\n${report.body_markdown ?? ""}\n`, {
      headers: headers("text/plain; charset=utf-8", "txt"),
    });
  }
  if (format === "txt")
    return error("VALIDATION_ERROR", "Exports download as pdf, csv or md.", 400);

  try {
    const data = await buildReportData(report);
    if (format === "csv")
      return new NextResponse(toCsv(data), { headers: headers("text/csv; charset=utf-8", "csv") });
    if (format === "md")
      return new NextResponse(toMarkdown(data), {
        headers: headers("text/markdown; charset=utf-8", "md"),
      });
    const pdf = await toPdf(data);
    // A fresh ArrayBuffer-backed copy satisfies BodyInit under every lib/@types version.
    const body = new Uint8Array(pdf.byteLength);
    body.set(pdf);
    return new NextResponse(body, { headers: headers("application/pdf", "pdf") });
  } catch {
    return error("REPORT_FAILED", "The report couldn't be generated. Try again.", 500);
  }
}
