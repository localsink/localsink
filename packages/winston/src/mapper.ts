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
            stack: obj.stack,
          },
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
    ...rest
  } = result.data;

  // winston puts the stack of logger.error('failed', new Error('boom')) here
  const stackError = stack === undefined ? null : { message, stack };

  return {
    timestamp: toTimestamp(timestamp),
    level,
    message: toText(message) ?? '',
    trace_id: toText(traceId ?? trace_id) ?? null,
    span_id: toText(spanId ?? span_id) ?? null,
    logger: toText(logger) ?? null,
    error: toError(err ?? error ?? stackError),
    attributes: Object.keys(rest).length > 0 ? rest : null,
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
      stack: value.stack,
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
