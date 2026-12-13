export function formatValue(value: unknown, quoteStrings = false): string {
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') return quoteStrings ? `"${value}"` : value;
  // JSON.stringify returns undefined for functions/symbols; keep the string
  // contract intact so the chip never renders a bare undefined.
  return JSON.stringify(value) ?? 'undefined';
}
