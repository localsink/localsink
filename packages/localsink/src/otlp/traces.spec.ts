import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { BinaryReader } from '@bufbuild/protobuf/wire';
import { SpanKind, SpanStatusCode, context, trace } from '@opentelemetry/api';
import { OTLPTraceExporter as JsonExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { OTLPTraceExporter as ProtobufExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { TracerProvider, BatchSpanProcessor } from '@opentelemetry/sdk-trace';
import { asc } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql';

import { createApp } from '../app.ts';
import type { CreateAppOptions } from '../app.ts';
import { makeDatabase } from '../database.ts';
import { spansTable, tracesTable } from '../db/schema.ts';
import { applySchema } from '../migrate.ts';
import { startServer } from '../server.ts';

async function createTestApp(options?: CreateAppOptions) {
  const client = drizzle(':memory:');
  await applySchema(client);
  const db = makeDatabase(client);
  onTestFinished(() => db.close());
  return {
    app: createApp(db, options),
    spans: () => client.select().from(spansTable).orderBy(asc(spansTable.id)),
    traces: () => client.select().from(tracesTable),
  };
}

type TestApp = Awaited<ReturnType<typeof createTestApp>>['app'];

const TRACE_ID = '5b8efff798038103d269b633813fc60c';
const spanId = (n: number) => String(n).padStart(16, '0');

function jsonSpan(n: number, fields: object = {}) {
  return {
    traceId: TRACE_ID,
    spanId: spanId(n),
    name: `span ${String(n)}`,
    kind: 1,
    startTimeUnixNano: '1700000000000000000',
    endTimeUnixNano: '1700000000001000000',
    ...fields,
  };
}

const requestOf = (...spans: unknown[]) => ({
  resourceSpans: [{ scopeSpans: [{ spans }] }],
});

function post(
  app: TestApp,
  body: string | Uint8Array<ArrayBuffer>,
  headers: Record<string, string> = {},
) {
  return app.request('/v1/traces', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body,
  });
}

const send = (app: TestApp, ...spans: unknown[]) =>
  post(app, JSON.stringify(requestOf(...spans)));

describe('POST /v1/traces', () => {
  it.each([
    ['protobuf', ProtobufExporter, 'none'],
    ['protobuf, gzipped', ProtobufExporter, 'gzip'],
    ['JSON', JsonExporter, 'none'],
    ['JSON, gzipped', JsonExporter, 'gzip'],
  ] as const)(
    'stores what the OpenTelemetry SDK exports as %s',
    async (_, Exporter, compression) => {
      vi.stubEnv('OTEL_EXPORTER_OTLP_COMPRESSION', compression);
      const dir = mkdtempSync(join(tmpdir(), 'localsink-otlp-'));
      const dbFileName = `file:${join(dir, 'test.db')}`;
      const server = await startServer({ port: 0, dbFileName });
      const client = drizzle(dbFileName);
      onTestFinished(async () => {
        vi.unstubAllEnvs();
        client.$client.close();
        await server.close();
        rmSync(dir, { recursive: true, force: true });
      });

      const provider = new TracerProvider({
        resource: resourceFromAttributes({ 'service.name': 'checkout' }),
        spanProcessors: [
          new BatchSpanProcessor({
            exporter: new Exporter({ url: `${server.url}/v1/traces` }),
          }),
        ],
      });
      const tracer = provider.getTracer('my-scope');
      const root = tracer.startSpan('GET /cart', {
        kind: SpanKind.SERVER,
        startTime: [1_700_000_000, 123_456_789],
      });
      const child = tracer.startSpan(
        'SELECT',
        {
          kind: SpanKind.CLIENT,
          startTime: [1_700_000_000, 124_000_000],
          attributes: {
            text: 'héllo',
            int: 42,
            negative: -7,
            double: 1.5,
            bool: false,
            list: ['a', 'b'],
          },
          links: [{ context: root.spanContext(), attributes: { why: 'x' } }],
        },
        trace.setSpan(context.active(), root),
      );
      child.addEvent('retry', { attempt: 2 }, [1_700_000_000, 124_500_000]);
      child.setStatus({ code: SpanStatusCode.ERROR, message: 'timeout' });
      child.end([1_700_000_000, 125_000_000]);
      root.end([1_700_000_000, 130_456_789]);
      await provider.shutdown();

      const { traceId, spanId: rootSpanId } = root.spanContext();
      const spans = await client
        .select()
        .from(spansTable)
        .orderBy(asc(spansTable.id));
      expect(spans).toEqual([
        {
          id: 1,
          trace_id: traceId,
          span_id: child.spanContext().spanId,
          parent_span_id: rootSpanId,
          service_name: 'checkout',
          name: 'SELECT',
          kind: 'client',
          start_us: 1_700_000_000_124_000,
          duration_ns: 1_000_000,
          status: 'error',
          status_message: 'timeout',
          scope: 'my-scope',
          attributes: {
            text: 'héllo',
            int: 42,
            negative: -7,
            double: 1.5,
            bool: false,
            list: ['a', 'b'],
          },
          resource: expect.objectContaining({ 'service.name': 'checkout' }),
          events: [
            {
              name: 'retry',
              time_us: 1_700_000_000_124_500,
              attributes: { attempt: 2 },
            },
          ],
          links: [
            {
              trace_id: traceId,
              span_id: rootSpanId,
              attributes: { why: 'x' },
            },
          ],
        },
        expect.objectContaining({
          id: 2,
          span_id: rootSpanId,
          parent_span_id: null,
          kind: 'server',
          start_us: 1_700_000_000_123_456,
          duration_ns: 7_000_000,
          status: 'unset',
          status_message: null,
        }),
      ]);
      await expect(client.select().from(tracesTable)).resolves.toEqual([
        {
          trace_id: traceId,
          start_us: 1_700_000_000_123_456,
          end_us: 1_700_000_000_130_456,
          span_count: 2,
          error_count: 1,
          root_id: 2,
        },
      ]);
    },
  );

  it('summarizes a trace whose spans arrive out of order and twice', async () => {
    const { app, spans, traces } = await createTestApp();
    const child = jsonSpan(2, { parentSpanId: spanId(1), status: { code: 2 } });

    await send(app, child);
    await expect(traces()).resolves.toMatchObject([
      { span_count: 1, error_count: 1, root_id: null },
    ]);

    // The root, plus the same child again as if its response had been lost
    const root = jsonSpan(1, { startTimeUnixNano: '1699999999000000000' });
    await send(app, child, root);
    await expect(spans()).resolves.toHaveLength(2);
    const [summary] = await traces();
    expect(summary).toMatchObject({
      start_us: 1_699_999_999_000_000,
      span_count: 2,
      error_count: 1,
    });
    const rootRow = (await spans()).find((s) => s.span_id === spanId(1));
    expect(summary?.root_id).toBe(rootRow?.id);
  });

  it('stores more spans than fit in one statement', async () => {
    const { app, traces } = await createTestApp();
    const many = Array.from({ length: 1201 }, (_, n) => jsonSpan(n + 1));
    expect((await send(app, ...many)).status).toBe(200);
    await expect(traces()).resolves.toMatchObject([{ span_count: 1201 }]);
  });

  it('keeps the good spans of a batch and reports the bad ones', async () => {
    const { app, spans } = await createTestApp();
    const res = await send(
      app,
      jsonSpan(1),
      jsonSpan(2, { traceId: '0'.repeat(32) }),
      jsonSpan(3, { spanId: 'nope' }),
      jsonSpan(4, { startTimeUnixNano: '18446744073709551615' }),
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      partialSuccess: { rejectedSpans: '3' },
    });
    await expect(spans()).resolves.toHaveLength(1);
  });

  it('accepts what other clients may send', async () => {
    const { app, spans } = await createTestApp();
    await send(
      app,
      jsonSpan(1, {
        traceId: TRACE_ID.toUpperCase(),
        parentSpanId: '',
        startTimeUnixNano: 1_700_000_000_000_000_000,
        endTimeUnixNano: '0',
        futureField: true,
        attributes: [
          { key: 'big', value: { intValue: '9007199254740993' } },
          { key: 'int', value: { intValue: 5 } },
          { key: 'nan', value: { doubleValue: 'NaN' } },
          {
            key: 'map',
            value: {
              kvlistValue: {
                values: [{ key: 'a', value: { boolValue: true } }],
              },
            },
          },
          { key: 'empty', value: {} },
        ],
        links: [{ traceId: '', spanId: '' }],
      }),
    );
    await expect(spans()).resolves.toMatchObject([
      {
        trace_id: TRACE_ID,
        parent_span_id: null,
        service_name: 'unknown_service',
        duration_ns: 0,
        attributes: {
          big: '9007199254740993',
          int: 5,
          nan: 'NaN',
          map: { a: true },
          empty: null,
        },
        links: [{ trace_id: '', span_id: '', attributes: {} }],
      },
    ]);
  });

  it('answers an empty request in the encoding it came in', async () => {
    const { app } = await createTestApp();
    const json = await post(app, '{}');
    expect(json.status).toBe(200);
    await expect(json.json()).resolves.toEqual({});

    const protobuf = await post(app, new Uint8Array(), {
      'Content-Type': 'application/x-protobuf',
    });
    expect(protobuf.status).toBe(200);
    expect(protobuf.headers.get('Content-Type')).toBe('application/x-protobuf');
    expect((await protobuf.arrayBuffer()).byteLength).toBe(0);
  });

  it.each([
    ['malformed JSON', '{', {}, 400],
    ['JSON that is not a trace request', '[]', {}, 400],
    ['a broken gzip body', '{}', { 'Content-Encoding': 'gzip' }, 400],
    ['another compression', '{}', { 'Content-Encoding': 'br' }, 415],
    ['another content type', '{}', { 'Content-Type': 'text/csv' }, 415],
  ])('rejects %s', async (_, body, headers, status) => {
    const { app } = await createTestApp();
    const res = await post(app, body, headers);
    expect(res.status).toBe(status);
    await expect(res.json()).resolves.toEqual({ message: expect.any(String) });
  });

  it('reports malformed protobuf as a protobuf Status', async () => {
    const { app } = await createTestApp();
    const res = await post(app, new Uint8Array([10, 200, 1]), {
      'Content-Type': 'application/x-protobuf',
    });
    expect(res.status).toBe(400);
    const reader = new BinaryReader(new Uint8Array(await res.arrayBuffer()));
    expect(reader.tag()[0]).toBe(2);
    expect(reader.string()).toContain('not valid');
  });

  it('refuses a small gzip body that expands past the limit', async () => {
    const { app } = await createTestApp();
    const bomb = gzipSync(Buffer.alloc(64 * 1024 * 1024 + 1));
    const res = await post(app, new Uint8Array(bomb), {
      'Content-Encoding': 'gzip',
    });
    expect(res.status).toBe(413);
  });

  it('takes spans from localhost and trusted pages only', async () => {
    const { app } = await createTestApp({
      ingestOrigins: ['https://myapp.test'],
    });
    for (const [origin, status] of [
      ['http://localhost:5173', 200],
      ['https://myapp.test', 200],
      ['https://evil.example', 403],
    ] as const) {
      const preflight = await app.request('/v1/traces', {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type',
        },
      });
      const sent = await post(app, '{}', { Origin: origin });
      expect([origin, preflight.ok, sent.status]).toEqual([
        origin,
        status === 200,
        status,
      ]);
    }
  });
});
