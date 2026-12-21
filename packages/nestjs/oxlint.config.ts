import { defineConfig } from 'oxlint';

import baseConfig from '../../oxlint.config.ts';

export default defineConfig({
  extends: [baseConfig],
  overrides: [
    {
      files: ['**/*.spec.ts'],
      rules: {
        // Nest modules are empty classes
        'typescript/no-extraneous-class': 'off',
        // False positive on Nest's application options; remove once fixed:
        // https://github.com/typescript-eslint/typescript-eslint/issues/13234
        'typescript/no-unsafe-class-instance-assignment': 'off',
      },
    },
  ],
});
