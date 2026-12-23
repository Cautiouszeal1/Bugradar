export default function Loading() {
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-4">
      <span className="sr-only">Loading</span>
      <div className="h-8 w-56 animate-pulse rounded-md bg-ink-850" />
      <div className="h-4 w-80 animate-pulse rounded bg-ink-850" />
      <div className="mt-8 h-64 animate-pulse rounded-[var(--radius-panel)] bg-ink-900" />
    </div>
  );
}
