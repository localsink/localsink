import { expect, test } from 'vitest';

import type { LogPage } from '@localsink/contract';
import { sampleLogs } from '@localsink/contract/fixtures';
import { decodeCursor } from '@localsink/contract/wire';

import { initialTail, MAX_ROWS, pollQuery, tailReducer } from './tail-state.ts';
import type { TailState } from './tail-state.ts';

function page(start: number, count: number, more = false): LogPage {
  const data = Array.from({ length: count }, (_, i) => ({
    ...sampleLogs[0]!,
    id: start + i,
  }));
  return { data, next_cursor: null, has_more: more };
}

function deliver(state: TailState, result: LogPage) {
  if (!state.poll) throw new Error('No active poll');
  let next = tailReducer(state, {
    type: 'polled',
    request: state.poll,
    page: result,
  });
  while (next.poll?.buffered) {
    next = tailReducer(next, {
      type: 'polled',
      request: next.poll,
      page: next.poll.buffered,
    });
  }
  return next;
}

function seed(cursor: string | null = null) {
  const result = page(51, 50);
  return deliver(initialTail({}), {
    ...result,
    data: result.data.toReversed(),
    next_cursor: cursor,
  });
}

test.each([null, '0:51'])(
  'live and pending eviction move the cursor from %s to the new top',
  (cursor) => {
    const live = deliver(seed(cursor), page(101, MAX_ROWS));
    const pending = deliver(
      tailReducer(seed(cursor), { type: 'pin', pinned: false }),
      page(101, MAX_ROWS),
    );
    expect(pending.rows).toHaveLength(50);
    for (const window of [live, tailReducer(pending, { type: 'jump' })]) {
      expect(window.rows).toHaveLength(MAX_ROWS);
      expect(decodeCursor(window.cursor!).id).toBe(101);
      const released = tailReducer(window, { type: 'pin', pinned: false });
      const older = tailReducer(released, { type: 'load', direction: 'older' });
      expect(older.history?.query.cursor).toBe(window.cursor);
      const prev = tailReducer(older, {
        type: 'loaded',
        request: older.history!,
        page: { ...page(51, 50), data: page(51, 50).data.toReversed() },
      });
      expect(prev.rows[49]?.id).toBe(100);
      expect(prev.rows[50]?.id).toBe(101);
      expect(prev.detached).toBe(true);
    }
  },
);

test.each([true, false])(
  'detached probe completing before refill: %s',
  (first) => {
    const held = tailReducer(seed('0:51'), { type: 'pin', pinned: false });
    const detached = deliver(held, page(101, MAX_ROWS + 1));
    expect(detached.detached).toBe(true);
    expect(pollQuery(detached)).toEqual({ order: 'id', limit: 1 });
    const refill = tailReducer(detached, { type: 'load', direction: 'newer' });
    expect(refill.history?.query.after_id).toBe(100);
    expect(tailReducer(refill, { type: 'load', direction: 'older' })).toBe(
      refill,
    );
    const probe = {
      type: 'polled',
      request: refill.poll!,
      page: page(102, 1),
    } as const;
    const response = {
      type: 'loaded',
      request: refill.history!,
      page: page(101, 1),
    } as const;
    const next = tailReducer(
      tailReducer(refill, first ? probe : response),
      first ? response : probe,
    );
    expect(next.detached).toBe(false);
    expect(pollQuery(next).after_id).toBe(101);
    const buffered = deliver(next, page(102, 1));
    expect(buffered.pending.map((row) => row.id)).toEqual([102]);
    expect(
      tailReducer(buffered, { type: 'pin', pinned: true }).rows.at(-1)?.id,
    ).toBe(102);
  },
);

test('pause and filter changes supersede in-flight work and preserve explicit pause', () => {
  const draining = deliver(seed(), page(101, 150, true));
  const paused = tailReducer(draining, { type: 'toggle' });
  expect(paused.poll).toBeNull();
  expect(
    tailReducer(paused, {
      type: 'polled',
      request: draining.poll!,
      page: page(251, 10),
    }),
  ).toBe(paused);
  const reset = tailReducer(paused, {
    type: 'reset',
    filters: { q: 'search' },
  });
  expect(reset.rows).toHaveLength(0);
  const filtered = deliver(reset, page(500, 1));
  expect(filtered.poll).toBeNull();
  expect(pollQuery(tailReducer(filtered, { type: 'toggle' })).after_id).toBe(
    500,
  );
});

