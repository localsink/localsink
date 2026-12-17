import type { LogInput } from '@localsink/sdk';

import type { NestLog } from './types.ts';

export function mapNestLog(log: NestLog): LogInput {
  const { message, fields } = splitMessage(log.message);
  const { traceId, trace_id, spanId, span_id, ...rest } = {
    ...fields,
    ...log.params,
  };

  return {
    timestamp: Date.now(),
    level: log.level,
    message,
    trace_id: firstString(traceId, trace_id),
    span_id: firstString(spanId, span_id),
    logger: log.context ?? null,
    error: log.error ?? null,
    attributes: Object.keys(rest).length > 0 ? rest : null,
  };
}

// Nest accepts anything as the message. An object's fields become attributes.
function splitMessage(value: unknown): {
  message: string;
  fields?: Record<string, unknown>;
} {
  if (typeof value === 'string') return { message: value };
  if (typeof value !== 'object' || value === null) {
    return { message: String(value) };
  }
  if (Array.isArray(value)) return { message: JSON.stringify(value) };

  const fields: Record<string, unknown> = { ...value };
  const { message, ...rest } = fields;
  return typeof message === 'string'
    ? { message, fields: rest }
    : { message: JSON.stringify(value), fields };
}

function firstString(...values: unknown[]): string | null {
  return values.find((value) => typeof value === 'string') ?? null;
}
