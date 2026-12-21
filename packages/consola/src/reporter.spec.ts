import { createConsola } from 'consola';
import type { ConsolaInstance, ConsolaOptions } from 'consola';
import { http, HttpResponse } from 'msw/http';
import { setupServer } from 'msw/node';

import { LocalsinkReporter } from './index.ts';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

// Runs real consola calls and returns the logs that were sent, in any order
async function sent(
  run: (consola: ConsolaInstance) => void,
  options?: Partial<ConsolaOptions>,
): Promise<unknown[]> {
  const received: unknown[] = [];
  server.use(
    http.post('http://localhost/api/logs', async ({ request }) => {
      received.push(await request.json());
      return HttpResponse.json({});
    }),
  );
  const reporter = new LocalsinkReporter({
    serviceName: 'test-service',
    url: 'http://localhost',
  });
  // consola only logs warnings and errors by default when it detects a test
  run(createConsola({ level: 3, ...options, reporters: [reporter] }));
  await reporter.flush();
  return received;
}

describe('LocalsinkReporter', () => {
  it('sends a log', async () => {
    const before = Date.now();
    const [log] = await sent((consola) => consola.info('hello'));
    expect(log).toEqual({
      service_name: 'test-service',
      timestamp: expect.any(Number),
      level: 'info',
      message: 'hello',
      trace_id: null,
      span_id: null,
      logger: null,
      error: null,
      attributes: null,
    });
    expect(log).toHaveProperty(
      'timestamp',
      expect.toSatisfy((ms: number) => ms >= before),
    );
  });

  it('uses the log type as the level', async () => {
    const logs = await sent((consola) => {
      consola.success('built');
      consola.fail('broken');
      consola.fatal('crashed');
    });
    expect(logs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ level: 'success', message: 'built' }),
        expect.objectContaining({ level: 'fail', message: 'broken' }),
        expect.objectContaining({ level: 'fatal', message: 'crashed' }),
      ]),
    );
  });

  it('uses nested tags as the logger', async () => {
    const logs = await sent((consola) =>
      consola.withTag('db').withTag('pool').info('ready'),
    );
    expect(logs).toMatchObject([{ logger: 'db:pool' }]);
  });

  it('formats arguments and sends objects as attributes', async () => {
    const logs = await sent((consola) =>
      consola.info('user %s logged in', 'ada', { id: 1 }, { plan: 'pro' }),
    );
    expect(logs).toMatchObject([
      {
        message: expect.stringContaining('user ada logged in'),
        attributes: { id: 1, plan: 'pro' },
      },
    ]);
  });

  it('sends the extra fields of a log object and of withDefaults', async () => {
    const defaults = { tag: 'http', requestId: 'r1' };
    const logs = await sent((consola) =>
      consola.withDefaults(defaults).warn({ message: 'slow', ms: 12 }),
    );
    expect(logs).toMatchObject([
      { message: 'slow', attributes: { requestId: 'r1', ms: 12 } },
    ]);
  });

  it('lifts trace and span ids', async () => {
    const logs = await sent((consola) => {
      consola.info('camel', { traceId: 'abc', spanId: 7 });
      consola.info({ message: 'snake', trace_id: 'abc', span_id: '7' });
    });
    const ids = { trace_id: 'abc', span_id: '7', attributes: null };
    expect(logs).toMatchObject([ids, ids]);
  });

  it.each([
    { args: [], message: 'boom' },
    { args: ['failed:'], message: 'failed: boom' },
  ])(
    'sends an error with the message "$message"',
    async ({ args, message }) => {
      const error = Object.assign(new TypeError('boom'), { code: 'E_DB' });
      const logs = await sent((consola) => consola.error.raw(...args, error));
      expect(logs).toMatchObject([
        {
          message,
          error: {
            type: 'TypeError',
            message: 'boom',
            stack: error.stack,
            code: 'E_DB',
          },
          attributes: null,
        },
      ]);
    },
  );

  it.each([
    // What body-parser 2.4 sets when it can't parse a JSON body
    ['entity.parse.failed', 'entity.parse.failed'],
    // The server only accepts a string
    [7, 'SyntaxError'],
  ])("sends an error's own type of %j as %j", async (type, expected) => {
    const error = Object.assign(new SyntaxError('Unexpected token'), { type });
    const logs = await sent((consola) => consola.error(error));
    expect(logs).toMatchObject([{ error: { type: expected } }]);
  });

  it('sends the causes of an error', async () => {
    const cause = new TypeError('middle', { cause: 'root' });
    const logs = await sent((consola) =>
      consola.error(new Error('outer', { cause })),
    );
    const stack = expect.stringMatching(
      /^Error: outer[^]*\ncaused by: TypeError: middle[^]*\ncaused by: root$/,
    );
    expect(logs).toMatchObject([{ error: { message: 'outer', stack } }]);
  });

  it('starts with the message when an error with a cause has no stack', async () => {
    const error = Object.assign(new Error('outer', { cause: 'root' }), {
      stack: undefined,
    });
    const logs = await sent((consola) => consola.error(error));
    expect(logs).toMatchObject([
      { error: { stack: 'outer\ncaused by: root' } },
    ]);
  });

  it.each([
    ['colors', '\u001B[36mhttp://localhost\u001B[39m'],
    [
      'links',
      '\u001B]8;;http://localhost\u0007http://localhost\u001B]8;;\u0007',
    ],
    ['cursor codes', '\u001B[2Khttp://localhost'],
  ])('removes terminal %s from the message', async (_, text) => {
    const logs = await sent((consola) => consola.info(`Local: ${text}`));
    expect(logs).toMatchObject([{ message: 'Local: http://localhost' }]);
  });

  it.each([
    { level: 3, count: 0 },
    { level: 4, count: 1 },
  ])('sends $count debug logs at level $level', async ({ level, count }) => {
    const logs = await sent((consola) => consola.debug('details'), { level });
    expect(logs).toHaveLength(count);
  });

  it('still sends a log with a circular reference', async () => {
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    const logs = await sent((consola) =>
      consola.info('hi', { circular, id: 1 }),
    );
    expect(logs).toMatchObject([{ attributes: { id: 1 } }]);
  });

  it('does not throw when a value cannot be read or the server is down', async () => {
    server.use(
      http.post('http://localhost/api/logs', () => HttpResponse.error()),
    );
    const reporter = new LocalsinkReporter({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const consola = createConsola({ level: 3, reporters: [reporter] });
    const unreadable = {
      get id() {
        throw new Error('nope');
      },
    };
    expect(() => {
      consola.info('hi', unreadable);
      consola.info('hi');
    }).not.toThrow();
    await expect(reporter.flush()).resolves.toBeUndefined();
  });

  it('throws when serviceName is empty', () => {
    expect(() => new LocalsinkReporter({ serviceName: '' })).toThrow(
      'Too small',
    );
  });
});
