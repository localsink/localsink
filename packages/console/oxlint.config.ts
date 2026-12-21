import { defineConfig } from 'oxlint';

import baseConfig from '../../oxlint.config.ts';

export default defineConfig({
  extends: [baseConfig],
  overrides: [
    {
      // This package also runs in browsers
      files: ['src/**/*.ts'],
      excludeFiles: ['**/*.spec.ts'],
      rules: { 'import/no-nodejs-modules': 'error' },
    },
  ],
});
