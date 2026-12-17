import type { LogInput } from '@localsink/sdk';

import { format } from './format.ts';

export type Level = 'log' | 'error' | 'warn' | 'info' | 'debug' | 'trace';

export function mapConsoleArgs(level: Level, args: unknown[]): LogInput {
  const message = format(...args);

  const errorArg = args.find((a): a is Error => a instanceof Error);
  const error = errorArg
    ? {
        ...serializableFields(errorArg),
        message: errorArg.message,
        ...(errorArg.stack !== undefined && { stack: errorArg.stack }),
        type: errorArg.constructor.name,
      }
    : undefined;

  const attributes = serializableFields(...args.filter(isPlainObject));

  return {
    timestamp: Date.now(),
    level,
    message,
    logger: 'console',
    ...(error !== undefined && { error }),
    ...(Object.keys(attributes).length > 0 && { attributes }),
  };
}

function isPlainObject(value: unknown): value is object {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}

// One circular or BigInt field would otherwise stop the whole log from sending.
function serializableFields(...objects: object[]): Record<string, unknown> {
  const fields = objects.flatMap((object) => Object.entries(object));
  return Object.fromEntries(
    fields.filter(([, value]) => {
      try {
        JSON.stringify(value);
        return true;
      } catch {
        return false;
      }
    }),
  );
}
