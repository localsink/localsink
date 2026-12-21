import { createConsola } from 'consola';

import { startTestServer } from '@localsink/test-harness';

import { LocalsinkReporter } from './index.ts';

describe('@localsink/consola → server → DB', () => {
  it('persists a consola log and makes its fields searchable', async () => {
    const { url, db } = await startTestServer();
    const reporter = new LocalsinkReporter({
      serviceName: 'test-service',
      url,
    });
    const consola = createConsola({ reporters: [reporter] }).withTag('billing');

    consola.error('charge failed', new TypeError('kaboom'), { userId: 7 });
    await reporter.flush();

    await vi.waitFor(async () => {
      const { data } = await db.findLogs({ limit: 50 });
      expect(data).toMatchObject([
        {
          service_name: 'test-service',
          level: 'error',
          message: expect.stringContaining('charge failed kaboom'),
          logger: 'billing',
          error: { type: 'TypeError', message: 'kaboom' },
          attributes: { userId: 7 },
        },
      ]);
    });
    for (const q of ['kaboom', 'userId']) {
      const { data } = await db.findLogs({ limit: 50, q });
      expect(data, `expected hit for q=${q}`).toHaveLength(1);
    }
  });
});
