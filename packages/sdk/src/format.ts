type Format = (...args: unknown[]) => string;

// Looked up at runtime, because importing node:util breaks browser bundles.
export const format: Format =
  globalThis.process?.getBuiltinModule?.('node:util')?.format ?? formatFallback;

/** Covers what `util.format` does for console calls, for browsers. */
export function formatFallback(...args: unknown[]): string {
  const [first, ...rest] = args;
  if (typeof first !== 'string' || rest.length === 0) {
    return args.map(stringify).join(' ');
  }

  const message = first.replace(/%[sdifjoOc%]/g, (specifier) => {
    if (specifier === '%%') return '%';
    if (rest.length === 0) return specifier;

    const value = rest.shift();
    switch (specifier) {
      case '%c': // CSS
        return '';
      case '%d':
      case '%f':
        return String(Number.parseFloat(String(value)));
      case '%i':
        return String(Number.parseInt(String(value), 10));
      default:
        return stringify(value);
    }
  });
  return [message, ...rest.map(stringify)].join(' ');
}

function stringify(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (typeof value !== 'object' || value === null) return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}
