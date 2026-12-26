import { z } from 'zod';

import type { spansTable } from '../db/schema.ts';

type NewSpan = typeof spansTable.$inferInsert;

const KINDS = ['internal', 'server', 'client', 'producer', 'consumer'];

const list = <Item extends z.ZodType>(item: Item) =>
  z
    .array(item)
    .nullish()
    .transform((items) => items ?? []);

/** An ID that isn't all zeros, which OTLP uses for "none". */
const hexId = (length: number) =>
  z
    .string()
    .toLowerCase()
    .regex(new RegExp(`^(?!0+$)[0-9a-f]{${String(length)}}$`));

// 64-bit integers are strings in JSON, but receivers must accept numbers too.
const nanos = z.union([
  z.string().regex(/^\d+$/).transform(BigInt),
  z
    .number()
    .nonnegative()
    .transform((value) => BigInt(Math.trunc(value))),
]);

const attributes = list(z.unknown()).transform(toRecord);

const spanSchema = z.object({
  traceId: hexId(32),
  spanId: hexId(16),
  parentSpanId: hexId(16).nullish().catch(null),
  name: z.string().default(''),
  kind: z.number().default(0),
  startTimeUnixNano: nanos,
  endTimeUnixNano: nanos.default(0n),
  attributes,
  events: list(
    z.object({
      timeUnixNano: nanos.default(0n),
      name: z.string().default(''),
      attributes,
    }),
  ),
  // OTel allows links with empty IDs, so these aren't checked.
  links: list(
    z.object({
      traceId: z.string().toLowerCase().default(''),
      spanId: z.string().toLowerCase().default(''),
      attributes,
    }),
  ),
  status: z
    .object({ code: z.number().default(0), message: z.string().default('') })
    .nullish(),
});

const requestSchema = z.object({
  resourceSpans: list(
    z.object({
      resource: z.object({ attributes }).nullish(),
      scopeSpans: list(
        z.object({
          scope: z.object({ name: z.string().default('') }).nullish(),
          // Checked one by one, so that a bad span doesn't cost the others.
          spans: list(z.unknown()),
        }),
      ),
    }),
  ),
});

/** Turns OTLP's list of `{ key, value }` into an object. */
function toRecord(items: unknown[]): Record<string, unknown> {
  return Object.fromEntries(
    items.flatMap((item) =>
      typeof item === 'object' &&
      item !== null &&
      'key' in item &&
      typeof item.key === 'string'
        ? [[item.key, plain('value' in item ? item.value : null)]]
        : [],
    ),
  );
}

/** Unwraps an OTLP AnyValue, such as `{ stringValue: 'a' }`. */
function plain(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return null;
  const [[type, inner] = []] = Object.entries(value);
  switch (type) {
    case 'intValue': {
      const number = Number(inner);
      return Number.isSafeInteger(number) ? number : String(inner);
    }
    case 'doubleValue': {
      // JSON has no NaN or Infinity
      const number = Number(inner);
      return Number.isFinite(number) ? number : String(inner);
    }
    case 'arrayValue':
      return valuesOf(inner).map(plain);
    case 'kvlistValue':
      return toRecord(valuesOf(inner));
    default:
      return inner ?? null;
  }
}

function valuesOf(value: unknown): unknown[] {
  return typeof value === 'object' &&
    value !== null &&
    'values' in value &&
    Array.isArray(value.values)
    ? value.values
    : [];
}

function mapSpan(
  value: unknown,
): Omit<NewSpan, 'service_name' | 'resource' | 'scope'> | null {
  const result = spanSchema.safeParse(value);
  if (!result.success) return null;
  const span = result.data;

  const start_us = Number(span.startTimeUnixNano / 1000n);
  // Clocks can step back during a span, and an unfinished one has no end.
  const duration = span.endTimeUnixNano - span.startTimeUnixNano;
  const duration_ns = duration > 0n ? Number(duration) : 0;
  // SQLite would store these, but reading them back would throw.
  if (!Number.isSafeInteger(start_us) || !Number.isSafeInteger(duration_ns)) {
    return null;
  }

  return {
    trace_id: span.traceId,
    span_id: span.spanId,
    parent_span_id: span.parentSpanId ?? null,
    name: span.name,
    kind: KINDS[span.kind - 1] ?? 'unspecified',
    start_us,
    duration_ns,
    status:
      span.status?.code === 2
        ? 'error'
        : span.status?.code === 1
          ? 'ok'
          : 'unset',
    status_message: (span.status?.message ?? '') || null,
    attributes: span.attributes,
    events: span.events.map((event) => ({
      name: event.name,
      time_us: Number(event.timeUnixNano / 1000n),
      attributes: event.attributes,
    })),
    links: span.links.map((link) => ({
      trace_id: link.traceId,
      span_id: link.spanId,
      attributes: link.attributes,
    })),
  };
}

/** Returns null if the body isn't an ExportTraceServiceRequest at all. */
export function mapTraces(
  body: unknown,
): { spans: NewSpan[]; rejected: number } | null {
  const request = requestSchema.safeParse(body);
  if (!request.success) return null;

  const spans: NewSpan[] = [];
  let rejected = 0;
  for (const { resource, scopeSpans } of request.data.resourceSpans) {
    const attrs = resource?.attributes ?? {};
    const name = attrs['service.name'];
    const service_name =
      typeof name === 'string' && name ? name : 'unknown_service';
    for (const { scope, spans: received } of scopeSpans) {
      for (const value of received) {
        const span = mapSpan(value);
        if (!span) {
          rejected += 1;
          continue;
        }
        spans.push({
          ...span,
          service_name,
          resource: attrs,
          scope: (scope?.name ?? '') || null,
        });
      }
    }
  }
  return { spans, rejected };
}
