// Single source for the theme constants. index.html's pre-paint script reads
// the same values: vite.config.ts substitutes them into the HTML at build time.
export type Theme = 'dark' | 'light' | 'system';

export const DEFAULT_THEME: Theme = 'dark';

// The historical key, kept so existing saved preferences survive.
export const THEME_STORAGE_KEY = 'vite-ui-theme';

export function isTheme(value: unknown): value is Theme {
  return value === 'dark' || value === 'light' || value === 'system';
}
