import { DetailBody } from '@/components/detail-body.tsx';
import { LogRow } from '@/components/log-row.tsx';
import { ScrollArea } from '@/components/ui/scroll-area.tsx';
import { useDisclosureFocus } from '@/hooks/use-disclosure-focus.ts';
import type { TailView } from '@/hooks/use-log-tail.ts';
import { levelStyleFor } from '@/lib/levels.ts';
import { paletteColor } from '@/lib/service-color.ts';
import type { Direction, Filters } from '@/lib/tail-state.ts';
import type { RefCallback } from 'react';
import { memo, useState, useEffect, useLayoutEffect, useRef } from 'react';

import type { LogRow as LogRowData } from '@localsink/contract';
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

function LogDetail({ log, color }: { log: LogRowData; color: string }) {
  return (
    <div
      className="mt-[2px] mr-[14px] mb-[10px] ml-[142px] rounded-r-[8px] border-l-2 bg-ls-bg-2 px-[15px] py-[11px] font-mono text-[12.5px] leading-[1.7] whitespace-pre-wrap text-ls-fg-dim"
      style={{ borderLeftColor: color }}
    >
      <div className="mb-[9px] border-b border-ls-border-soft pb-[9px] break-words whitespace-pre-wrap text-ls-fg">
        {log.message}
      </div>
      <DetailBody log={log} />
    </div>
  );
}

// Expansion belongs to a mounted entry and is released on eviction.
type EntryProps = {
  log: LogRowData;
  tabbable: boolean;
  disclosureRef: RefCallback<HTMLButtonElement> | undefined;
};
const LogEntry = memo(function LogEntry({
  log,
  tabbable,
  disclosureRef,
}: EntryProps) {
  const [open, setOpen] = useState(false);
  const levelStyle = levelStyleFor(log.level);
  return (
    <div data-testid="log-row" data-log-id={log.id}>
      <LogRow
        log={log}
        tabbable={tabbable}
        disclosureRef={disclosureRef}
        serviceColor={paletteColor(log.service_name)}
        levelStyle={levelStyle}
        open={open}
        onToggle={() => setOpen((value) => !value)}
      />
      {open ? <LogDetail log={log} color={levelStyle.color} /> : null}
    </div>
  );
});

function filterSummary(filters: Filters) {
  return (
    [
      filters.service_name?.length &&
        'service ' + filters.service_name.join(', '),
      filters.level?.length && 'level ' + filters.level.join(', '),
      filters.q && 'search “' + filters.q + '”',
    ]
      .filter(Boolean)
      .join(' · ') || 'all logs'
  );
}

// Most local requests finish within a frame. Delay the entire overlay so
// neither the status nor the dimming flashes during a quick replacement.
function PreviousResults({ filters }: { filters: Filters }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 200);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) return null;
  return (
    <div className="absolute inset-0 z-10 bg-ls-bg/50 px-2 pt-1">
      <div
        role="status"
        className="truncate rounded bg-ls-bg-2 px-3 py-2 font-mono text-xs text-ls-fg shadow-sm"
      >
        Showing previous results · {filterSummary(filters)}
      </div>
    </div>
  );
}

type LogListProps = {
  view: TailView;
  onPinnedChange: (pinned: boolean) => void;
  onLoad: (direction: Direction) => void;
  onJumpToLive: () => void;
};

export function LogList({
  view,
  onPinnedChange,
  onLoad,
  onJumpToLive,
}: LogListProps) {
  const {
    rows: logs,
    previousFilters,
    pinned,
    loadingHistory,
    detached,
    seeded,
    failures,
    pendingCount,
    hasOlder,
  } = view;
  const { container, onFocus, onKeyDown, tabStop, activeDisclosureRef } =
    useDisclosureFocus(logs, !!previousFilters);
  const viewportRef = useRef<HTMLDivElement>(null);
  const armedRef = useRef<ArmedAnchors | null>(null);

  function handleScroll(viewport: HTMLDivElement) {
    if (previousFilters) return;
    const gap =
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    const atBottom = gap <= AT_BOTTOM_EPSILON_PX;
    if (!detached && atBottom !== pinned) onPinnedChange(atBottom);
    if (loadingHistory) return;
    if (!atBottom && hasOlder && viewport.scrollTop <= NEAR_TOP_PX)
      onLoad('older');
    else if (detached && gap <= NEAR_BOTTOM_PX) onLoad('newer');
  }

  // Keeps the reading position when a history load adds or removes rows. Row
  // positions are measured when the load starts, and afterwards the viewport
  // scrolls by however far those rows moved. New logs can't shift them in the
  // meantime, because they wait in pending while the reader is scrolled up.
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || previousFilters) {
      armedRef.current = null;
      return;
    }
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
  }, [previousFilters, loadingHistory, pinned, logs, detached, onPinnedChange]);

  return (
    <div
      className="relative min-h-0 flex-1"
      role="group"
      aria-label="Logs"
      ref={container}
      tabIndex={-1}
    >
      {previousFilters ? <PreviousResults filters={previousFilters} /> : null}
      <div
        className="h-full"
        inert={!!previousFilters}
        aria-busy={!!previousFilters}
      >
        <ScrollArea
          className="h-full"
          viewportRef={viewportRef}
          onViewportScroll={(event) => handleScroll(event.currentTarget)}
        >
          <div onFocus={onFocus} onKeyDown={onKeyDown} className="px-2 py-1">
            {!logs.length ? (
              <div role="status" className="p-6 font-mono text-ls-fg-faint">
                {seeded
                  ? 'no logs match the current filters'
                  : failures
                    ? 'Unable to load logs.'
                    : 'Loading logs…'}
              </div>
            ) : (
              logs.map((log) => {
                const tabbable = log.id === tabStop;
                return (
                  <LogEntry
                    key={log.id}
                    log={log}
                    tabbable={tabbable}
                    disclosureRef={tabbable ? activeDisclosureRef : undefined}
                  />
                );
              })
            )}
          </div>
        </ScrollArea>
      </div>
      {pendingCount > 0 || detached ? (
        <button
          type="button"
          onClick={onJumpToLive}
          className="absolute bottom-3 left-1/2 -translate-x-1/2 cursor-pointer focus-visible:ring-2 focus-visible:ring-ring rounded-full bg-primary px-3.5 py-1 font-mono text-[11.5px] font-semibold text-primary-foreground shadow-md transition-[filter] hover:brightness-110"
        >
          {/* Detached: no honest count exists (arrivals aren't buffered),
              so the pill is just the way back to the live edge. */}
          {detached ? '↓ live' : `↓ ${String(pendingCount)} new`}
        </button>
      ) : null}
    </div>
  );
}
