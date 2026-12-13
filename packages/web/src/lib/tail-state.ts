import type { LogPage, LogRow } from '@localsink/contract';
import { encodeIdCursor } from '@localsink/contract/wire';

import type { LogQuery } from './api.ts';

// Rows and pending arrivals are ordered by insertion ID, not event time.
// Their last ID is the only safe position for the next forward poll.
// Every top trim moves the cursor to the first retained row. Losing the
// bottom detaches the window until a forward refill or an explicit jump.
// The reducer describes work. Only the hook executes or cancels it.
export const MAX_ROWS = 1000;
const POLL_MS = 1000;
const LIVE_LIMIT = 150;
const CATCH_UP_LIMIT = 450;

export type ConnectionState = 'connected' | 'reconnecting' | 'offline';
export type Filters = Pick<LogQuery, 'service_name' | 'level' | 'q'>;
export type Direction = 'older' | 'newer';

// Each request is also its generation token. The reducer ignores responses
// superseded by pause, filter changes, a manual retry or a window transition.
type Poll = {
  kind: 'poll';
  delay: number;
  drained: number;
  buffered?: LogPage;
};
type Flush = { kind: 'flush'; buffered?: never };
type HistoryRequest = { direction: Direction; query: LogQuery };
export type TailState = {
  filters: Filters;
  previousFilters: Filters | null;
  rows: LogRow[];
  pending: LogRow[];
  cursor: string | null;
  seeded: boolean;
  detached: boolean;
  pinned: boolean;
  paused: boolean;
  failures: number;
  poll: Poll | Flush | null;
  history: HistoryRequest | null;
};

type Action =
  | { type: 'reset'; filters: Filters }
  | { type: 'flush'; request: Flush }
  | { type: 'polled'; request: Poll; page: LogPage }
  | { type: 'failed'; request: Poll }
  | { type: 'load'; direction: Direction }
  | { type: 'loaded'; request: HistoryRequest; page: LogPage | null }
  | { type: 'pin'; pinned: boolean }
  | { type: 'toggle' | 'retry' | 'jump' };

function schedule(delay = 0, drained = 0): Poll {
  return { kind: 'poll', delay, drained };
}

export function initialTail(filters: Filters, paused = false): TailState {
  return {
    filters,
    previousFilters: null,
    rows: [],
    pending: [],
    cursor: null,
    seeded: false,
    detached: false,
    pinned: true,
    paused,
    failures: 0,
    poll: schedule(),
    history: null,
  };
}

// While detached we only need proof of connectivity. Never use this response
// to move the delivery position, which is always derived from retained rows.
export function pollQuery(state: TailState): LogQuery {
  if (state.detached) return { order: 'id', limit: 1 };
  const query: LogQuery = { ...state.filters, order: 'id' };
  if (!state.seeded) return query;
  const drained = state.poll?.kind === 'poll' ? state.poll.drained : 0;
  if (drained >= MAX_ROWS && state.pinned && !state.pending.length) {
    // More than an entire window behind. A fresh cursor preserves access
    // to every skipped row without walking an unbounded backlog.
    return { ...query, limit: LIVE_LIMIT };
  }
  return {
    ...query,
    limit: drained ? CATCH_UP_LIMIT : LIVE_LIMIT,
    after_id: state.pending.at(-1)?.id ?? state.rows.at(-1)?.id ?? 0,
  };
}

function append(state: TailState, data: LogRow[]): TailState {
  if (!data.length) return state;
  const all = state.rows.concat(data);
  if (all.length <= MAX_ROWS) return { ...state, rows: all };
  const rows = all.slice(-MAX_ROWS);
  // Insertion-order cursors use only the id. Keep the existing wire format.
  return {
    ...state,
    rows,
    cursor: encodeIdCursor(rows[0]!.id),
    history: null,
  };
}

// A pinned window can still have pending rows between commits. Replacing
// the work token also cancels any unread page. A new poll will fetch its
// suffix from the last ID actually accepted into the window.
function reveal(state: TailState): TailState {
  const pending = state.pending.slice(LIVE_LIMIT);
  return append(
    {
      ...state,
      pinned: true,
      history: null,
      pending,
      poll: pending.length
        ? { kind: 'flush' }
        : state.paused
          ? null
          : schedule(),
    },
    state.pending.slice(0, LIVE_LIMIT),
  );
}

function pin(state: TailState): TailState {
  if (state.poll?.kind === 'flush') return state;
  return state.pending.length
    ? reveal(state)
    : { ...state, pinned: true, history: null };
}

function detach(state: TailState): TailState {
  return {
    ...state,
    pending: [],
    detached: true,
    pinned: false,
    poll: state.paused ? null : schedule(POLL_MS),
  };
}

