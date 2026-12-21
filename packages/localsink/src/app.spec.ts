import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { drizzle } from 'drizzle-orm/libsql';
import { http, HttpResponse } from 'msw/http';
import { setupServer } from 'msw/node';

import {
  licenseActivationSchema,
  licenseStatusSchema,
  logMetaSchema,
  logPageSchema,
} from '@localsink/contract';

import type { CreateAppOptions } from './app.ts';
import { createApp } from './app.ts';
import { makeDatabase } from './database.ts';
import { openLicenseManager } from './license/manager.ts';
import { applySchema } from './migrate.ts';

async function createTestApp(options?: CreateAppOptions) {
  const client = drizzle(':memory:');
  await applySchema(client);
  const db = makeDatabase(client);
  onTestFinished(() => db.close());
  return { app: createApp(db, options), db };
}

// Stand-in for a built packages/web/dist: index.html plus a hashed asset.
function createStaticDir() {
  const dir = mkdtempSync(join(tmpdir(), 'localsink-static-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>spa</title>');
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets', 'app-abc123.js'), 'export default 1;\n');
  return dir;
}

const minimalPayload = {
  service_name: 'svc',
  timestamp: 1000,
  level: 'info',
  message: 'hello',
};

describe('GET /api/logs', () => {
  it('pages by arrival across negative timestamps and sparse matches', async () => {
    const { app, db } = await createTestApp();
    for (const [timestamp, service_name] of [
      [-2, 'api'],
      [5, 'other'],
      [-1, 'api'],
    ] as const)
      await db.createLog({ ...minimalPayload, timestamp, service_name });
    const url = '/api/logs?order=id&limit=1&service_name=api';
    const first = logPageSchema.parse(await (await app.request(url)).json());
    expect(first.next_cursor).toBe('0:3');
    const older = logPageSchema.parse(
      await (await app.request(url + '&cursor=0:3')).json(),
    );
    expect(older.data.map((row) => row.id)).toEqual([1]);
    const newer = logPageSchema.parse(
      await (await app.request(url + '&after_id=1')).json(),
    );
    expect(newer.data.map((row) => row.id)).toEqual([3]);
    expect((await app.request('/api/logs?order=bogus')).status).toBe(400);
  });

  it('returns 200 with envelope when no logs exist', async () => {
    const { app } = await createTestApp();
    const res = await app.request('/api/logs');
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      data: [],
      next_cursor: null,
      has_more: false,
    });
  });

  it('returns 200 with envelope when rows exist, ordered timestamp DESC id DESC', async () => {
    const { app, db } = await createTestApp();
    await db.createLog(minimalPayload);
    await db.createLog({ ...minimalPayload, message: 'world' });
    const res = await app.request('/api/logs');
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      data: [
        expect.objectContaining({ message: 'world' }),
        expect.objectContaining({ message: 'hello' }),
      ],
      next_cursor: null,
    });
  });

  describe('query params', () => {
    it('filters by service_name', async () => {
      const { app, db } = await createTestApp();
      await db.createLog({ ...minimalPayload, service_name: 'auth' });
      await db.createLog({ ...minimalPayload, service_name: 'payments' });
      const res = await app.request('/api/logs?service_name=auth');
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({
        data: [expect.objectContaining({ service_name: 'auth' })],
      });
    });

    it('filters by multiple service_name values (repeated param)', async () => {
      const { app, db } = await createTestApp();
      await db.createLog({ ...minimalPayload, service_name: 'auth' });
      await db.createLog({ ...minimalPayload, service_name: 'payments' });
      await db.createLog({ ...minimalPayload, service_name: 'web' });
      const res = await app.request(
        '/api/logs?service_name=auth&service_name=web',
      );
      expect(res.status).toBe(200);
      const page = logPageSchema.parse(await res.json());
      expect(page.data.map((r) => r.service_name).toSorted()).toEqual([
        'auth',
        'web',
      ]);
    });

    it('filters by multiple service_name values (comma-separated)', async () => {
      const { app, db } = await createTestApp();
      await db.createLog({ ...minimalPayload, service_name: 'auth' });
      await db.createLog({ ...minimalPayload, service_name: 'payments' });
      await db.createLog({ ...minimalPayload, service_name: 'web' });
      const res = await app.request('/api/logs?service_name=auth,%20web');
      expect(res.status).toBe(200);
      const page = logPageSchema.parse(await res.json());
      expect(page.data.map((r) => r.service_name).toSorted()).toEqual([
        'auth',
        'web',
      ]);
    });

    it('filters by level', async () => {
      const { app, db } = await createTestApp();
      await db.createLog({ ...minimalPayload, level: 'error' });
      await db.createLog({ ...minimalPayload, level: 'info' });
      const res = await app.request('/api/logs?level=error');
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({
        data: [expect.objectContaining({ level: 'error' })],
      });
    });

    it('filters by logger', async () => {
      const { app, db } = await createTestApp();
      await db.createLog({ ...minimalPayload, logger: 'winston' });
      await db.createLog({ ...minimalPayload, logger: 'pino' });
      const res = await app.request('/api/logs?logger=winston');
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({
        data: [expect.objectContaining({ logger: 'winston' })],
      });
    });

    it('respects limit and returns a string next_cursor on a full page', async () => {
      const { app, db } = await createTestApp();
      for (let i = 0; i < 3; i++) await db.createLog(minimalPayload);
      const res = await app.request('/api/logs?limit=2');
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({
        data: [expect.anything(), expect.anything()],
        next_cursor: expect.stringMatching(/^\d+:\d+$/),
      });
    });

    it('advances pages using the cursor', async () => {
      const { app, db } = await createTestApp();
      for (let i = 0; i < 4; i++) await db.createLog(minimalPayload);
      // Compute the cursor that page 1 (limit=2) would return — the 2nd row in
      // (timestamp DESC, id DESC) order, encoded as `<timestamp>:<id>`.
      const { data: allLogs } = await db.findLogs({ limit: 50 });
      const secondRow = allLogs[1];
      if (!secondRow) throw new Error('expected at least 2 logs');
      const cursor = `${String(secondRow.timestamp)}:${String(secondRow.id)}`;
      const res = await app.request(`/api/logs?limit=2&cursor=${cursor}`);
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({
        data: [expect.anything(), expect.anything()],
        next_cursor: null,
      });
    });

    it('pages through rows stored with negative timestamps before ingestion rejected them', async () => {
      const { app, db } = await createTestApp();
      // Written directly: the HTTP route no longer accepts these.
      for (const timestamp of [-2, -1, 5])
        await db.createLog({ ...minimalPayload, timestamp });
      const ids: number[] = [];
      let url = '/api/logs?limit=1';
      for (;;) {
        const res = await app.request(url);
        expect(res.status).toBe(200);
        const page = logPageSchema.parse(await res.json());
        ids.push(...page.data.map((row) => row.id));
        if (page.next_cursor === null) break;
        url = `/api/logs?limit=1&cursor=${page.next_cursor}`;
      }
      expect(ids).toEqual([3, 2, 1]);
    });

    it('returns 400 when both cursor and offset are provided', async () => {
      const { app } = await createTestApp();
      const res = await app.request('/api/logs?cursor=1000:1&offset=10');
      expect(res.status).toBe(400);
      await expect(res.json()).resolves.toMatchObject({
        error: 'Invalid request.',
        issues: expect.arrayContaining([
          expect.objectContaining({
            message: 'Cannot use both cursor and offset.',
          }),
        ]),
      });
    });

    it('returns 400 when after_id is empty (does not silently switch to forward-polling mode)', async () => {
      const { app } = await createTestApp();
      const res = await app.request('/api/logs?after_id=');
      expect(res.status).toBe(400);
    });

    it('returns 400 when both after_id and cursor are provided', async () => {
      const { app } = await createTestApp();
      const res = await app.request('/api/logs?after_id=5&cursor=1000:1');
      expect(res.status).toBe(400);
      await expect(res.json()).resolves.toMatchObject({
        error: 'Invalid request.',
        issues: expect.arrayContaining([
          expect.objectContaining({
            message: 'Cannot use both after_id and cursor.',
          }),
        ]),
      });
    });

    it('returns logs with id > after_id ordered ASC', async () => {
      const { app, db } = await createTestApp();
      await db.createLog({ ...minimalPayload, message: 'first' });
      await db.createLog({ ...minimalPayload, message: 'second' });
      await db.createLog({ ...minimalPayload, message: 'third' });
      const { data: all } = await db.findLogs({ limit: 50 });
      const second = all.find((r) => r.message === 'second');
      if (!second) throw new Error('expected second row');
      const res = await app.request(`/api/logs?after_id=${String(second.id)}`);
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({
        data: [expect.objectContaining({ message: 'third' })],
        next_cursor: null,
      });
    });

    it('returns 400 when cursor has an invalid format', async () => {
      const { app } = await createTestApp();
      const res = await app.request('/api/logs?cursor=not-a-cursor');
      expect(res.status).toBe(400);
    });

    it('returns 400 when limit is non-numeric', async () => {
      const { app } = await createTestApp();
      const res = await app.request('/api/logs?limit=abc');
      expect(res.status).toBe(400);
    });

    it('returns 400 when limit exceeds 500', async () => {
      const { app } = await createTestApp();
      const res = await app.request('/api/logs?limit=501');
      expect(res.status).toBe(400);
    });

    it('returns 400 when service_name is empty', async () => {
      const { app } = await createTestApp();
      const res = await app.request('/api/logs?service_name=');
      expect(res.status).toBe(400);
    });

    it('filters by q via FTS5', async () => {
      const { app, db } = await createTestApp();
      await db.createLog({ ...minimalPayload, message: 'payment failed' });
      await db.createLog({ ...minimalPayload, message: 'user signed in' });
      const res = await app.request('/api/logs?q=payment');
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({
        data: [expect.objectContaining({ message: 'payment failed' })],
      });
    });

    it('finds matches in error fields via q', async () => {
      const { app, db } = await createTestApp();
      await db.createLog({
        ...minimalPayload,
        message: 'request finished',
        error: { message: 'connection timeout', type: 'TimeoutError' },
      });
      await db.createLog({ ...minimalPayload, message: 'request finished' });
      const res = await app.request('/api/logs?q=TimeoutError');
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({
        data: [
          expect.objectContaining({
            error: expect.objectContaining({ type: 'TimeoutError' }),
          }),
        ],
      });
    });

    it('finds matches in nested attributes via q', async () => {
      const { app, db } = await createTestApp();
      await db.createLog({
        ...minimalPayload,
        message: 'processed order',
        attributes: { user: { name: 'alice', region: 'us-east' } },
      });
      await db.createLog({
        ...minimalPayload,
        message: 'processed order',
        attributes: { user: { name: 'bob' } },
      });
      const res = await app.request('/api/logs?q=alice');
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({
        data: [
          expect.objectContaining({
            attributes: { user: { name: 'alice', region: 'us-east' } },
          }),
        ],
      });
    });

    it('ANDs q with other filters', async () => {
      const { app, db } = await createTestApp();
      await db.createLog({
        ...minimalPayload,
        service_name: 'auth',
        message: 'login failed',
      });
      await db.createLog({
        ...minimalPayload,
        service_name: 'payments',
        message: 'login failed',
      });
      const res = await app.request('/api/logs?q=failed&service_name=auth');
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({
        data: [
          expect.objectContaining({
            service_name: 'auth',
            message: 'login failed',
          }),
        ],
      });
    });

    it('returns 400 when q is empty', async () => {
      const { app } = await createTestApp();
      const res = await app.request('/api/logs?q=');
      expect(res.status).toBe(400);
    });

    it('returns 400 when q is whitespace-only', async () => {
      const { app } = await createTestApp();
      const res = await app.request('/api/logs?q=%20%20%20');
      expect(res.status).toBe(400);
    });

    it('retries invalid FTS5 as a literal phrase (200, not 400/500)', async () => {
      const { app, db } = await createTestApp();
      await db.createLog({
        ...minimalPayload,
        attributes: { request_id: 'key-2024-q1' },
      });
      const res = await app.request(
        `/api/logs?q=${encodeURIComponent('key-2024-q1')}`,
      );
      expect(res.status).toBe(200);
      const page = logPageSchema.parse(await res.json());
      expect(page.data).toHaveLength(1);
    });
  });
});

