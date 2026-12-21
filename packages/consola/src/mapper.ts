import type { LogObject } from 'consola';

import { formatMessage } from '@localsink/sdk';
import type { LogInput } from '@localsink/sdk';

import { FieldsSchema } from './types.ts';

// consola's own color helpers put these in messages when run in a terminal
const ANSI_COLORS = new RegExp(`${String.fromCodePoint(27)}\\[[\\d;]*m`, 'g');

export function mapConsolaLog(log: LogObject): LogInput {
  // `extra` has the other fields of consola.info({ message, ...fields })
  const { date, args, type, level: _level, tag, ...extra } = log;

  const message = formatMessage(
    ...args.map((arg: unknown) => (isError(arg) ? arg.message : arg)),
  );

  const { traceId, trace_id, spanId, span_id, ...attributes } =
    FieldsSchema.parse(Object.assign({}, extra, ...args.filter(isPlainObject)));

  return {
    timestamp: date,
    level: type,
    message: message.replace(ANSI_COLORS, ''),
    trace_id: traceId ?? trace_id ?? null,
    span_id: spanId ?? span_id ?? null,
    logger: tag || null,
    error: args.find(isError) ?? null,
    attributes: Object.keys(attributes).length > 0 ? attributes : null,
  };
}

function isError(value: unknown): value is Error {
  return value instanceof Error;
}

function isPlainObject(value: unknown): value is object {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}