function receive(state: TailState, page: LogPage, request: Poll): TailState {
  const next: TailState = {
    ...state,
    failures: 0,
    poll: state.paused ? null : schedule(POLL_MS),
  };
  if (state.detached) return next;
  const canAppend = state.pinned && !state.pending.length;
  if (
    !state.seeded ||
    (canAppend && request.drained >= MAX_ROWS && !request.buffered)
  )
    return {
      ...next,
      seeded: true,
      previousFilters: null,
      pinned: !state.seeded || state.pinned,
      rows: page.data.toReversed(),
      cursor: page.next_cursor,
    };

  // During catch-up, one HTTP page can feed several bounded commits.
  // A pause may discard the unread suffix: the cursor only includes
  // delivered or pending rows, so resume will fetch the suffix again.
  if (canAppend && !state.paused && page.data.length > LIVE_LIMIT) {
    const batch = page.data.slice(0, LIVE_LIMIT);
    const buffered = { ...page, data: page.data.slice(LIVE_LIMIT) };
    next.poll = {
      kind: 'poll',
      delay: 0,
      drained: request.drained + batch.length,
      buffered,
    };
    return append(next, batch);
  }

  const drained = request.drained + page.data.length;
  if (page.has_more && !state.paused) {
    // An unpinned reader must keep the same window. Overflow detaches
    // below, so only pinned requests may schedule a fast-forward.
    next.poll = schedule(0, drained);
  }
  if (canAppend) return append(next, page.data);
  if (
    state.pending.length + page.data.length > MAX_ROWS ||
    (page.has_more && drained >= MAX_ROWS)
  )
    return detach(next);
  return { ...next, pending: state.pending.concat(page.data) };
}

export function tailReducer(state: TailState, action: Action): TailState {
  switch (action.type) {
    case 'reset': {
      const fresh = initialTail(action.filters, state.paused);
      if (!state.rows.length) return fresh;
      // Only the original filters describe the displayed rows across
      // multiple outstanding edits. Every request and cursor is new.
      return {
        ...fresh,
        rows: state.rows,
        pinned: state.pinned,
        previousFilters: state.previousFilters ?? state.filters,
      };
    }
    case 'flush':
      return action.request === state.poll ? reveal(state) : state;
    case 'toggle':
      if (!state.paused)
        return {
          ...state,
          paused: true,
          poll: state.seeded ? null : state.poll,
        };
      if (state.pinned && state.pending.length)
        return pin({ ...state, paused: false });
      return { ...state, paused: false, poll: schedule() };
    case 'retry':
      if (state.pinned && state.pending.length) return state;
      return { ...state, poll: schedule() };
    case 'failed':
      if (state.poll !== action.request) return state;
      return {
        ...state,
        failures: state.failures + 1,
        rows: state.seeded ? state.rows : [],
        previousFilters: null,
        poll: state.paused ? null : schedule(POLL_MS),
      };
    case 'polled':
      return state.poll === action.request
        ? receive(state, action.page, action.request)
        : state;
    case 'pin':
      if (!state.seeded || state.detached || state.pinned === action.pinned)
        return state;
      if (action.pinned) return pin(state);
      // Cancel a fast-forward that was requested while still pinned.
      return {
        ...state,
        pinned: false,
        poll:
          state.poll?.kind === 'flush' ||
          (state.poll && state.poll.drained >= MAX_ROWS)
            ? state.paused
              ? null
              : schedule()
            : state.poll,
      };
    case 'jump':
      if (!state.seeded) return state;
      return state.detached
        ? initialTail(state.filters, state.paused)
        : pin(state);
    case 'load': {
      if (state.history || !state.seeded) return state;
      const direction = action.direction;
      const query: LogQuery = { ...state.filters, order: 'id' };
      if (direction === 'older') {
        if (!state.cursor || state.pinned) return state;
        query.cursor = state.cursor;
      } else {
        const bottom = state.rows.at(-1);
        if (!state.detached || !bottom) return state;
        query.after_id = bottom.id;
      }
      return { ...state, history: { direction, query } };
    }
    case 'loaded': {
      if (state.history !== action.request) return state;
      const next = { ...state, history: null };
      const page = action.page;
      if (!page) return next;
      if (action.request.direction === 'older') {
        const rows = page.data.toReversed().concat(state.rows);
        const older = {
          ...next,
          rows: rows.slice(0, MAX_ROWS),
          cursor: page.next_cursor,
        };
        return rows.length > MAX_ROWS ? detach(older) : older;
      }
      const newer = append(next, page.data);
      if (page.has_more) return newer;
      // Invalidate any probe still in flight. The next request resumes at
      // the actual bottom of the refilled window.
      return {
        ...newer,
        detached: false,
        poll: state.paused ? null : schedule(),
      };
    }
    default: {
      const unreachable: never = action;
      return unreachable;
    }
  }
}
