import { http, HttpResponse } from 'msw/http';
import { setupServer } from 'msw/node';

import { localsink } from './transport.ts';

function bodyLevel(b: unknown): unknown {
  if (typeof b !== 'object' || b === null) return undefined;
  return Reflect.get(b, 'level');
}

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('@localsink/console transport', () => {
  it('sends a console.log call to the mock server', async () => {
    const { promise: received, resolve } = Promise.withResolvers<unknown>();
    server.use(
      http.post('http://localhost/api/logs', async ({ request }) => {
        resolve(await request.json());
        return HttpResponse.json({});
      }),
    );
    const uninstall = localsink({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    try {
      console.log('hello world');
      await expect(received).resolves.toMatchObject({
        service_name: 'test-service',
        level: 'log',
        message: 'hello world',
        logger: 'console',
      });
    } finally {
      await uninstall();
    }
  });

  it.each(['warn', 'info', 'debug'] as const)(
    'sends a console.%s call to the mock server',
    async (method) => {
      const { promise: received, resolve } = Promise.withResolvers<unknown>();
      server.use(
        http.post('http://localhost/api/logs', async ({ request }) => {
          resolve(await request.json());
          return HttpResponse.json({});
        }),
      );
      const uninstall = localsink({
        serviceName: 'test-service',
        url: 'http://localhost',
      });
      try {
        console[method](`${method} message`);
        await expect(received).resolves.toMatchObject({
          service_name: 'test-service',
          level: method,
          message: `${method} message`,
        });
      } finally {
        await uninstall();
      }
    },
  );

  it('sends a console.trace call to the mock server', async () => {
    const bodies: unknown[] = [];
    // Vitest's console.trace internally calls console.error, so multiple
    // bodies may arrive. Resolve once the one with level 'trace' is received.
    const { promise: traceReceived, resolve } = Promise.withResolvers<void>();
    server.use(
      http.post('http://localhost/api/logs', async ({ request }) => {
        const body = await request.json();
        bodies.push(body);
        if (bodyLevel(body) === 'trace') resolve();
        return HttpResponse.json({});
      }),
    );
    const uninstall = localsink({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    try {
      console.trace('trace message');
      await traceReceived;
      expect(bodies.find((b) => bodyLevel(b) === 'trace')).toMatchObject({
        service_name: 'test-service',
        level: 'trace',
        message: 'trace message',
      });
    } finally {
      await uninstall();
    }
  });

  it('still calls the original console method after install', async () => {
    server.use(
      http.post('http://localhost/api/logs', () => HttpResponse.error()),
    );
    const spy = vi.spyOn(console, 'log');
    const uninstall = localsink({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    try {
      console.log('test message');
      expect(spy).toHaveBeenCalledWith('test message');
    } finally {
      await uninstall();
      spy.mockRestore();
    }
  });

  it('stops forwarding after uninstall', async () => {
    let called = false;
    server.use(
      http.post('http://localhost/api/logs', () => {
        called = true;
        return HttpResponse.json({});
      }),
    );
    const uninstall = localsink({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    await uninstall();

    console.log('should not be sent');

    expect(called).toBe(false);
  });

  it('does not throw when pointed at a port with nothing listening', async () => {
    server.use(
      http.post('http://localhost/api/logs', () => HttpResponse.error()),
    );
    const uninstall = localsink({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    try {
      expect(() => console.log('test')).not.toThrow();
    } finally {
      await uninstall();
    }
  });

  it('does not throw when the mock server returns 500', async () => {
    server.use(
      http.post(
        'http://localhost/api/logs',
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    const uninstall = localsink({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    try {
      expect(() => console.log('test')).not.toThrow();
    } finally {
      await uninstall();
    }
  });

  it('extracts error details when console.error is called with an Error', async () => {
    const { promise: received, resolve } = Promise.withResolvers<unknown>();
    server.use(
      http.post('http://localhost/api/logs', async ({ request }) => {
        resolve(await request.json());
        return HttpResponse.json({});
      }),
    );
    const uninstall = localsink({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    try {
      console.error(new TypeError('boom'));
      await expect(received).resolves.toMatchObject({
        level: 'error',
        error: { message: 'boom', type: 'TypeError' },
      });
    } finally {
      await uninstall();
    }
  });

  it('returns a no-op and does not throw when options are invalid', () => {
    const warnSpy = vi.spyOn(console, 'warn');
    const uninstall = localsink({ serviceName: '' });
    expect(typeof uninstall).toBe('function');
    expect(() => {
      void uninstall();
    }).not.toThrow();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('[localsink]'),
      expect.anything(),
    );
    warnSpy.mockRestore();
  });

  it('ignores a duplicate install and returns a no-op', async () => {
    server.use(
      http.post('http://localhost/api/logs', () => HttpResponse.json({})),
    );
    const warnSpy = vi.spyOn(console, 'warn');
    const uninstall1 = localsink({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const uninstall2 = localsink({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    try {
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('[localsink]'),
      );
      await uninstall2();
      await uninstall1();
      const uninstall3 = localsink({
        serviceName: 'test-service',
        url: 'http://localhost',
      });
      await uninstall3();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('does not throw when an argument cannot be formatted', async () => {
    // The original console would throw on this argument itself
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const uninstall = localsink({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const hostile = {
      get id() {
        throw new Error('nope');
      },
    };
    try {
      expect(() => console.log(hostile)).not.toThrow();
    } finally {
      await uninstall();
    }
  });

  it('sends uncaught browser errors until uninstalled', async () => {
    const received: unknown[] = [];
    server.use(
      http.post('http://localhost/api/logs', async ({ request }) => {
        received.push(await request.json());
        return HttpResponse.json({});
      }),
    );
    const browserWindow = new EventTarget();
    vi.stubGlobal('window', browserWindow);
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const emit = (type: string, fields: object) =>
      browserWindow.dispatchEvent(Object.assign(new Event(type), fields));

    const uninstall = localsink({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    emit('error', { error: new TypeError('boom'), message: 'unused' });
    emit('error', { error: null, message: 'Script error.' });
    emit('unhandledrejection', { reason: new RangeError('rejected') });
    await uninstall();
    emit('error', { error: new Error('after uninstall') });

    expect(received).toHaveLength(3);
    expect(received).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: 'error',
          message: expect.stringContaining('Uncaught TypeError: boom'),
          error: expect.objectContaining({ type: 'TypeError' }),
        }),
        expect.objectContaining({ message: 'Uncaught Script error.' }),
        expect.objectContaining({
          message: expect.stringContaining(
            'Uncaught (in promise) RangeError: rejected',
          ),
          error: expect.objectContaining({ type: 'RangeError' }),
        }),
      ]),
    );
  });

  it('hands requests to waitUntil in Cloudflare Workers', async () => {
    server.use(
      http.post('http://localhost/api/logs', () => HttpResponse.json({})),
    );
    const waitUntil = vi.fn<(promise: Promise<void>) => void>();
    const getBuiltinModule = process.getBuiltinModule.bind(process);
    vi.spyOn(process, 'getBuiltinModule').mockImplementation((id: string) =>
      id === 'cloudflare:workers' ? { waitUntil } : getBuiltinModule(id),
    );
    const uninstall = localsink({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    console.log('hello');
    await uninstall();
    expect(waitUntil).toHaveBeenCalledExactlyOnceWith(expect.any(Promise));
  });

  it('leaves out only the fields that cannot be serialized', async () => {
    const { promise: received, resolve } = Promise.withResolvers<unknown>();
    server.use(
      http.post('http://localhost/api/logs', async ({ request }) => {
        resolve(await request.json());
        return HttpResponse.json({});
      }),
    );
    const uninstall = localsink({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    const fields = { circular, big: 1n, id: 1 };
    try {
      console.error(fields, Object.assign(new Error('boom'), fields));
      await expect(received).resolves.toMatchObject({
        attributes: { id: 1 },
        error: { message: 'boom', id: 1 },
      });
    } finally {
      await uninstall();
    }
  });

  it('does not throw when an argument has a circular reference', async () => {
    server.use(
      http.post('http://localhost/api/logs', () => HttpResponse.error()),
    );
    const uninstall = localsink({
      serviceName: 'test-service',
      url: 'http://localhost',
    });
    try {
      const circular: Record<string, unknown> = {};
      circular['self'] = circular;
      expect(() => {
        console.log(circular);
      }).not.toThrow();
    } finally {
      await uninstall();
    }
  });
});
