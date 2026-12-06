import { readFileSync } from 'node:fs';
import { findPackageJSON } from 'node:module';

import { z } from 'zod';

const manifestSchema = z.object({ version: z.string() });

/**
 * This package's version, from the nearest manifest above this module — the
 * same file whether it runs from `src/` or from the bundle in `dist/`.
 */
export function readVersion(): string {
  try {
    const path = findPackageJSON(import.meta.url);
    if (path === undefined) return 'unknown';
    const manifest: unknown = JSON.parse(readFileSync(path, 'utf8'));
    return manifestSchema.parse(manifest).version;
  } catch {
    return 'unknown';
  }
}