test('failed catch-up preserves the last delivered position', () => {
  const partial = deliver(seed(), page(101, 150, true));
  const failed = tailReducer(partial, {
    type: 'failed',
    request: partial.poll!,
  });
  expect(failed.failures).toBe(1);
  expect(pollQuery(failed).after_id).toBe(250);
  expect(deliver(failed, page(251, 1)).failures).toBe(0);
});

test('a pinned backlog can reseed, scrolling up cancels that request', () => {
  const busy = deliver(seed(), page(101, MAX_ROWS, true));
  expect(pollQuery(busy).after_id).toBeUndefined();
  const reading = tailReducer(busy, { type: 'pin', pinned: false });
  expect(pollQuery(reading).after_id).toBe(1100);
  const stale = {
    type: 'polled',
    request: busy.poll!,
    page: page(2000, 1),
  } as const;
  expect(tailReducer(reading, stale)).toBe(reading);
  const latest = tailReducer(busy, stale);
  expect(latest.rows.map((row) => row.id)).toEqual([2000]);
});

test('large network pages publish bounded batches and pause resumes at the last committed ID', () => {
  const initial = deliver(seed(), page(101, 150, true));
  expect(pollQuery(initial).limit).toBe(450);
  const first = tailReducer(initial, {
    type: 'polled',
    request: initial.poll!,
    page: page(251, 450),
  });
  expect(first.rows.at(-1)?.id).toBe(400);
  expect(first.poll?.buffered?.data).toHaveLength(300);
  const paused = tailReducer(first, { type: 'toggle' });
  const resumed = tailReducer(paused, { type: 'toggle' });
  expect(pollQuery(resumed).after_id).toBe(400);
  expect(deliver(first, first.poll!.buffered!).rows.at(-1)?.id).toBe(700);
});

test('empty and sparse windows poll from the actual accepted ID', () => {
  const empty = deliver(initialTail({ level: ['info'] }), page(1, 0));
  expect(pollQuery(empty).after_id).toBe(0);
  const next = deliver(empty, page(500, 1));
  expect(pollQuery(next)).toMatchObject({ level: ['info'], after_id: 500 });
});

test('re-pinning or resetting invalidates the original history request', () => {
  const reading = tailReducer(seed('0:51'), { type: 'pin', pinned: false });
  const loading = tailReducer(reading, { type: 'load', direction: 'older' });
  const late = {
    type: 'loaded',
    request: loading.history!,
    page: page(1, 50),
  } as const;
  const pinned = tailReducer(loading, { type: 'pin', pinned: true });
  const reset = tailReducer(loading, { type: 'reset', filters: { q: 'new' } });
  for (const state of [pinned, reset])
    expect(tailReducer(state, late)).toBe(state);
});

test('a history failure permits retry without moving the cursor', () => {
  const reading = tailReducer(seed('0:51'), { type: 'pin', pinned: false });
  const loading = tailReducer(reading, { type: 'load', direction: 'older' });
  const failed = tailReducer(loading, {
    type: 'loaded',
    request: loading.history!,
    page: null,
  });
  expect(failed).toEqual(reading);
  const retry = tailReducer(failed, { type: 'load', direction: 'older' });
  expect(retry.history?.query.cursor).toBe('0:51');
  expect(retry.history).not.toBe(loading.history);
});

test('a paused seed failure waits for manual retry and ignores stale failures', () => {
  const paused = initialTail({ q: 'error' }, true);
  const failed = tailReducer(paused, { type: 'failed', request: paused.poll! });
  expect(failed.poll).toBeNull();
  const retry = tailReducer(failed, { type: 'retry' });
  expect(tailReducer(retry, { type: 'failed', request: paused.poll! })).toBe(
    retry,
  );
  const ready = deliver(retry, page(500, 1));
  expect(ready).toMatchObject({
    paused: true,
    poll: null,
    failures: 0,
    seeded: true,
  });
});
