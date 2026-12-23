import type { EvidenceRow } from "@/lib/data";
import { formatDateTime } from "@/lib/utils";

const KIND_LABEL: Record<string, string> = {
  screenshot: "Screenshot",
  console: "Console",
  network: "Network",
  http: "HTTP",
  dom: "Page structure",
  accessibility: "Accessibility",
  performance: "Performance",
  other: "Other",
};

/** Evidence is stored redacted; React escapes all text, so content from scanned sites can't inject markup. */
export function EvidenceList({ evidence }: { evidence: EvidenceRow[] }) {
  if (evidence.length === 0)
    return (
      <p className="px-5 py-8 text-center text-sm text-muted">
        No evidence was stored for this finding.
      </p>
    );
  const screenshots = evidence.filter((e) => e.kind === "screenshot" && e.signedUrl);
  const details = evidence.filter((e) => e.kind !== "screenshot");
  return (
    <div className="space-y-5 p-5">
      {screenshots.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {screenshots.slice(0, 4).map((shot) => (
            <figure
              key={shot.id}
              className="overflow-hidden rounded-[var(--radius-control)] border border-line bg-ink-950"
            >
              <a href={shot.signedUrl ?? undefined} target="_blank" rel="noopener noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL, not optimisable */}
                <img
                  src={shot.signedUrl ?? undefined}
                  alt={shot.summary}
                  loading="lazy"
                  className="max-h-80 w-full object-cover object-top"
                />
              </a>
              <figcaption className="border-t border-line px-3 py-2 text-xs text-faint">
                {shot.summary}, captured {formatDateTime(shot.created_at)}
              </figcaption>
            </figure>
          ))}
        </div>
      ) : null}
      {details.map((item) => (
        <div key={item.id} className="rounded-[var(--radius-control)] border border-line">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
            <span className="text-xs font-semibold text-muted">
              {KIND_LABEL[item.kind] ?? item.kind}
            </span>
            <span className="text-xs text-faint">{formatDateTime(item.created_at)}</span>
          </div>
          <p className="px-4 py-3 font-mono text-xs break-words whitespace-pre-wrap text-text">
            {item.summary}
          </p>
          {item.redacted_details ? (
            <details className="border-t border-line px-4 py-2">
              <summary className="cursor-pointer text-xs text-faint hover:text-text">
                Technical details
              </summary>
              <pre className="mt-2 max-h-96 overflow-auto rounded bg-ink-950 p-3 font-mono text-xs leading-5 whitespace-pre-wrap text-muted">
                {JSON.stringify(item.redacted_details, null, 2).slice(0, 12_000)}
              </pre>
            </details>
          ) : null}
        </div>
      ))}
    </div>
  );
}