describe('GET /api/logs/:id', () => {
  it('returns 200 with the log when it exists', async () => {
    const { app, db } = await createTestApp();
    await db.createLog(minimalPayload);
    const res = await app.request('/api/logs/1');
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      id: 1,
      message: 'hello',
    });
  });

  it('returns 404 when no log has that id', async () => {
    const { app } = await createTestApp();
    const res = await app.request('/api/logs/999');
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({
      error: 'Log with ID 999 not found.',
    });
  });

  it('returns 400 with cleaned-up error shape when the id is not a valid number', async () => {
    const { app } = await createTestApp();
    const res = await app.request('/api/logs/abc');
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: 'Invalid request.',
      issues: expect.any(Array),
    });
  });
});

describe('POST /api/logs', () => {
  it('returns 201 and persists the log', async () => {
    const { app, db } = await createTestApp();
    const res = await app.request('/api/logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(minimalPayload),
    });
    expect(res.status).toBe(201);
    await expect(db.findLogById(1)).resolves.toMatchObject(minimalPayload);
  });

  it('returns 400 with cleaned-up error shape when required fields are missing', async () => {
    const { app } = await createTestApp();
    const res = await app.request('/api/logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'missing required fields' }),
    });
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: 'Invalid request.',
      issues: expect.any(Array),
    });
  });

  it('returns 400 when the body is not JSON', async () => {
    const { app } = await createTestApp();
    const res = await app.request('/api/logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not json',
    });
    expect(res.status).toBe(400);
  });

  it('returns 400 when attributes is not an object', async () => {
    const { app } = await createTestApp();
    const res = await app.request('/api/logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...minimalPayload, attributes: 'not-an-object' }),
    });
    expect(res.status).toBe(400);
  });

  it('accepts the epoch and rejects timestamps before it', async () => {
    const { app, db } = await createTestApp();
    const post = (timestamp: number) =>
      app.request('/api/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...minimalPayload, timestamp }),
      });
    expect((await post(0)).status).toBe(201);
    expect((await post(-1)).status).toBe(400);
    expect((await db.findLogs({ limit: 10 })).data).toHaveLength(1);
  });

  it('returns 400 when error is not an object', async () => {
    const { app } = await createTestApp();
    const res = await app.request('/api/logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...minimalPayload, error: 42 }),
    });
    expect(res.status).toBe(400);
  });
});

