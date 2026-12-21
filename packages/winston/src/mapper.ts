import type { LogInput } from '@localsink/sdk';

import { WinstonLogSchema } from './types.ts';

export function mapWinstonLog(obj: unknown): LogInput | null {
  // logger.error(new Error('boom')) passes the error itself
  const logged =
    obj instanceof Error
      ? {
          ...Object.fromEntries(Object.entries(obj)),
          message: obj.message,
          // Not obj itself, because winston adds its own fields to it
          err: {
            type: obj.constructor.name,
            message: obj.message,
            stack: stackWithCauses(obj),
          },
          cause: undefined, // already in the stack
        }
      : obj;
  const result = WinstonLogSchema.safeParse(logged);
  if (!result.success) return null;

  const {
    level,
    message,
    timestamp,
    traceId,
    trace_id,
    spanId,
    span_id,
    logger,
    err,
    error,
    stack,
    cause,
    ...rest
  } = result.data;

  let logError = err ?? error ?? null;
  const attributes: Record<string, unknown> = { ...rest };
  if (cause !== undefined) attributes['cause'] = cause;
  // winston puts the stack and cause of logger.error('failed', error) here
  if (logError === null && stack !== undefined) {
    const text = { message: toText(message), stack: toText(stack) };
    logError = { message, stack: stackWithCauses({ ...text, cause }) };
    delete attributes['cause'];
  }

  return {
    timestamp: toTimestamp(timestamp),
    level,
    message: toText(message) ?? '',
    trace_id: toText(traceId ?? trace_id) ?? null,
    span_id: toText(spanId ?? span_id) ?? null,
    logger: toText(logger) ?? null,
    error: toError(logError),
    attributes: Object.keys(attributes).length > 0 ? attributes : null,
  };
}

function toTimestamp(value: unknown): number {
  const ms =
    value instanceof Date || typeof value === 'number'
      ? Number(value)
      : Date.parse(String(value));
  return ms >= 0 ? Math.trunc(ms) : Date.now();
}

function toText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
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
  if (next !== undefined && !(next instanceof Error))
    stacks.push(toText(next) ?? 'null');
  return stacks.length > 1 ? stacks.join('\ncaused by: ') : stack;
}

function toError(value: unknown): LogInput['error'] {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    return { message: toText(value) };
  }

  const fields: Record<string, unknown> = {
    // Not enumerable on an Error
    ...(value instanceof Error && {
      type: value.constructor.name,
      message: value.message,
      stack: stackWithCauses(value),
    }),
    ...Object.fromEntries(Object.entries(value)),
  };
  if (Object.keys(fields).length === 0) return null;
  // The server only accepts strings in these three
  for (const key of ['message', 'stack', 'type']) {
    if (key in fields) fields[key] = toText(fields[key]);
  }
  return fields;
}
