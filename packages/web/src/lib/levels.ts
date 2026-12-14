import { PALETTE, paletteIndex } from './service-color.ts';
// Levels are free-form (z.string(), stored raw on the server, surfaced via
// meta.levels). We recognize common severity synonyms across ecosystems and
// snap them onto the canonical palette; anything unrecognized is colored
// dynamically from a palette slot, exactly like services. The displayed label
// is ALWAYS the raw level string — never normalized.

export type Severity = 'trace' | 'debug' | 'info' | 'warn' | 'error';

// Higher = more severe; orders the severity facet list.
export const SEVERITY_RANK: Record<Severity, number> = {
  trace: 0,
  debug: 1,
  info: 2,
  warn: 3,
  error: 4,
};

// Common level names → canonical severity (pino, winston npm + syslog, console).
const SYNONYMS: Record<string, Severity> = {
  trace: 'trace',
  silly: 'trace',
  debug: 'debug',
  fine: 'debug',
  verbose: 'debug',
  log: 'info',
  info: 'info',
  information: 'info',
  notice: 'info',
  warn: 'warn',
  warning: 'warn',
  error: 'error',
  err: 'error',
  fatal: 'error',
  crit: 'error',
  critical: 'error',
  alert: 'error',
  emerg: 'error',
  emergency: 'error',
  panic: 'error',
};

// Canonical severity for a raw level, or null when unrecognized.
export function matchSeverity(level: string): Severity | null {
  const key = level.toLowerCase();
  return Object.hasOwn(SYNONYMS, key) ? (SYNONYMS[key] ?? null) : null;
}

export type LevelStyle = {
  color: string; // foreground (text + detail accent)
  background: string; // chip background
  rank: number; // facet ordering; unrecognized sort last (-1)
};

function canonical(severity: Severity): LevelStyle {
  return {
    color: `var(--ls-${severity})`,
    background: `var(--ls-${severity}-bg)`,
    rank: SEVERITY_RANK[severity],
  };
}

// Bound the cache even when every event uses a different custom level.
const canonicalStyles: Record<Severity, LevelStyle> = {
  trace: canonical('trace'),
  debug: canonical('debug'),
  info: canonical('info'),
  warn: canonical('warn'),
  error: canonical('error'),
};
const customStyles = PALETTE.map((color) => ({
  color,
  background: `color-mix(in oklch, ${color}, transparent 88%)`,
  rank: -1,
}));

export function levelStyleFor(level: string): LevelStyle {
  const severity = matchSeverity(level);
  return severity === null
    ? customStyles[paletteIndex(level)]!
    : canonicalStyles[severity];
}
