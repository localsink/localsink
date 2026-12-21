import type { LogInput } from '@localsink/sdk';

import { format } from './format.ts';

export type Level = 'log' | 'error' | 'warn' | 'info' | 'debug' | 'trace';

export function mapConsoleArgs(level: Level, args: unknown[]): LogInput {
  const message = format(...args);

  const errorArg = args.find((a): a is Error => a instanceof Error);
  const errorFields = errorArg ? serializableFields(errorArg) : {};
  const stack = errorArg && stackWithCauses(errorArg);
  const error = errorArg
    ? {
        ...errorFields,
        message: errorArg.message,
        ...(stack !== undefined && { stack }),
        // An error's own type wins, such as body-parser's 'entity.parse.failed'
        type:
          typeof errorFields['type'] === 'string'
            ? errorFields['type']
            : errorArg.constructor.name,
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

// The UI shows the stack, so causes are added to it, the same way pino does
function stackWithCauses({
  message,
  stack,
  cause,
}: {
  message?: string | undefined;
  stack?: string | undefined;
  cause?: unknown;
}): string | undefined {
  const stacks = [stack ?? message];
  const seen = new Set<unknown>();
  let next = cause;
  while (next instanceof Error && !seen.has(next)) {
    seen.add(next);
    stacks.push(next.stack ?? next.message);
    next = next.cause;
  }
  if (next !== undefined && !(next instanceof Error)) stacks.push(format(next));
  return stacks.length > 1 ? stacks.join('\ncaused by: ') : stack;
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
