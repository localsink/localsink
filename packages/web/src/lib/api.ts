import type {
  LicenseActivation,
  LicenseStatus,
  LogMeta,
  LogPage,
} from '@localsink/contract';
import { decodeCursor, encodeIdCursor } from '@localsink/contract/wire';

export type LogQuery = {
  service_name?: string[];
  level?: string[];
  q?: string;
  order?: 'id';
  limit?: number;
  cursor?: string;
  after_id?: number;
};

function buildQuery(query: LogQuery): string {
  const params = new URLSearchParams();
  for (const service of query.service_name ?? []) {
    params.append('service_name', service);
  }
  for (const level of query.level ?? []) {
    params.append('level', level);
  }
  if (query.order) params.set('order', query.order);
  if (query.q) params.set('q', query.q);
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.after_id !== undefined) {
    params.set('after_id', String(query.after_id));
  }
  return params.toString();
}

// The CLI ships both ends of this contract together. Verify full response
// shapes in contract tests and check the pagination invariants at runtime.
async function request<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok)
    throw new Error(
      `Request failed: ${response.status} ${response.statusText}`,
    );
  const body: unknown = await response.json();
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw new Error('Expected a JSON object');
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Trusted same-version API boundary.
  return body as T;
}

export async function fetchLogs(
  query: LogQuery = {},
  signal?: AbortSignal,
): Promise<LogPage> {
  const search = buildQuery(query);
  const page = await request<LogPage>(
    `/api/logs${search ? `?${search}` : ''}`,
    { signal: signal ?? null },
  );
  if (
    !Array.isArray(page.data) ||
    typeof page.has_more !== 'boolean' ||
    (page.next_cursor !== null && typeof page.next_cursor !== 'string') ||
    (page.has_more && !page.data.length)
  ) {
    throw new Error('Invalid log page');
  }
  // A malformed page must never stall a drain or introduce duplicate keys.
  let previous =
    query.after_id ??
    (query.order === 'id' && query.cursor
      ? decodeCursor(query.cursor).id
      : undefined);
  for (const row of page.data) {
    if (
      typeof row !== 'object' ||
      row === null ||
      !Number.isSafeInteger(row.id) ||
      row.id <= 0 ||
      (previous !== undefined &&
        (query.after_id !== undefined
          ? row.id <= previous
          : row.id >= previous))
    ) {
      throw new Error('Invalid log order');
    }
    if (query.order === 'id' || query.after_id !== undefined) previous = row.id;
  }
  // Only backward pages can have a cursor. Forward polling continues
  // from the last delivered ID even on a truncated page.
  const last = page.data.at(-1);
  if (query.after_id !== undefined || !page.has_more) {
    if (page.next_cursor !== null) throw new Error('Unexpected log cursor');
  } else if (
    !page.next_cursor ||
    (query.order === 'id' &&
      last &&
      page.next_cursor !== encodeIdCursor(last.id))
  ) {
    throw new Error('Invalid log cursor');
  }
  return page;
}

export function fetchMeta(signal?: AbortSignal) {
  return request<LogMeta>('/api/logs/meta', { signal: signal ?? null });
}

export function fetchLicense(signal?: AbortSignal) {
  return request<LicenseStatus>('/api/license', { signal: signal ?? null });
}

export function activateLicense(key: string) {
  return request<LicenseActivation>('/api/license', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key }),
  });
}

export function checkLicense() {
  return request<LicenseStatus>('/api/license/check', { method: 'POST' });
}

export function removeLicense() {
  return request<LicenseStatus>('/api/license', { method: 'DELETE' });
}
