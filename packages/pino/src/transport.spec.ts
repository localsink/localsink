import { http, HttpResponse } from 'msw/http';
import { setupServer } from 'msw/node';
import pino from 'pino';

import buildTransport from './transport.ts';

function endTransport(stream: NodeJS.WritableStream): Promise<void> {
  return new Promise<void>((resolve) => {
    stream.once('close', resolve);
    stream.end();
  });
}

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('@localsink/pino transport', () => {
  it('sends a log emitted via pino to the mock server', async () => {
    const { promise: received, resolve } = Promise.withResolvers<unknown>();
    server.use(
      http.post('http://localhost/api/logs', async ({ request }) => {
        resolve(await request.json());
        return HttpResponse.json({});
      }),
    );
    const transport = buildTransport({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const logger = pino(transport);
    try {
      logger.info('hello world');
      await expect(received).resolves.toMatchObject({
        service_name: 'test-service',
        level: 'info',
        message: 'hello world',
      });
    } finally {
      await endTransport(transport);
    }
  });

  it('sends logs whose fields have unexpected types', async () => {
    const { promise: received, resolve } = Promise.withResolvers<unknown>();
    server.use(
      http.post('http://localhost/api/logs', async ({ request }) => {
        resolve(await request.json());
        return HttpResponse.json({});
      }),
    );
    const transport = buildTransport({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const logger = pino(
      { timestamp: pino.stdTimeFunctions.isoTime },
      transport,
    );
    try {
      logger.error({ error: 'db down', traceId: 123 }, 'failed');
      await expect(received).resolves.toMatchObject({
        timestamp: expect.any(Number),
        message: 'failed',
        error: { message: 'db down' },
        trace_id: '123',
      });
    } finally {
      await endTransport(transport);
    }
  });

  it('does not throw when pointed at a port with nothing listening', async () => {
    server.use(
      http.post('http://localhost/api/logs', () => HttpResponse.error()),
    );
    const transport = buildTransport({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const logger = pino(transport);
    try {
      expect(() => logger.info('test')).not.toThrow();
    } finally {
      await endTransport(transport);
    }
  });

  it('does not throw when the mock server returns 500', async () => {
    server.use(
      http.post(
        'http://localhost/api/logs',
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    const transport = buildTransport({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const logger = pino(transport);
    try {
      expect(() => logger.info('test')).not.toThrow();
    } finally {
      await endTransport(transport);
    }
  });

  it('silently drops records that fail schema validation and continues processing', async () => {
    const { promise: received, resolve } = Promise.withResolvers<unknown>();
    server.use(
      http.post('http://localhost/api/logs', async ({ request }) => {
        resolve(await request.json());
        return HttpResponse.json({});
      }),
    );
    const transport = buildTransport({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const logger = pino(transport);
    try {
      transport.write(
        JSON.stringify({ time: Date.now(), msg: 'bad record' }) + '\n',
      );
      logger.info('still alive');
      await expect(received).resolves.toMatchObject({ message: 'still alive' });
    } finally {
      await endTransport(transport);
    }
  });

  it('drains in-flight POSTs on close (no log loss at shutdown)', async () => {
    // Server holds responses for ~50ms so multiple logs are in-flight when
    // we end the transport. Without the pending drain, the close would
    // resolve before the POSTs land and we'd see < 5 bodies.
    const received: unknown[] = [];
    server.use(
      http.post('http://localhost/api/logs', async ({ request }) => {
        const body = await request.json();
        await new Promise((r) => setTimeout(r, 50));
        received.push(body);
        return HttpResponse.json({});
      }),
    );
    const transport = buildTransport({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const logger = pino(transport);
    for (let i = 0; i < 5; i++) logger.info({ idx: i }, `msg-${String(i)}`);
    await endTransport(transport);
    expect(received).toHaveLength(5);
  });
});
