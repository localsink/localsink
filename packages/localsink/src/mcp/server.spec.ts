import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { drizzle } from 'drizzle-orm/libsql';

import { makeDatabase } from '../database.ts';
import { applySchema } from '../migrate.ts';
import { createMcpServer } from './server.ts';

async function connectedClient() {
  const drizzleClient = drizzle(':memory:');
  await applySchema(drizzleClient);
  const db = makeDatabase(drizzleClient);
  onTestFinished(() => db.close());

  const handler = createMcpHandler(() => createMcpServer(db));
  const client = new Client(
    { name: 'test', version: '0.0.0' },
    { versionNegotiation: { mode: { pin: '2026-07-28' } } },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
      fetch: async (url, init) => handler.fetch(new Request(url, init)),
    }),
  );
  onTestFinished(() => client.close());

  return { client, db };
}

it('reports the package version as the server version', async () => {
  const { client } = await connectedClient();
  const manifest = await import('../../package.json', {
    with: { type: 'json' },
  });
  expect(client.getServerVersion()).toMatchObject({
    name: 'localsink',
    version: manifest.default.version,
  });
});

const minimalLog = {
  service_name: 'svc',
  timestamp: 1000,
  level: 'info',
  message: 'hello',
};

// MCP content blocks are a discriminated union (type: 'text' | 'image' | ...).
// Our tools only ever return text blocks; narrow + parse the JSON. Inferred
// return type is `any` (from JSON.parse) so tests can access fields directly —
// the spec-file lint overrides permit unsafe-member-access on test values.
function parseJsonResult(content: unknown) {
  if (!Array.isArray(content)) throw new Error('expected content array');
  const block = content.find(
    (c): c is { type: 'text'; text: string } =>
      typeof c === 'object' &&
      c !== null &&
      'type' in c &&
      c.type === 'text' &&
      'text' in c &&
      typeof c.text === 'string',
  );
  if (!block) throw new Error('no text content block in result');
  return JSON.parse(block.text);
}

