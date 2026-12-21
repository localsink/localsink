import type { LogInput } from '@localsink/sdk';

import { PinoLogSchema } from './types.ts';

const LEVEL_MAP: Record<number, string> = {
  10: 'trace',
  20: 'debug',
  30: 'info',
  40: 'warn',
  50: 'error',
  60: 'fatal',
};

export function mapPinoLog(obj: unknown): LogInput | null {
  const result = PinoLogSchema.safeParse(obj);
  if (!result.success) return null;

  const {
    level,
    time,
    msg,
    pid: _pid,
    hostname: _hostname,
    v: _v,
    traceId,
    trace_id,
    spanId,
    span_id,
    logger,
    err,
    error,
    ...rest
  } = result.data;

  return {
    timestamp: toTimestamp(time),
    level:
      typeof level === 'string' ? level : (LEVEL_MAP[level] ?? String(level)),
    message: toText(msg) ?? '',
    trace_id: toText(traceId ?? trace_id) ?? null,
    span_id: toText(spanId ?? span_id) ?? null,
    logger: toText(logger) ?? null,
    error: toError(err ?? error),
    attributes: Object.keys(rest).length > 0 ? rest : null,
  };
}

function toTimestamp(value: unknown): number {
  const ms =
    typeof value === 'string' ? Date.parse(value) : Number(value ?? Number.NaN);
  return ms >= 0 ? Math.trunc(ms) : Date.now();
}

function toText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function toError(value: unknown): LogInput['error'] {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    return { message: toText(value) };
  }

  const fields: Record<string, unknown> = { ...value };
  if (Object.keys(fields).length === 0) return null;
  // The server only accepts strings in these three
  for (const key of ['message', 'stack', 'type']) {
    if (key in fields) fields[key] = toText(fields[key]);
  }
  return fields;
}
