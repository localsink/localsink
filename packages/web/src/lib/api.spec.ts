import { worker } from '@/mocks/browser.ts';
import { communityLicense } from '@/mocks/handlers.ts';
import { http, HttpResponse } from 'msw/http';
import { expect, test } from 'vitest';

import {
  logPageSchema,
  logMetaSchema,
  licenseStatusSchema,
  licenseActivationSchema,
} from '@localsink/contract';
import { sampleLogs } from '@localsink/contract/fixtures';

import * as api from './api.ts';

// Exercise the shared schemas on successful responses without importing them in production.
const fetchLogs = async (...args: Parameters<typeof api.fetchLogs>) =>
  logPageSchema.parse(await api.fetchLogs(...args));

const expectedServices = [
  ...new Set(sampleLogs.map((log) => log.service_name)),
];
const expectedLevels = [...new Set(sampleLogs.map((log) => log.level))];

test('meta reports totals and the distinct facet values', async () => {
  const meta = logMetaSchema.parse(await api.fetchMeta());

  expect(meta.total).toBe(sampleLogs.length);
  expect(meta.services).toEqual(expectedServices);
  expect(meta.levels).toEqual(expectedLevels);
});

test('logs come back newest-first (timestamp DESC, id DESC)', async () => {
  const page = await fetchLogs({ limit: 100 });

  const keys = page.data.map((row) => [row.timestamp, row.id] as const);
  const sorted = [...keys].toSorted((a, b) => b[0] - a[0] || b[1] - a[1]);
  expect(keys).toEqual(sorted);
});

test('service_name filters to that service', async () => {
  const page = await fetchLogs({ service_name: ['api'], limit: 100 });

  expect(page.data.length).toBeGreaterThan(0);
  expect(page.data.every((row) => row.service_name === 'api')).toBe(true);
  expect(page.data.length).toBe(
    sampleLogs.filter((log) => log.service_name === 'api').length,
  );
});

test('multiple service_name values are OR-ed within the group', async () => {
  const two = expectedServices.slice(0, 2);
  const set = new Set(two);
  const page = await fetchLogs({ service_name: two, limit: 100 });

  expect(page.data.every((row) => set.has(row.service_name))).toBe(true);
  expect(page.data.length).toBe(
    sampleLogs.filter((log) => set.has(log.service_name)).length,
  );
});

test('level filters to that severity', async () => {
  const page = await fetchLogs({ level: ['error'], limit: 100 });

  expect(page.data.every((row) => row.level === 'error')).toBe(true);
  expect(page.data.length).toBe(
    sampleLogs.filter((log) => log.level === 'error').length,
  );
});

test('q narrows results to matching rows', async () => {
  const page = await fetchLogs({ q: 'slow query', limit: 100 });

  expect(page.data.length).toBeGreaterThan(0);
  expect(page.data.length).toBeLessThan(sampleLogs.length);
  expect(page.data.some((row) => row.message.includes('slow query'))).toBe(
    true,
  );
});

test('after_id returns only newer rows, ordered id ASC', async () => {
  const ids = sampleLogs.map((log) => log.id).toSorted((a, b) => a - b);
  const watermark = ids.at(-3);
  if (watermark === undefined) throw new Error('need at least 3 fixtures');

  const page = await fetchLogs({ after_id: watermark, limit: 100 });

  expect(page.data.map((row) => row.id)).toEqual(
    ids.filter((id) => id > watermark),
  );
  expect(page.next_cursor).toBeNull();
  expect(page.has_more).toBe(false);
});

test('limit pages with a cursor that yields a disjoint next page', async () => {
  const page1 = await fetchLogs({ limit: 10 });
  expect(page1.data.length).toBe(10);
  expect(page1.has_more).toBe(true);

  const cursor = page1.next_cursor;
  if (cursor === null) throw new Error('expected a next_cursor');

  const page2 = await fetchLogs({ limit: 10, cursor });
  const firstPageIds = new Set(page1.data.map((row) => row.id));
  expect(page2.data.some((row) => firstPageIds.has(row.id))).toBe(false);
});

test('rejects an empty truncated page and a non-advancing forward page', async () => {
  worker.use(
    http.get('/api/logs', () =>
      HttpResponse.json({ data: [], has_more: true, next_cursor: null }),
    ),
  );
  await expect(api.fetchLogs({ after_id: 10 })).rejects.toThrow(
    'Invalid log page',
  );
  worker.use(
    http.get('/api/logs', () =>
      HttpResponse.json({
        data: [{ id: 10 }],
        has_more: false,
        next_cursor: null,
      }),
    ),
  );
  await expect(api.fetchLogs({ after_id: 10 })).rejects.toThrow(
    'Invalid log order',
  );
});

test('a null row is rejected as an invalid log ID before reading its fields', async () => {
  worker.use(
    http.get('/api/logs', () =>
      HttpResponse.json({ data: [null], has_more: false, next_cursor: null }),
    ),
  );
  await expect(api.fetchLogs({ order: 'id' })).rejects.toThrow(
    'Invalid log order',
  );
});

test('checks license reads, failed activation, refresh and removal against the shared contract', async () => {
  worker.use(
    http.put('/api/license', () =>
      HttpResponse.json({
        outcome: 'rejected',
        reason: 'not_found',
        status: communityLicense,
      }),
    ),
    http.post('/api/license/check', () => HttpResponse.json(communityLicense)),
    http.delete('/api/license', () => HttpResponse.json(communityLicense)),
  );
  expect(licenseStatusSchema.parse(await api.fetchLicense())).toEqual(
    communityLicense,
  );
  const result = licenseActivationSchema.parse(
    await api.activateLicense('0f8fad5b-d9cb-469f-a165-70867728950e'),
  );
  expect(result.reason).toBe('not_found');
  expect(licenseStatusSchema.parse(await api.checkLicense())).toEqual(
    communityLicense,
  );
  expect(licenseStatusSchema.parse(await api.removeLicense())).toEqual(
    communityLicense,
  );
});

test('rejects non-objects, invalid JSON and HTTP failures', async () => {
  for (const [response, error] of [
    [HttpResponse.json(null), 'Expected a JSON object'],
    [HttpResponse.text('invalid'), SyntaxError],
    [new HttpResponse(null, { status: 500 }), 'Request failed: 500'],
  ] as const) {
    worker.use(http.get('/api/logs', () => response));
    await expect(api.fetchLogs()).rejects.toThrow(error);
  }
});

test.each([null, 'bad', '0:11', '100:10'])(
  'rejects a truncated ID page with cursor %s',
  async (next_cursor) => {
    worker.use(
      http.get('/api/logs', () =>
        HttpResponse.json({ data: [{ id: 10 }], has_more: true, next_cursor }),
      ),
    );
    await expect(api.fetchLogs({ order: 'id' })).rejects.toThrow(
      'Invalid log cursor',
    );
  },
);

test('truncated forward pages have no cursor and must advance within the page', async () => {
  const result = await fetchLogs({ after_id: 0, limit: 1, order: 'id' });
  expect(result.has_more).toBe(true);
  expect(result.next_cursor).toBeNull();
  worker.use(
    http.get('/api/logs', () =>
      HttpResponse.json({
        data: [{ id: 10 }, { id: 10 }],
        has_more: true,
        next_cursor: null,
      }),
    ),
  );
  await expect(api.fetchLogs({ after_id: 1 })).rejects.toThrow(
    'Invalid log order',
  );
});
