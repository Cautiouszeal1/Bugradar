import { cn } from "@/lib/utils";

/** Radar mark: two range rings, a sweep and one detected blip. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn("size-7", className)} fill="none">
      <circle cx="16" cy="16" r="14" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.5" />
      <circle
        cx="16"
        cy="16"
        r="8.5"
        stroke="currentColor"
        strokeOpacity="0.55"
        strokeWidth="1.5"
      />
      <path d="M16 16 L16 2 A14 14 0 0 1 28.1 9 Z" fill="currentColor" fillOpacity="0.22" />
      <path d="M16 16 L28.1 9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="21.5" cy="7.8" r="2.2" fill="var(--color-critical)" />
      <circle cx="16" cy="16" r="1.8" fill="currentColor" />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 text-signal", className)}>
      <LogoMark />
      <span className="text-lg font-bold tracking-tight text-text">BugRadar</span>
    </span>
  );
}
