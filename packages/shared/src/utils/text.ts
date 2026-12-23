/** Cut a string to `max` characters, marking the cut with an ellipsis. */
export function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}

export function firstLine(value: string): string {
  const idx = value.search(/\r?\n/);
  return idx === -1 ? value : value.slice(0, idx);
}

/**
 * Normalize an error message so repeated occurrences group together:
 * URLs, hex IDs, UUIDs and numbers are replaced with placeholders.
 */
export function normalizeMessage(message: string): string {
  return truncate(
    firstLine(message)
      .replace(/\bhttps?:\/\/[^\s"'<>)]+/gi, "<url>")
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<uuid>")
      .replace(/\b0x[0-9a-f]+\b/gi, "<hex>")
      .replace(/\b[0-9a-f]{12,}\b/gi, "<hex>")
      .replace(/\d+(\.\d+)?/g, "<n>")
      .replace(/\s+/g, " ")
      .trim(),
    300,
  );
}

/** Pluralize a simple English noun. */
export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}
