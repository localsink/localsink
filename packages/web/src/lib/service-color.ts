export const PALETTE: readonly string[] = Array.from(
  { length: 6 },
  (_, index) => 'var(--ls-svc-' + String(index + 1) + ')',
);

// Stable across metadata refreshes, filters and tabs.
export function paletteIndex(name: string): number {
  let hash = 0;
  for (const char of name)
    hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return hash % PALETTE.length;
}
export function paletteColor(name: string): string {
  return PALETTE[paletteIndex(name)]!;
}