describe('GET /api/logs/meta', () => {
  it('returns 200 with zero-state shape when table is empty', async () => {
    const { app } = await createTestApp();
    const res = await app.request('/api/logs/meta');
    expect(res.status).toBe(200);
    expect(logMetaSchema.parse(await res.json())).toEqual({
      total: 0,
      services: [],
      levels: [],
      loggers: [],
      timestamp_range: null,
    });
  });

  it('returns 200 with populated shape after seeding', async () => {
    const { app, db } = await createTestApp();
    await db.createLog({
      ...minimalPayload,
      service_name: 'auth',
      level: 'error',
      logger: 'winston',
    });
    await db.createLog({
      ...minimalPayload,
      service_name: 'payments',
      level: 'info',
      logger: null,
    });
    const res = await app.request('/api/logs/meta');
    expect(res.status).toBe(200);
    expect(logMetaSchema.parse(await res.json())).toMatchObject({
      total: 2,
      services: ['auth', 'payments'],
      levels: ['error', 'info'],
      loggers: ['winston'],
      timestamp_range: expect.objectContaining({
        min: expect.any(Number),
        max: expect.any(Number),
      }),
    });
  });

  it('is not handled by the /:id route (router-ordering regression)', async () => {
    const { app } = await createTestApp();
    const res = await app.request('/api/logs/meta');
    expect(res.status).toBe(200);
    expect(logMetaSchema.parse(await res.json())).toMatchObject({
      total: expect.any(Number),
    });
  });
});

