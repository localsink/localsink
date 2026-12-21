import type { LogObject } from 'consola';

import type { LogInput } from '@localsink/sdk';

import { format } from './format.ts';

// Removes terminal colors and links. Looked up at runtime, because importing
// node:util breaks browser bundles, and browsers don't get these codes.
const stripControlCharacters =
  globalThis.process?.getBuiltinModule?.('node:util')
    ?.stripVTControlCharacters ?? ((text: string) => text);

export function mapConsolaLog(log: LogObject): LogInput {
  // `extra` has the other fields of consola.info({ message, ...fields })
  const { date, args, type, level: _level, tag, ...extra } = log;

  const message = format(
    ...args.map((arg: unknown) => (isError(arg) ? arg.message : arg)),
  );

  const error = args.find(isError);

  const fields: Record<string, unknown> = Object.fromEntries(
    [extra, ...args.filter(isPlainObject)].flatMap((o) => Object.entries(o)),
  );
  const { traceId, trace_id, spanId, span_id, ...attributes } = fields;

  return {
    timestamp: date.getTime(),
    level: type,
    message: stripControlCharacters(message),
    trace_id: toId(traceId ?? trace_id),
    span_id: toId(spanId ?? span_id),
    logger: tag || null,
    error: error ? toError(error) : null,
    attributes: Object.keys(attributes).length > 0 ? attributes : null,
  };
}

function toError(error: Error): LogInput['error'] {
  const fields: Record<string, unknown> = Object.fromEntries(
    Object.entries(error),
  );
  return {
    ...fields,
    // An error's own type wins, such as body-parser's 'entity.parse.failed'
    type:
      typeof fields['type'] === 'string'
        ? fields['type']
        : error.constructor.name,
    // Not enumerable on an Error
    message: error.message,
    stack: stackWithCauses(error),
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

function toId(value: unknown): string | null {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : null;
}

function isError(value: unknown): value is Error {
  return value instanceof Error;
}

function isPlainObject(value: unknown): value is object {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}
