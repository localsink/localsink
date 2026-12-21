import { defineProject, mergeConfig } from 'vitest/config';

import configShared, { INTEGRATION_GLOB } from '../../vitest.shared.ts';

export default mergeConfig(
  configShared,
  defineProject({
    test: {
      name: 'consola-integration',
      include: INTEGRATION_GLOB,
    },
  }),
);