describe('MCP server', () => {
  it('lists all three tools', async () => {
    const { client } = await connectedClient();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).toSorted()).toEqual([
      'describe_logs',
      'get_log_by_id',
      'search_logs',
    ]);
  });

  describe('describe_logs', () => {
    it('returns zero-state meta on an empty DB', async () => {
      const { client } = await connectedClient();
      const result = await client.callTool({
        name: 'describe_logs',
        arguments: {},
      });
      expect(parseJsonResult(result.content)).toEqual({
        now: expect.any(Number),
        total: 0,
        services: [],
        levels: [],
        loggers: [],
        timestamp_range: null,
      });
    });

    it('returns populated meta after seeding', async () => {
      const { client, db } = await connectedClient();
      await db.createLog({
        ...minimalLog,
        service_name: 'auth',
        level: 'error',
        logger: 'winston',
      });
      await db.createLog({
        ...minimalLog,
        service_name: 'payments',
        level: 'info',
      });
      const result = await client.callTool({
        name: 'describe_logs',
        arguments: {},
      });
      expect(parseJsonResult(result.content)).toMatchObject({
        total: 2,
        services: ['auth', 'payments'],
        levels: ['error', 'info'],
        loggers: ['winston'],
      });
    });
  });

  describe('search_logs', () => {
    it('returns the envelope shape', async () => {
      const { client, db } = await connectedClient();
      await db.createLog(minimalLog);
      const result = await client.callTool({
        name: 'search_logs',
        arguments: {},
      });
      expect(parseJsonResult(result.content)).toMatchObject({
        data: [expect.objectContaining({ message: 'hello' })],
        next_cursor: null,
      });
    });

    it('filters by service_name', async () => {
      const { client, db } = await connectedClient();
      await db.createLog({ ...minimalLog, service_name: 'auth' });
      await db.createLog({ ...minimalLog, service_name: 'payments' });
      const result = await client.callTool({
        name: 'search_logs',
        arguments: { service_name: 'auth' },
      });
      expect(parseJsonResult(result.content)).toMatchObject({
        data: [expect.objectContaining({ service_name: 'auth' })],
      });
    });

    it('filters by logger', async () => {
      const { client, db } = await connectedClient();
      await db.createLog({ ...minimalLog, logger: 'winston' });
      await db.createLog({ ...minimalLog, logger: 'pino' });
      const result = await client.callTool({
        name: 'search_logs',
        arguments: { logger: 'winston' },
      });
      expect(parseJsonResult(result.content)).toMatchObject({
        data: [expect.objectContaining({ logger: 'winston' })],
      });
    });

    it('filters by q via FTS5', async () => {
      const { client, db } = await connectedClient();
      await db.createLog({ ...minimalLog, message: 'payment failed' });
      await db.createLog({ ...minimalLog, message: 'user signed in' });
      const result = await client.callTool({
        name: 'search_logs',
        arguments: { q: 'payment' },
      });
      expect(parseJsonResult(result.content)).toMatchObject({
        data: [expect.objectContaining({ message: 'payment failed' })],
      });
    });

    it('finds matches in error fields via q', async () => {
      const { client, db } = await connectedClient();
      await db.createLog({
        ...minimalLog,
        error: { message: 'kaboom', type: 'TimeoutError' },
      });
      await db.createLog(minimalLog);
      const result = await client.callTool({
        name: 'search_logs',
        arguments: { q: 'TimeoutError' },
      });
      expect(parseJsonResult(result.content)).toMatchObject({
        data: [
          expect.objectContaining({
            error: expect.objectContaining({ type: 'TimeoutError' }),
          }),
        ],
      });
    });

    it('finds matches in nested attributes via q', async () => {
      const { client, db } = await connectedClient();
      await db.createLog({
        ...minimalLog,
        attributes: { user: { id: 'alice' } },
      });
      await db.createLog({
        ...minimalLog,
        attributes: { user: { id: 'bob' } },
      });
      const result = await client.callTool({
        name: 'search_logs',
        arguments: { q: 'alice' },
      });
      expect(parseJsonResult(result.content)).toMatchObject({
        data: [
          expect.objectContaining({
            attributes: { user: { id: 'alice' } },
          }),
        ],
      });
    });

    it('advances pages via cursor', async () => {
      const { client, db } = await connectedClient();
      for (let i = 0; i < 4; i++) await db.createLog(minimalLog);
      const page1 = await client.callTool({
        name: 'search_logs',
        arguments: { limit: 2 },
      });
      expect(parseJsonResult(page1.content)).toMatchObject({
        data: [expect.anything(), expect.anything()],
        next_cursor: expect.stringMatching(/^\d+:\d+$/),
      });

      const cursor = parseJsonResult(page1.content).next_cursor;
      const page2 = await client.callTool({
        name: 'search_logs',
        arguments: { limit: 2, cursor },
      });
      expect(parseJsonResult(page2.content)).toMatchObject({
        data: [expect.anything(), expect.anything()],
        next_cursor: null,
      });
    });

    it('returns isError when both cursor and offset are provided', async () => {
      const { client } = await connectedClient();
      const result = await client.callTool({
        name: 'search_logs',
        arguments: { cursor: '1000:1', offset: 10 },
      });
      expect(result.isError).toBe(true);
    });

    it('retries invalid FTS5 as a literal phrase instead of erroring', async () => {
      const { client, db } = await connectedClient();
      await db.createLog({
        ...minimalLog,
        attributes: { request_id: 'key-2024-q1' },
      });
      const result = await client.callTool({
        name: 'search_logs',
        arguments: { q: 'key-2024-q1' },
      });
      expect(result.isError).toBeFalsy();
      expect(parseJsonResult(result.content)).toMatchObject({
        data: [
          expect.objectContaining({
            attributes: { request_id: 'key-2024-q1' },
          }),
        ],
      });
    });
  });

  it.each([{ servce_name: 'auth' }, { after_id: null }, { from: null }])(
    'rejects the search arguments %j instead of searching more widely',
    async (args) => {
      const { client } = await connectedClient();
      const result = await client.callTool({
        name: 'search_logs',
        arguments: args,
      });
      expect(result.isError).toBe(true);
    },
  );

  it('matches a name holding a comma exactly, alone or in an array', async () => {
    const { client, db } = await connectedClient();
    for (const name of ['worker,eu', 'worker', 'eu']) {
      await db.createLog({ ...minimalLog, service_name: name, level: name });
    }
    for (const args of [
      { service_name: 'worker,eu' },
      { level: ['worker,eu'] },
    ]) {
      const result = await client.callTool({
        name: 'search_logs',
        arguments: args,
      });
      expect(parseJsonResult(result.content).data).toEqual([
        expect.objectContaining({ service_name: 'worker,eu' }),
      ]);
    }
  });

  it('keeps text valid when it shortens in the middle of an emoji', async () => {
    const { client, db } = await connectedClient();
    await db.createLog({ ...minimalLog, message: `${'a'.repeat(499)}💡💡` });
    const result = await client.callTool({
      name: 'search_logs',
      arguments: {},
    });
    const [log] = parseJsonResult(result.content).data;
    expect(log.message).toContain('[truncated');
    expect(log.message.isWellFormed()).toBe(true);
  });

  it('does not offer tool list changes, which never happen', async () => {
    const { client } = await connectedClient();
    expect(client.getServerCapabilities()?.tools).toEqual({
      listChanged: false,
    });
  });

  it('rejects filters on describe_logs instead of ignoring them', async () => {
    const { client } = await connectedClient();
    const result = await client.callTool({
      name: 'describe_logs',
      arguments: { level: 'fatal' },
    });
    expect(result.isError).toBe(true);
  });

  it('shortens long values in search results only', async () => {
    const { client, db } = await connectedClient();
    const stack = 'x'.repeat(5000);
    await db.createLog({ ...minimalLog, error: { stack } });
    const found = await client.callTool({ name: 'search_logs', arguments: {} });
    const whole = await client.callTool({
      name: 'get_log_by_id',
      arguments: { id: 1 },
    });
    expect(parseJsonResult(found.content).data[0].error.stack).toMatch(
      /^x{500}… \[truncated/,
    );
    expect(parseJsonResult(whole.content).error.stack).toBe(stack);
  });

  it('keeps database errors from the model', async () => {
    const { client, db } = await connectedClient();
    const print = vi.spyOn(console, 'error').mockReturnValue();
    onTestFinished(() => print.mockRestore());
    db.close();
    for (const [name, args] of [
      ['describe_logs', {}],
      ['search_logs', {}],
      ['get_log_by_id', { id: 1 }],
    ] as const) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).not.toMatch(/select/i);
    }
    expect(print).toHaveBeenCalledTimes(3);
  });

  describe('get_log_by_id', () => {
    it('returns the log when it exists', async () => {
      const { client, db } = await connectedClient();
      await db.createLog(minimalLog);
      const result = await client.callTool({
        name: 'get_log_by_id',
        arguments: { id: 1 },
      });
      expect(parseJsonResult(result.content)).toMatchObject({
        id: 1,
        message: 'hello',
      });
    });

    it('returns isError when the log does not exist', async () => {
      const { client } = await connectedClient();
      const result = await client.callTool({
        name: 'get_log_by_id',
        arguments: { id: 999 },
      });
      expect(result.isError).toBe(true);
    });
  });
});
