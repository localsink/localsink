import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { startTestServer } from '@localsink/test-harness';

import { LocalsinkLogger } from './index.ts';

class AppModule {}

describe('@localsink/nestjs → server → DB', () => {
  it('persists logs from a Nest app, including its startup logs', async () => {
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const { url, db } = await startTestServer();
    const logger = new LocalsinkLogger({ serviceName: 'test-service', url });

    const app = await NestFactory.createApplicationContext(
      { module: AppModule },
      { logger },
    );
    new Logger('CatsService').error('adoption failed', new TypeError('boom'), {
      catId: 7,
      traceId: 'trace-abc',
    });
    await app.close();
    await logger.flush();

    const startup = await db.findLogs({ limit: 50, logger: 'NestFactory' });
    expect(startup.data.map((row) => row.message)).toContain(
      'Starting Nest application...',
    );

    const { data } = await db.findLogs({ limit: 50, q: 'catId' });
    expect(data).toEqual([
      {
        id: expect.any(Number),
        service_name: 'test-service',
        timestamp: expect.any(Number),
        level: 'error',
        message: 'adoption failed',
        trace_id: 'trace-abc',
        span_id: null,
        logger: 'CatsService',
        error: expect.objectContaining({ type: 'TypeError', message: 'boom' }),
        attributes: { catId: 7 },
      },
    ]);
  });
});
