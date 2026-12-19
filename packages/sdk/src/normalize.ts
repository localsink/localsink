import type { IngestPayload } from '@localsink/contract';

type LogFields = Omit<IngestPayload, 'service_name'>;

export interface LogInput extends Omit<
  LogFields,
  'timestamp' | 'trace_id' | 'span_id' | 'error'
> {
  /** Epoch milliseconds, a date string or a `Date`. Defaults to now. */
  timestamp?: number | string | Date | null | undefined;
  trace_id?: string | number | null | undefined;
  span_id?: string | number | null | undefined;
  /** An `Error`, an object with error fields, or anything else thrown. */
  error?: unknown;
}

/**
 * Converts what the server would reject, because it drops the whole log when
 * one field has the wrong type.
 */
export function normalizeLog(input: LogInput): LogFields {
  return {
    timestamp: toTimestamp(input.timestamp),
    level: toText(input.level) ?? 'info',
    message: toText(input.message) ?? '',
    trace_id: toText(input.trace_id) ?? null,
    span_id: toText(input.span_id) ?? null,
    logger: toText(input.logger) ?? null,
    error: toError(input.error),
    attributes: input.attributes ? serializable(input.attributes) : null,
  };
}

function toTimestamp(value: LogInput['timestamp']): number {
  const ms =
    typeof value === 'string' ? Date.parse(value) : Number(value ?? Number.NaN);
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

function toError(value: unknown): LogFields['error'] {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    return { message: toText(value) };
  }

  const fields = serializable(value);
  if (value instanceof Error) {
    // An error's own type wins, such as body-parser's 'entity.parse.failed'
    fields['type'] ??= value.constructor.name;
    // Not enumerable on an Error
    fields['message'] = value.message;
    fields['stack'] = value.stack;
  }
  if (Object.keys(fields).length === 0) return null;
  for (const key of ['message', 'stack', 'type']) {
    if (key in fields) fields[key] = toText(fields[key]);
  }
  return fields;
}

// One circular or BigInt field would otherwise stop the whole log from sending.
function serializable(fields: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => {
      try {
        return JSON.stringify(value) !== undefined;
      } catch {
        return false;
      }
    }),
  );
}
