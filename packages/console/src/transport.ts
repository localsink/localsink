import { TransportOptionsSchema, createClient } from '@localsink/sdk';
import type { LocalsinkClient, TransportOptions } from '@localsink/sdk';

import { mapConsoleArgs } from './mapper.ts';
import type { Level } from './mapper.ts';

let installed = false;

export function localsink(opts: TransportOptions): () => Promise<void> {
  const parsed = TransportOptionsSchema.safeParse(opts);
  if (!parsed.success) {
    console.warn(
      '[localsink] Invalid options — transport disabled.',
      parsed.error.issues,
    );
    return () => Promise.resolve();
  }

  if (installed) {
    console.warn('[localsink] Already installed — ignoring duplicate call.');
    return () => Promise.resolve();
  }

  const client: LocalsinkClient = createClient(parsed.data);
  const pending = new Set<Promise<void>>();

  function send(level: Level, args: unknown[]): void {
    try {
      const p = client.log(mapConsoleArgs(level, args));
      pending.add(p);
      void p.then(() => pending.delete(p));
      keepWorkerAlive(p);
    } catch {
      // A console call must never throw into the application
    }
  }

  const orig = {
    log: console.log,
    error: console.error,
    warn: console.warn,
    info: console.info,
    debug: console.debug,
    trace: console.trace,
  };

  installed = true;

  console.log = (...args: unknown[]) => {
    orig.log(...args);
    send('log', args);
  };
  console.error = (...args: unknown[]) => {
    orig.error(...args);
    send('error', args);
  };
  console.warn = (...args: unknown[]) => {
    orig.warn(...args);
    send('warn', args);
  };
  console.info = (...args: unknown[]) => {
    orig.info(...args);
    send('info', args);
  };
  console.debug = (...args: unknown[]) => {
    orig.debug(...args);
    send('debug', args);
  };
  console.trace = (...args: unknown[]) => {
    orig.trace(...args);
    send('trace', args);
  };

  const stopUncaught = onUncaught((...args) => send('error', args));

  return async function uninstall(): Promise<void> {
    stopUncaught();
    console.log = orig.log;
    console.error = orig.error;
    console.warn = orig.warn;
    console.info = orig.info;
    console.debug = orig.debug;
    console.trace = orig.trace;
    installed = false;
    await Promise.all(pending);
  };
}

// Browsers print uncaught errors themselves, without calling console.error.
function onUncaught(report: (...args: unknown[]) => void): () => void {
  const target: unknown = Reflect.get(globalThis, 'window');
  if (!(target instanceof EventTarget)) return () => undefined;

  const onError = (event: Event): void => {
    // Errors from cross-origin scripts only have a message
    const error: unknown = Reflect.get(event, 'error');
    report('Uncaught', error ?? Reflect.get(event, 'message'));
  };
  const onRejection = (event: Event): void => {
    report('Uncaught (in promise)', Reflect.get(event, 'reason'));
  };
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);

  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}

// Cloudflare Workers cancels requests still in flight once a response is sent.
function keepWorkerAlive(promise: Promise<void>): void {
  const workers: object | undefined =
    globalThis.process?.getBuiltinModule?.('cloudflare:workers');
  if (workers && 'waitUntil' in workers) {
    const { waitUntil } = workers;
    if (typeof waitUntil === 'function') {
      Reflect.apply(waitUntil, undefined, [promise]);
    }
  }
}
