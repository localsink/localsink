import { http, HttpResponse } from 'msw/http';
import { setupServer } from 'msw/node';
import winston from 'winston';

import { LocalsinkTransport } from './index.ts';

function closeTransport(transport: LocalsinkTransport): Promise<void> {
  return new Promise<void>((resolve) => {
    transport.once('finish', resolve);
    transport.close();
  });
}

function errorWithCauses(): Error {
  const cause = new TypeError('middle', { cause: 'root' });
  return new Error('outer', { cause });
}

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('@localsink/winston transport', () => {
  it('sends a log emitted via winston to the mock server', async () => {
    const { promise: received, resolve } = Promise.withResolvers<unknown>();
    server.use(
      http.post('http://localhost/api/logs', async ({ request }) => {
        resolve(await request.json());
        return HttpResponse.json({});
      }),
    );
    const transport = new LocalsinkTransport({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const logger = winston.createLogger({ transports: [transport] });

    logger.info('hello world');

    await expect(received).resolves.toMatchObject({
      service_name: 'test-service',
      level: 'info',
      message: 'hello world',
    });
  });

  it('sends logs whose fields have unexpected types', async () => {
    const { promise: received, resolve } = Promise.withResolvers<unknown>();
    server.use(
      http.post('http://localhost/api/logs', async ({ request }) => {
        resolve(await request.json());
        return HttpResponse.json({});
      }),
    );
    const transport = new LocalsinkTransport({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const logger = winston.createLogger({ transports: [transport] });
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;

    logger.error('failed', { error: 'db down', traceId: 123, circular, id: 1 });

    await expect(received).resolves.toMatchObject({
      message: 'failed',
      error: { message: 'db down' },
      trace_id: '123',
      attributes: { id: 1 },
    });
  });

  it.each([
    ['json', winston.format.json()],
    ['errors', winston.format.errors({ stack: true })],
  ])('keeps the stack of logged errors with format.%s', async (_, format) => {
    const received: unknown[] = [];
    server.use(
      http.post('http://localhost/api/logs', async ({ request }) => {
        received.push(await request.json());
        return HttpResponse.json({});
      }),
    );
    const transport = new LocalsinkTransport({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const logger = winston.createLogger({ format, transports: [transport] });

    logger.error(new TypeError('boom'));
    logger.error('failed', new TypeError('boom'));
    await closeTransport(transport);

    const error = expect.objectContaining({
      stack: expect.stringContaining('TypeError: boom'),
    });
    expect(received).toHaveLength(2);
    expect(received).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ message: 'boom', error }),
        expect.objectContaining({ message: 'failed boom', error }),
      ]),
    );
  });

  it.each([
    ['json', winston.format.json()],
    ['errors', winston.format.errors({ stack: true, cause: true })],
  ])('sends the causes of an error with format.%s', async (_, format) => {
    const received: unknown[] = [];
    server.use(
      http.post('http://localhost/api/logs', async ({ request }) => {
        received.push(await request.json());
        return HttpResponse.json({});
      }),
    );
    const transport = new LocalsinkTransport({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const logger = winston.createLogger({ format, transports: [transport] });
    logger.error(errorWithCauses());
    logger.error('failed', errorWithCauses());
    logger.error('failed', { err: errorWithCauses() });
    await closeTransport(transport);

    const log = expect.objectContaining({
      error: expect.objectContaining({
        stack: expect.stringMatching(
          /^Error: outer[^]*\ncaused by: TypeError: middle[^]*\ncaused by: root$/,
        ),
      }),
      attributes: null,
    });
    expect(received).toEqual([log, log, log]);
  });

  it.each([
    ['timestamp', { timestamp: Object.create(null) }],
    [
      'error',
      {
        err: {
          get code() {
            throw new Error('nope');
          },
        },
      },
    ],
  ])('does not throw when the %s cannot be read', (_, meta) => {
    const transport = new LocalsinkTransport({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    // winston's default JSON format reads every value itself
    const format = winston.format((info) => info)();
    const logger = winston.createLogger({ format, transports: [transport] });
    expect(() => logger.error('failed', meta)).not.toThrow();
  });

  it('does not throw when pointed at a port with nothing listening', async () => {
    server.use(
      http.post('http://localhost/api/logs', () => HttpResponse.error()),
    );
    const transport = new LocalsinkTransport({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const logger = winston.createLogger({ transports: [transport] });
    expect(() => logger.info('test')).not.toThrow();
    await closeTransport(transport);
  });

  it('does not throw when the mock server returns 500', async () => {
    server.use(
      http.post(
        'http://localhost/api/logs',
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    const transport = new LocalsinkTransport({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const logger = winston.createLogger({ transports: [transport] });
    expect(() => logger.info('test')).not.toThrow();
    await closeTransport(transport);
  });

  it('silently drops records that fail schema validation and continues processing', async () => {
    const { promise: received, resolve } = Promise.withResolvers<unknown>();
    server.use(
      http.post('http://localhost/api/logs', async ({ request }) => {
        resolve(await request.json());
        return HttpResponse.json({});
      }),
    );
    const transport = new LocalsinkTransport({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const logger = winston.createLogger({ transports: [transport] });

    transport.log({ level: 42, message: 123 }, () => undefined);
    logger.info('still alive');

    await expect(received).resolves.toMatchObject({ message: 'still alive' });
  });

  it('emits finish after close() drains in-flight logs', async () => {
    let received: unknown;
    server.use(
      http.post('http://localhost/api/logs', async ({ request }) => {
        received = await request.json();
        return HttpResponse.json({});
      }),
    );
    const transport = new LocalsinkTransport({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const logger = winston.createLogger({ transports: [transport] });

    logger.info('before close');

    const finished = new Promise<void>((resolve) => {
      transport.once('finish', resolve);
    });

    transport.close();
    await finished;

    expect(received).toMatchObject({ message: 'before close' });
  });
});
