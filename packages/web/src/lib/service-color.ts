const PALETTE_SIZE = 6;

// Stable across metadata refreshes, filters and tabs.
export function paletteColor(name: string): string {
  let hash = 0;
  for (const char of name)
    hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return `var(--ls-svc-${String((hash % PALETTE_SIZE) + 1)})`;
}
