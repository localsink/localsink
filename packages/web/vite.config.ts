import path from 'node:path';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defaultClientConditions, defineConfig } from 'vite';

import { checkBrowserChunk } from '../../scripts/src/check-browser-chunk.ts';
import { DEFAULT_THEME, THEME_STORAGE_KEY } from './src/lib/theme.ts';

// In prod the SPA is served by localsink itself, so /api is same-origin. In dev
// the SPA runs on Vite while the server runs separately (default :3000), so we
// proxy the API + MCP paths to it — same-origin from the browser's view, no
// CORS. Override the target with VITE_API_TARGET if the server uses another port.
const API_TARGET = process.env['VITE_API_TARGET'] ?? 'http://localhost:3000';

// index.html's pre-paint theme script reads the same constants as the React
// theme provider.
function themeConstants(): Plugin {
  return {
    name: 'localsink:theme-constants',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) =>
        html
          .replaceAll('%THEME_STORAGE_KEY%', THEME_STORAGE_KEY)
          .replaceAll('%DEFAULT_THEME%', DEFAULT_THEME),
    },
  };
}

export default defineConfig({
  plugins: [
    themeConstants(),
    tailwindcss(),
    react({ compiler: true }),
    {
      name: 'check-browser-bundle',
      apply: 'build',
      generateBundle(_, bundle) {
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk') continue;
          const problem = checkBrowserChunk(
            chunk.code,
            Object.keys(chunk.modules),
          );
          if (problem) this.error(chunk.fileName + ': ' + problem);
        }
      },
    },
  ],
  // vitest.config.ts merges this whole config so tests share the exact build
  // pipeline. The proxy stays out of test runs: MSW serves /api in-page there,
  // and proxying its bypassed teardown polls at a dead :3000 just logs
  // connection errors.
  ...(process.env['VITEST']
    ? {}
    : {
        server: {
          proxy: {
            '/api': API_TARGET,
            '/mcp': API_TARGET,
          },
        },
      }),
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
    conditions: ['@localsink/source', ...defaultClientConditions],
  },
});
