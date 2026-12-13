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
  if (state.poll?.kind !== 'poll') throw new Error('No active poll');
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

function network(state: TailState) {
  if (state.poll?.kind !== 'poll') throw new Error('Expected a network poll');
  return state.poll;
}

function finish(state: TailState) {
  let next = state;
  while (next.poll?.kind === 'flush') {
    const remaining = next.pending.length;
    next = tailReducer(next, { type: 'flush', request: next.poll });
    expect(next.pending.length).toBe(Math.max(0, remaining - 150));
    expect(next.rows.length).toBeLessThanOrEqual(MAX_ROWS);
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
    for (const window of [
      live,
      finish(tailReducer(pending, { type: 'jump' })),
    ]) {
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
      request: network(refill),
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
      request: network(draining),
      page: page(251, 10),
    }),
  ).toBe(paused);
  const reset = tailReducer(paused, {
    type: 'reset',
    filters: { q: 'search' },
  });
  expect(reset.rows).toBe(paused.rows);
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
    request: network(partial),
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
    request: network(busy),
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
    request: network(initial),
    page: page(251, 450),
  });
  expect(first.rows.at(-1)?.id).toBe(400);
  expect(first.poll?.buffered?.data).toHaveLength(300);
  const paused = tailReducer(first, { type: 'toggle' });
  const resumed = tailReducer(paused, { type: 'toggle' });
  expect(pollQuery(resumed).after_id).toBe(400);
  expect(deliver(first, network(first).buffered!).rows.at(-1)?.id).toBe(700);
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
  const failed = tailReducer(paused, {
    type: 'failed',
    request: network(paused),
  });
  expect(failed.poll).toBeNull();
  const retry = tailReducer(failed, { type: 'retry' });
  expect(tailReducer(retry, { type: 'failed', request: network(paused) })).toBe(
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

function queued(count: number, cursor: string | null = null) {
  const reading = tailReducer(seed(cursor), { type: 'pin', pinned: false });
  return deliver(reading, page(101, count));
}

test.each([0, 1, 149, 150, 151, 999, 1000])(
  'both reveal paths preserve order and the cursor for %i arrivals',
  (count) => {
    for (const cursor of [null, '0:51']) {
      const reading = queued(count, cursor);
      for (const action of [
        { type: 'pin', pinned: true },
        { type: 'jump' },
      ] as const) {
        const first = tailReducer(reading, action);
        expect(first.pending).toHaveLength(Math.max(0, count - 150));
        const done = finish(first);
        expect(done.rows.map((row) => row.id)).toEqual(
          page(51, 50 + count)
            .data.slice(-1000)
            .map((row) => row.id),
        );
        expect(done.cursor).toBe(
          count > 950 ? '0:' + String(count - 899) : cursor,
        );
        expect(pollQuery(done).after_id).toBe(100 + count);
      }
    }
  },
);

test('pause interrupts publication, and resume or a paused jump drains locally before polling', () => {
  const reading = queued(1000);
  const failed = tailReducer(reading, {
    type: 'failed',
    request: network(reading),
  });
  const first = tailReducer(failed, { type: 'jump' });
  if (first.poll?.kind !== 'flush') throw new Error('Expected local work');
  const stale = { type: 'flush', request: first.poll } as const;
  for (const action of [
    { type: 'retry' },
    { type: 'jump' },
    { type: 'pin', pinned: true },
  ] as const)
    expect(tailReducer(first, action)).toBe(first);
  const paused = tailReducer(first, { type: 'toggle' });
  expect(paused.poll).toBeNull();
  expect(tailReducer(paused, stale)).toBe(paused);
  const resumed = tailReducer(paused, { type: 'toggle' });
  const restarted = tailReducer(paused, { type: 'jump' });
  expect(tailReducer(restarted, { type: 'toggle' }).poll).toBe(restarted.poll);
  expect(finish(restarted).poll).toBeNull();
  for (const state of [resumed, restarted]) {
    expect(tailReducer(state, stale)).toBe(state);
    expect(
      tailReducer(state, {
        type: 'polled',
        request: network(failed),
        page: page(1101, 450),
      }),
    ).toBe(state);
    const done = finish(state);
    expect(done.rows.at(-1)?.id).toBe(1100);
    expect(done.failures).toBe(1);
  }
  const done = finish(resumed);
  expect(pollQuery(done).after_id).toBe(1100);
  expect(deliver(done, page(1101, 450)).rows.map((row) => row.id)).toEqual(
    page(551, 1000).data.map((row) => row.id),
  );
});

test('scrolling away keeps the remaining queue and invalidates local and history work', () => {
  const loading = tailReducer(queued(1000, '0:51'), {
    type: 'load',
    direction: 'older',
  });
  const revealing = tailReducer(loading, { type: 'jump' });
  if (revealing.poll?.kind !== 'flush') throw new Error('Expected local work');
  const reading = tailReducer(revealing, { type: 'pin', pinned: false });
  expect(reading.pending).toHaveLength(850);
  expect(pollQuery(reading).after_id).toBe(1100);
  const full = deliver(reading, page(1101, 150));
  expect(full.rows).toBe(reading.rows);
  expect(deliver(full, page(1251, 1)).detached).toBe(true);
  const reset = tailReducer(revealing, {
    type: 'reset',
    filters: { q: 'new' },
  });
  expect(reset.pending).toHaveLength(0);
  for (const state of [reset, reading, finish(revealing)]) {
    expect(tailReducer(state, { type: 'flush', request: revealing.poll })).toBe(
      state,
    );
    expect(
      tailReducer(state, {
        type: 'loaded',
        request: loading.history!,
        page: page(1, 50),
      }),
    ).toBe(state);
  }
});

test('stale snapshots reject navigation and late completions while retaining the original label', () => {
  const original = tailReducer(queued(2), { type: 'pin', pinned: false });
  const first = tailReducer(original, {
    type: 'reset',
    filters: { q: 'first' },
  });
  const last = tailReducer(first, { type: 'reset', filters: { q: 'last' } });
  expect(last.rows).toBe(original.rows);
  expect(last.previousFilters).toBe(original.filters);
  expect(last.pending).toHaveLength(0);
  expect(last.cursor).toBeNull();
  for (const action of [
    { type: 'pin', pinned: true },
    { type: 'load', direction: 'older' },
    { type: 'jump' },
    { type: 'polled', request: network(first), page: page(99, 1) },
  ] as const)
    expect(tailReducer(last, action)).toBe(last);
  const success = deliver(last, page(900, 1));
  expect(success).toMatchObject({
    pinned: true,
    previousFilters: null,
    seeded: true,
  });
  expect(
    tailReducer(success, { type: 'failed', request: network(first) }),
  ).toBe(success);
  expect(
    tailReducer(success, { type: 'failed', request: network(success) }).rows,
  ).toBe(success.rows);
  expect(
    tailReducer(last, { type: 'failed', request: network(last) }),
  ).toMatchObject({ rows: [], previousFilters: null, seeded: false });
});