describe('POST /mcp', () => {
  it('serves the 2026-07-28 revision to a client pinned to it', async () => {
    const { app, db } = await createTestApp();
    await db.createLog(minimalPayload);

    const client = new Client(
      { name: 'test', version: '0.0.0' },
      { versionNegotiation: { mode: { pin: '2026-07-28' } } },
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
        fetch: async (url, init) => app.request(url, init),
      }),
    );
    onTestFinished(() => client.close());

    expect(client.getProtocolEra()).toBe('modern');
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).toSorted()).toEqual([
      'describe_logs',
      'get_log_by_id',
      'search_logs',
    ]);
    const result = await client.callTool({
      name: 'describe_logs',
      arguments: {},
    });
    expect(result.content).toEqual([
      { type: 'text', text: expect.stringContaining('"total":1') },
    ]);
  });
});

async function createLicensedApp(envKey?: string) {
  const configDir = mkdtempSync(join(tmpdir(), 'localsink-license-'));
  onTestFinished(() => rmSync(configDir, { recursive: true, force: true }));
  const license = await openLicenseManager({
    version: '1.2.3',
    configDir,
    envKey,
    log: () => undefined,
  });
  onTestFinished(() => license.close());
  return createTestApp({ license });
}

function putLicense(key: string) {
  return {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key }),
  };
}

