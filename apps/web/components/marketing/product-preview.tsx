import { FindingCard } from "@/components/findings/finding-card";

/**
 * Hero preview built from the real dashboard components with sample data.
 * The evidence panel is a drawn stand-in for the screenshot the scanner
 * attaches to this kind of finding.
 */
export function ProductPreview() {
  return (
    <div className="relative">
      <RadarBackdrop />
      <div className="relative rounded-[var(--radius-panel)] border border-line-strong bg-ink-900/95 p-4 shadow-2xl shadow-black/50 sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-semibold text-text">
            Scan of <span className="font-mono text-muted">shop.example</span>
          </p>
          <span className="rounded-full border border-medium/50 px-2.5 py-0.5 text-xs font-semibold text-medium">
            Sample data
          </span>
        </div>
        <div className="mt-3">
          <div className="flex justify-between text-xs text-faint">
            <span>18 of 25 pages tested</span>
            <span>Responsive checks</span>
          </div>
          <div
            className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink-800"
            role="img"
            aria-label="Sample progress: 18 of 25 pages tested"
          >
            <div className="h-full w-[72%] rounded-full bg-signal-strong" />
          </div>
        </div>

        <FindingCard
          className="mt-4"
          finding={{
            title: "Page scrolls sideways at 375px, 390px",
            category: "responsive",
            severity: "medium",
            confidence: "confirmed",
            status: "open",
            url: "https://shop.example/pricing",
            detector: "horizontal-overflow",
            viewport: "375x812",
          }}
        />

        <div className="mt-4 grid gap-4 sm:grid-cols-[9.5rem_1fr]">
          <OverflowSketch />
          <div className="min-w-0 text-sm">
            <p className="font-semibold text-text">Evidence</p>
            <p className="mt-1 text-muted">
              Page is <span className="font-mono text-text">487px</span> wide in a{" "}
              <span className="font-mono text-text">375px</span> viewport.
            </p>
            <p className="mt-2 break-all font-mono text-xs text-faint">
              table.plans &gt; tr:nth-of-type(2)
            </p>
            <p className="mt-3 font-semibold text-text">Steps to reproduce</p>
            <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-muted">
              <li>Open /pricing at 375 × 812</li>
              <li>Scroll horizontally</li>
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}

function OverflowSketch() {
  return (
    <div
      className="relative mx-auto h-48 w-28 sm:mx-0"
      role="img"
      aria-label="Illustration: a pricing table extends past the right edge of a phone screen"
    >
      <div className="absolute inset-0 overflow-visible rounded-[14px] border-2 border-line-strong bg-ink-950 p-2">
        <div className="h-2 w-12 rounded bg-ink-700" />
        <div className="mt-2 h-1.5 w-16 rounded bg-ink-800" />
        <div className="mt-1 h-1.5 w-14 rounded bg-ink-800" />
        <div className="mt-3 grid w-[150%] grid-cols-3 gap-1">
          {Array.from({ length: 9 }, (_, i) => (
            <div key={i} className="h-5 rounded-sm bg-ink-700" />
          ))}
        </div>
        <div className="mt-3 h-1.5 w-16 rounded bg-ink-800" />
        <div className="mt-1 h-1.5 w-12 rounded bg-ink-800" />
      </div>
      <div
        aria-hidden
        className="absolute -top-1 -bottom-1 left-full border-l-2 border-dashed border-critical"
      />
      <span
        aria-hidden
        className="absolute top-[3.4rem] left-[calc(100%+6px)] rounded bg-critical px-1 font-mono text-[10px] font-bold text-ink-950"
      >
        +112px
      </span>
    </div>
  );
}

function RadarBackdrop() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute -inset-10 -z-0 hidden overflow-hidden rounded-full opacity-60 lg:block"
    >
      <svg viewBox="0 0 400 400" className="absolute inset-0 size-full text-signal/25">
        {[60, 110, 160, 200].map((r) => (
          <circle
            key={r}
            cx="200"
            cy="200"
            r={r}
            fill="none"
            stroke="currentColor"
            strokeWidth="1"
          />
        ))}
        <line x1="0" y1="200" x2="400" y2="200" stroke="currentColor" strokeWidth="1" />
        <line x1="200" y1="0" x2="200" y2="400" stroke="currentColor" strokeWidth="1" />
      </svg>
      <div
        className="absolute inset-0 animate-sweep rounded-full motion-reduce:animate-none"
        style={{
          background:
            "conic-gradient(from 0deg, transparent 0deg, transparent 300deg, color-mix(in oklab, var(--color-signal) 28%, transparent) 360deg)",
        }}
      />
    </div>
  );
}
