import type { LogInput } from '@localsink/sdk';

import { WinstonLogSchema } from './types.ts';

export function mapWinstonLog(obj: unknown): LogInput | null {
  // logger.error(new Error('boom')) passes the error itself
  const logged =
    obj instanceof Error
      ? {
          ...Object.fromEntries(Object.entries(obj)),
          message: obj.message,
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
    timestamp,
    level,
    message: message ?? '',
    trace_id: traceId ?? trace_id ?? null,
    span_id: spanId ?? span_id ?? null,
    logger: logger ?? null,
    error: err ?? error ?? stackError,
    attributes: Object.keys(rest).length > 0 ? rest : null,
  };
}