// Bodyless, as the UI sends them. csrf() refuses a bodyless write that has
// neither header a browser adds, so these carry the one the UI's would.
function fromUi(method: 'POST' | 'DELETE') {
  return { method, headers: { 'Sec-Fetch-Site': 'same-origin' } };
}

describe('/api/license', () => {
  const KEY = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const answer = {
    valid: true,
    customer: 'Acme',
    seats: 5,
    plan: 'commercial',
    starts_at: 1_700_000_000,
    expires_at: 4_000_000_000,
    checked_at: 1_700_000_000,
  };

  // The licensing service, answering every key as valid.
  const licensing = setupServer(
    http.post('https://licensing.localsink.io/v1/validate', () =>
      HttpResponse.json(answer),
    ),
  );
  beforeAll(() => licensing.listen({ onUnhandledFrame: 'error' }));
  afterAll(() => licensing.close());

  it('is not served without a license manager', async () => {
    const { app } = await createTestApp();
    const res = await app.request('/api/license');
    expect(res.status).toBe(404);
  });

  it('reports Community Edition with no key, uncached', async () => {
    const { app } = await createLicensedApp();
    const res = await app.request('/api/license');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(licenseStatusSchema.parse(await res.json())).toMatchObject({
      edition: 'community',
      source: 'none',
    });
  });

  it('activates, checks and removes a key', async () => {
    const { app } = await createLicensedApp();

    const activated = await app.request('/api/license', putLicense(KEY));
    expect(activated.status).toBe(200);
    expect(licenseActivationSchema.parse(await activated.json())).toMatchObject(
      {
        outcome: 'activated',
        status: { edition: 'licensed', customer: 'Acme', key_hint: '950e' },
      },
    );

    const checked = await app.request('/api/license/check', fromUi('POST'));
    expect(licenseStatusSchema.parse(await checked.json())).toMatchObject({
      edition: 'licensed',
    });

    const removed = await app.request('/api/license', fromUi('DELETE'));
    expect(licenseStatusSchema.parse(await removed.json())).toMatchObject({
      edition: 'community',
      source: 'none',
    });
  });

  it('normalizes a pasted key', async () => {
    const { app } = await createLicensedApp();
    const res = await app.request(
      '/api/license',
      putLicense(`  ${KEY.toUpperCase()}\n`),
    );
    expect(licenseActivationSchema.parse(await res.json())).toMatchObject({
      outcome: 'activated',
    });
  });

  it('never returns the full key', async () => {
    const { app } = await createLicensedApp();
    const activated = await app.request('/api/license', putLicense(KEY));
    const status = await app.request('/api/license');
    expect(await activated.text()).not.toContain(KEY.slice(0, 8));
    expect(await status.text()).not.toContain(KEY.slice(0, 8));
  });

  it('returns 400 for something that is not a key', async () => {
    const { app } = await createLicensedApp();
    const res = await app.request('/api/license', putLicense('not-a-key'));
    expect(res.status).toBe(400);
  });

  it('returns 409 for activation and removal under LOCALSINK_LICENSE_KEY', async () => {
    const { app } = await createLicensedApp(KEY);
    expect((await app.request('/api/license', putLicense(KEY))).status).toBe(
      409,
    );
    expect((await app.request('/api/license', fromUi('DELETE'))).status).toBe(
      409,
    );
  });
});

