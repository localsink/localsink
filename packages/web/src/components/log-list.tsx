import { DetailBody } from '@/components/detail-body.tsx';
import { LogRow } from '@/components/log-row.tsx';
import { ScrollArea } from '@/components/ui/scroll-area.tsx';
import type { TailView } from '@/hooks/use-log-tail.ts';
import type { Direction } from '@/lib/tail-state.ts';
import { useLayoutEffect, useRef } from 'react';
import type { CSSProperties } from 'react';

import type { LogRow as LogRowData } from '@localsink/contract';

import type { LevelStyle } from '../lib/levels.ts';

// CSSProperties widened to carry the --lvlc custom property the detail border
// reads (refined.css .r-detail).
type StyleVars = CSSProperties & Record<`--${string}`, string>;

// How close to the bottom edge still counts as "at the bottom". A couple of
// px absorbs fractional scroll positions; anything larger would swallow a
// deliberate one-notch scroll up.
const AT_BOTTOM_EPSILON_PX = 4;

// How close to the top edge starts a history load, and how close to the
// bottom starts a forward refill while detached. Generous on purpose:
// firing a page early makes reaching either edge feel seamless.
const NEAR_TOP_PX = 60;
const NEAR_BOTTOM_PX = 60;

// Scroll anchors captured right before a window load fires: the first and
// last row's positions. After the rows change, whichever anchor row
// survived tells us how far the content around the viewport moved.
type ArmedAnchors = {
  rows: LogRowData[];
  firstId: string;
  firstTop: number;
  lastId: string;
  lastTop: number;
};

function measureAnchors(
  viewport: HTMLElement,
  rows: LogRowData[],
): ArmedAnchors | null {
  const firstEl = viewport.querySelector('[data-log-id]');
  if (!(firstEl instanceof HTMLElement)) return null;
  const lastEl = firstEl.parentElement?.lastElementChild;
  if (!(lastEl instanceof HTMLElement)) return null;
  return {
    rows,
    firstId: firstEl.dataset['logId'] ?? '',
    firstTop: firstEl.offsetTop,
    lastId: lastEl.dataset['logId'] ?? '',
    lastTop: lastEl.offsetTop,
  };
}

type LogListProps = {
  view: TailView;
  colorFor: (service: string) => string;
  levelStyleFor: (level: string) => LevelStyle;
  openIds: Set<number>;
  onToggle: (id: number) => void;
  onPinnedChange: (pinned: boolean) => void;
  onLoad: (direction: Direction) => void;
  onJumpToLive: () => void;
};

export function LogList({
  view,
  colorFor,
  levelStyleFor,
  openIds,
  onToggle,
  onPinnedChange,
  onLoad,
  onJumpToLive,
}: LogListProps) {
  const {
    rows: logs,
    pinned,
    loadingHistory,
    detached,
    seeded,
    failures,
    pendingCount,
    hasOlder,
  } = view;
  const viewportRef = useRef<HTMLDivElement>(null);
  const armedRef = useRef<ArmedAnchors | null>(null);

  function handleScroll(viewport: HTMLDivElement) {
    const gap =
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    const atBottom = gap <= AT_BOTTOM_EPSILON_PX;
    if (!detached && atBottom !== pinned) onPinnedChange(atBottom);
    if (loadingHistory) return;
    if (!atBottom && hasOlder && viewport.scrollTop <= NEAR_TOP_PX)
      onLoad('older');
    else if (detached && gap <= NEAR_BOTTOM_PX) onLoad('newer');
  }

  // Only accepted requests arm anchors. The reducer serializes window
  // changes and diverts arrivals to pending while reading history.
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    if (loadingHistory) {
      armedRef.current = measureAnchors(viewport, logs);
      return;
    }
    const armed = armedRef.current;
    armedRef.current = null;
    if (pinned) {
      if (logs.length) viewport.scrollTop = viewport.scrollHeight;
      return;
    }
    if (!armed || armed.rows === logs) return;
    const last = viewport.querySelector(`[data-log-id="${armed.lastId}"]`);
    const first = viewport.querySelector(`[data-log-id="${armed.firstId}"]`);
    if (last instanceof HTMLElement)
      viewport.scrollTop += last.offsetTop - armed.lastTop;
    else if (first instanceof HTMLElement)
      viewport.scrollTop += first.offsetTop - armed.firstTop;
    if (
      !detached &&
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <=
        AT_BOTTOM_EPSILON_PX
    )
      onPinnedChange(true);
  }, [loadingHistory, pinned, logs, detached, onPinnedChange]);

  return (
    <div className="relative min-h-0 flex-1">
      <ScrollArea
        className="h-full"
        viewportRef={viewportRef}
        onViewportScroll={(event) => handleScroll(event.currentTarget)}
      >
        <div className="px-2 py-1">
          {!logs.length ? (
            <div
              role="status"
              className="p-6 font-mono text-[var(--ls-fg-faint)]"
            >
              {seeded
                ? 'no logs match the current filters'
                : failures
                  ? 'Unable to load logs.'
                  : 'Loading logs…'}
            </div>
          ) : (
            logs.map((log) => {
              const open = openIds.has(log.id);
              const levelStyle = levelStyleFor(log.level);
              const detailStyle: StyleVars = { '--lvlc': levelStyle.color };
              return (
                // data-log-id doubles as the scroll-anchor handle.
                <div key={log.id} data-testid="log-row" data-log-id={log.id}>
                  <LogRow
                    log={log}
                    serviceColor={colorFor(log.service_name)}
                    levelStyle={levelStyle}
                    open={open}
                    onToggle={() => {
                      onToggle(log.id);
                    }}
                  />
                  {open ? (
                    <div
                      className="mt-[2px] mr-[14px] mb-[10px] ml-[142px] rounded-r-[8px] border-l-2 border-l-[var(--lvlc,var(--ls-border))] bg-[var(--ls-bg-2)] px-[15px] py-[11px] font-mono text-[12.5px] leading-[1.7] whitespace-pre-wrap text-[var(--ls-fg-dim)]"
                      style={detailStyle}
                    >
                      <div className="mb-[9px] border-b border-[var(--ls-border-soft)] pb-[9px] break-words whitespace-pre-wrap text-[var(--ls-fg)]">
                        {log.message}
                      </div>
                      <DetailBody log={log} />
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </ScrollArea>
      {pendingCount > 0 || detached ? (
        <button
          type="button"
          onClick={onJumpToLive}
          className="absolute bottom-3 left-1/2 -translate-x-1/2 cursor-pointer rounded-full bg-primary px-3.5 py-1 font-mono text-[11.5px] font-semibold text-primary-foreground shadow-md transition-[filter] hover:brightness-110"
        >
          {/* Detached: no honest count exists (arrivals aren't buffered),
              so the pill is just the way back to the live edge. */}
          {detached ? '↓ live' : `↓ ${String(pendingCount)} new`}
        </button>
      ) : null}
    </div>
  );
}
