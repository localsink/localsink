import { fetchLogs } from '@/lib/api.ts';
import { initialTail, pollQuery, tailReducer } from '@/lib/tail-state.ts';
import type { ConnectionState, Direction, Filters } from '@/lib/tail-state.ts';
import {
  useEffect,
  useEffectEvent,
  useReducer,
  useSyncExternalStore,
} from 'react';

function subscribeVisibility(notify: () => void) {
  document.addEventListener('visibilitychange', notify);
  return () => document.removeEventListener('visibilitychange', notify);
}

function isVisible() {
  return !document.hidden;
}

export function useLogTail(filters: Filters) {
  const [state, dispatch] = useReducer(tailReducer, filters, initialTail);
  // Compare normalized values so correctness doesn't depend on memoization.
  if (
    state.filters.q !== filters.q ||
    state.filters.level?.join(',') !== filters.level?.join(',') ||
    state.filters.service_name?.join(',') !== filters.service_name?.join(',')
  )
    dispatch({ type: 'reset', filters });

  const visible = useSyncExternalStore(subscribeVisibility, isVisible);
  const { poll, history, paused, failures } = state;
  const getQuery = useEffectEvent(() => pollQuery(state));
  useEffect(() => {
    if (!visible || !poll) return undefined;
    if (poll.kind === 'flush') {
      const timer = window.setTimeout(
        () => dispatch({ type: 'flush', request: poll }),
        0,
      );
      return () => window.clearTimeout(timer);
    }
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(() => {
      if (poll.buffered) {
        dispatch({ type: 'polled', request: poll, page: poll.buffered });
        return;
      }
      const params = getQuery();
      void fetchLogs(params, signal).then(
        (page) => {
          if (!signal.aborted)
            dispatch({ type: 'polled', request: poll, page });
        },
        () => {
          if (!signal.aborted) dispatch({ type: 'failed', request: poll });
        },
      );
    }, poll.delay);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [poll, visible]);

  useEffect(() => {
    if (!history) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    void fetchLogs(history.query, signal).then(
      (page) => {
        if (!signal.aborted)
          dispatch({ type: 'loaded', request: history, page });
      },
      () => {
        if (!signal.aborted)
          dispatch({ type: 'loaded', request: history, page: null });
      },
    );
    return () => controller.abort();
  }, [history]);

  useEffect(() => {
    if (paused) return undefined;
    const retry = () => dispatch({ type: 'retry' });
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [paused]);

  const connection: ConnectionState =
    failures === 0 ? 'connected' : failures < 3 ? 'reconnecting' : 'offline';
  return {
    view: {
      rows: state.rows,
      previousFilters: state.previousFilters,
      pinned: state.pinned,
      detached: state.detached,
      pendingCount: state.pending.length,
      hasOlder: state.cursor !== null,
      loadingHistory: state.history !== null,
      seeded: state.seeded,
      failures: state.failures,
    },
    paused,
    connection,
    retry: () => dispatch({ type: 'retry' }),
    toggle: () => dispatch({ type: 'toggle' }),
    setPinned: (pinned: boolean) => dispatch({ type: 'pin', pinned }),
    load: (direction: Direction) => dispatch({ type: 'load', direction }),
    jump: () => dispatch({ type: 'jump' }),
  };
}

export type TailView = ReturnType<typeof useLogTail>['view'];