describe('cross-origin requests', () => {
  const FOREIGN = 'https://evil.example';

  it('lets a browser app on another localhost port send logs', async () => {
    const { app } = await createTestApp();
    const res = await app.request('/api/logs', {
      method: 'POST',
      headers: {
        Origin: 'http://localhost:5173',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(minimalPayload),
    });
    expect(res.status).toBe(201);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });

  it.each([FOREIGN, 'null'])(
    'refuses logs from a page on %s, which an agent could later read',
    async (origin) => {
      const { app, db } = await createTestApp();
      const res = await app.request('/api/logs', {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(minimalPayload),
      });
      expect(res.status).toBe(403);
      expect((await db.getMeta()).total).toBe(0);
    },
  );

  it.each([
    ['http://localhost:5173', 204, '*'],
    [FOREIGN, 403, null],
  ])(
    'answers the preflight for sending logs from %s with %i',
    async (origin, status, allowed) => {
      const { app } = await createTestApp();
      const res = await app.request('/api/logs', {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type',
        },
      });
      expect(res.status).toBe(status);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe(allowed);
    },
  );

  it('lets a page on a trusted origin send logs, and only that origin', async () => {
    const trusted = 'https://myapp.test';
    const { app } = await createTestApp({ ingestOrigins: [trusted] });
    for (const [origin, preflight, post] of [
      [trusted, 204, 201],
      ['https://myapp.test:8443', 403, 403],
      [FOREIGN, 403, 403],
      ['null', 403, 403],
    ] as const) {
      const headers = { Origin: origin, 'Content-Type': 'application/json' };
      const asked = await app.request('/api/logs', {
        method: 'OPTIONS',
        headers,
      });
      const sent = await app.request('/api/logs', {
        method: 'POST',
        headers,
        body: JSON.stringify(minimalPayload),
      });
      expect([origin, asked.status, sent.status]).toEqual([
        origin,
        preflight,
        post,
      ]);
    }
    // Trusted to write logs, not to read them over MCP.
    const mcp = await app.request('/mcp', {
      method: 'POST',
      headers: { Origin: trusted },
    });
    expect(mcp.status).toBe(403);
  });

  it("doesn't share logs with another origin", async () => {
    const { app } = await createTestApp();
    const res = await app.request('/api/logs', {
      headers: { Origin: FOREIGN },
    });
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});

describe('allowedHosts', () => {
  it('answers a listed host', async () => {
    const { app } = await createTestApp({ allowedHosts: ['localhost'] });
    const res = await app.request('http://localhost:3000/api/logs');
    expect(res.status).toBe(200);
  });

  it('rejects any other, as a DNS-rebound page would send', async () => {
    const { app } = await createTestApp({ allowedHosts: ['localhost'] });
    const res = await app.request('http://evil.example:3000/api/logs');
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toEqual({ error: 'Host not allowed.' });
  });

  it('answers any host when omitted', async () => {
    const { app } = await createTestApp();
    const res = await app.request('http://localsink:3000/api/logs');
    expect(res.status).toBe(200);
  });
});

describe('unmatched routes', () => {
  it('returns a JSON 404 for an unknown /api path', async () => {
    const { app } = await createTestApp();
    const res = await app.request('/api/nope');
    expect(res.status).toBe(404);
    expect(res.headers.get('Content-Type')).toContain('application/json');
    await expect(res.json()).resolves.toEqual({ error: 'Not found.' });
  });

  it.each([
    ['https://evil.example', 403],
    ['null', 403],
    ['http://localhost:3000', 200],
  ])('answers /mcp from Origin %s with %i', async (origin, status) => {
    const { app } = await createTestApp();
    const res = await app.request('/mcp', {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(res.status).toBe(status);
  });

  it.each([
    ['DELETE', {}, 405],
    ['POST', { 'Content-Type': 'text/plain' }, 415],
  ])('lets the SDK refuse %s /mcp with %j', async (method, headers, status) => {
    const { app } = await createTestApp();
    const res = await app.request('/mcp', { method, headers });
    expect(res.status).toBe(status);
  });

  it('returns a JSON 404 for an unknown /mcp path', async () => {
    const { app } = await createTestApp();
    const res = await app.request('/mcp/nope');
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ error: 'Not found.' });
  });
});

describe('static asset serving', () => {
  it('serves index.html at the root', async () => {
    const { app } = await createTestApp({ staticDir: createStaticDir() });
    const res = await app.request('/');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/html');
    await expect(res.text()).resolves.toContain('<title>spa</title>');
  });

  it('serves hashed assets with their own content type', async () => {
    const { app } = await createTestApp({ staticDir: createStaticDir() });
    const res = await app.request('/assets/app-abc123.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('javascript');
  });

  it('falls back to index.html for client-side routes', async () => {
    const { app } = await createTestApp({ staticDir: createStaticDir() });
    const res = await app.request('/some/client/route');
    expect(res.status).toBe(200);
    await expect(res.text()).resolves.toContain('<title>spa</title>');
  });

  // The fallback must not swallow API 404s — an API client asking for a
  // mistyped path should get JSON, not the SPA shell with a 200.
  it('keeps unmatched /api paths as JSON 404s', async () => {
    const { app } = await createTestApp({ staticDir: createStaticDir() });
    const res = await app.request('/api/nope');
    expect(res.status).toBe(404);
    expect(res.headers.get('Content-Type')).toContain('application/json');
    await expect(res.json()).resolves.toEqual({ error: 'Not found.' });
  });

  it('still serves the API when static serving is on', async () => {
    const { app, db } = await createTestApp({ staticDir: createStaticDir() });
    await db.createLog(minimalPayload);
    const res = await app.request('/api/logs');
    expect(res.status).toBe(200);
    expect(logPageSchema.parse(await res.json()).data).toHaveLength(1);
  });

  // Guards the four existing call sites that pass no options.
  it('serves no static content when staticDir is omitted', async () => {
    const { app } = await createTestApp();
    expect((await app.request('/')).status).toBe(404);
    expect((await app.request('/index.html')).status).toBe(404);
  });
});
