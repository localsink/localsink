import { http, HttpResponse } from 'msw/http';
import { setupServer } from 'msw/node';

import { LocalsinkLogger } from './index.ts';
import type { LocalsinkLoggerOptions } from './index.ts';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

/** Runs `emit` with a logger and returns the payloads it sent. */
async function capture(
  emit: (logger: LocalsinkLogger) => void,
  options: Partial<LocalsinkLoggerOptions> = {},
): Promise<unknown[]> {
  const received: unknown[] = [];
  server.use(
    http.post('http://localhost/api/logs', async ({ request }) => {
      received.push(await request.json());
      return HttpResponse.json({});
    }),
  );
  const logger = new LocalsinkLogger({
    serviceName: 'test-service',
    url: 'http://localhost',
    ...options,
  });
  emit(logger);
  await logger.flush();
  return received;
}

describe('LocalsinkLogger', () => {
  it.each([{ json: true }, { json: false }])(
    'prints and sends the same log with %o',
    async (options) => {
      const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
      const received = await capture((logger) => {
        logger.warn('created cat', { catId: 7 }, 'CatsService');
      }, options);

      expect(received).toEqual([
        expect.objectContaining({
          service_name: 'test-service',
          level: 'warn',
          message: 'created cat',
          logger: 'CatsService',
          attributes: { catId: 7 },
        }),
      ]);
      expect(stdout).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('created cat'),
      );
    },
  );

  it('sends nothing for disabled levels', async () => {
    const received = await capture((logger) => logger.debug('hidden'), {
      logLevels: ['error'],
    });
    expect(received).toEqual([]);
  });

  it('lifts an error argument into the error field', async () => {
    class CatError extends Error {
      code = 'E_CAT';
    }
    const received = await capture((logger) => {
      logger.error('failed', new CatError('boom'), 'CatsService');
    });

    expect(received).toEqual([
      expect.objectContaining({
        level: 'error',
        message: 'failed',
        logger: 'CatsService',
        error: expect.objectContaining({
          type: 'CatError',
          message: 'boom',
          stack: expect.stringContaining('boom'),
          code: 'E_CAT',
        }),
      }),
    ]);
  });

  it('sends the causes of an error', async () => {
    const cause = new TypeError('middle', { cause: 'root' });
    const received = await capture((logger) => {
      logger.error(new Error('outer', { cause }));
    });
    const stack = expect.stringMatching(
      /^Error: outer[^]*\ncaused by: TypeError: middle[^]*\ncaused by: root$/,
    );
    expect(received).toMatchObject([{ error: { message: 'outer', stack } }]);
  });

  it.each([
    // What body-parser 2.4 sets when it can't parse a JSON body
    ['entity.parse.failed', 'entity.parse.failed'],
    // The server only accepts a string
    [7, 'SyntaxError'],
  ])("sends an error's own type of %j as %j", async (type, expected) => {
    const error = Object.assign(new SyntaxError('Unexpected token'), { type });
    const received = await capture((logger) => {
      logger.error(error);
    });
    expect(received).toMatchObject([{ error: { type: expected } }]);
  });

  it('starts with the message when an error with a cause has no stack', async () => {
    const error = Object.assign(new Error('outer', { cause: 'root' }), {
      stack: undefined,
    });
    const received = await capture((logger) => {
      logger.error(error);
    });
    expect(received).toMatchObject([
      { error: { stack: 'outer\ncaused by: root' } },
    ]);
  });

  it('keeps a stack passed as a string', async () => {
    const { stack } = new Error('boom');
    const received = await capture((logger) => logger.error('boom', stack));
    expect(received).toEqual([expect.objectContaining({ error: { stack } })]);
  });

  it('sends an error log with an empty stack', async () => {
    const received = await capture((logger) => {
      logger.error('boom', '', 'CatsService');
    });
    expect(received).toEqual([
      expect.objectContaining({ message: 'boom', error: null }),
    ]);
  });

  it('applies the redact option to messages, params and errors', async () => {
    const received = await capture(
      (logger) => {
        logger.log('params', { user: { password: 'hunter2' } });
        logger.log({ password: 'hunter2' });
        logger.error(Object.assign(new Error('x'), { password: 'hunter2' }));
      },
      { redact: ['password'] },
    );

    expect(received).toHaveLength(3);
    expect(JSON.stringify(received)).not.toContain('hunter2');
  });

  it('calls a lazy message once', async () => {
    const message = vi.fn<() => string>(() => 'lazy');
    const received = await capture((logger) => logger.log(message));
    expect(received).toEqual([expect.objectContaining({ message: 'lazy' })]);
    expect(message).toHaveBeenCalledOnce();
  });

  it('sends circular references and BigInts', async () => {
    const params: Record<string, unknown> = { big: 1n };
    params['self'] = params;
    const received = await capture((logger) => logger.log('circular', params));
    expect(received).toEqual([
      expect.objectContaining({
        message: 'circular',
        attributes: expect.objectContaining({ big: '1' }),
      }),
    ]);
  });

  it('sends an error whose cause is a circular object', async () => {
    const cause: Record<string, unknown> = {};
    cause['self'] = cause;
    const received = await capture((logger) => {
      logger.error(new Error('boom', { cause }));
    });
    expect(received).toMatchObject([
      { error: { stack: expect.stringContaining('caused by: ') } },
    ]);
  });

  it('does not throw when a value cannot be serialized', async () => {
    const received = await capture((logger) => {
      logger.log('bad', {
        value: {
          toJSON() {
            throw new Error('nope');
          },
        },
      });
      logger.log('still alive');
    });
    expect(received).toEqual([
      expect.objectContaining({ message: 'still alive' }),
    ]);
  });

  it.each([
    ['a network error', () => HttpResponse.error()],
    ['a 500 response', () => new HttpResponse(null, { status: 500 })],
  ])('does not throw on %s', async (_, respond) => {
    server.use(http.post('http://localhost/api/logs', respond));
    const logger = new LocalsinkLogger({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    expect(() => logger.log('test')).not.toThrow();
    await expect(logger.flush()).resolves.toBeUndefined();
  });
});
