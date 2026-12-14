import { AttrStrip } from '@/components/attr-strip.tsx';
import { Badge } from '@/components/ui/badge.tsx';
import type { LevelStyle } from '@/lib/levels.ts';
import type { RefCallback } from 'react';

import type { LogRow as LogRowData } from '@localsink/contract';

// Column track: disc | time | badge | service | message.
const COLS = 'grid-cols-[22px_104px_74px_132px_minmax(0,1fr)]';

const pad = (value: number, width = 2): string =>
  String(value).padStart(width, '0');

// Local wall-clock HH:MM:SS.mmm.
function formatTime(epochMs: number): string {
  const date = new Date(epochMs);
  return (
    `${pad(date.getHours())}:${pad(date.getMinutes())}:` +
    `${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
  );
}

type LogRowProps = {
  log: LogRowData;
  serviceColor: string;
  levelStyle: LevelStyle;
  open: boolean;
  tabbable: boolean;
  disclosureRef: RefCallback<HTMLButtonElement> | undefined;
  onToggle: () => void;
};

export function LogRow({
  log,
  serviceColor,
  levelStyle,
  open,
  tabbable,
  disclosureRef,
  onToggle,
}: LogRowProps) {
  return (
    <div
      className={`group grid ${COLS} min-h-[33px] cursor-pointer items-center gap-[14px] rounded-[7px] px-3 py-[6px] font-mono text-[13px] hover:bg-ls-bg-hover data-[open=true]:bg-ls-bg-2`}
      data-open={open}
      onClick={() => {
        if (window.getSelection()?.isCollapsed !== false) onToggle();
      }}
    >
      <button
        type="button"
        ref={disclosureRef}
        data-disclosure={log.id}
        tabIndex={tabbable ? 0 : -1}
        aria-expanded={open}
        aria-label={`Details for log ${String(log.id)}`}
        onClick={(event) => {
          event.stopPropagation();
          onToggle();
        }}
        className="cursor-pointer rounded-sm focus-visible:ring-2 focus-visible:ring-ring text-center text-ls-fg-faint transition-transform group-data-[open=true]:rotate-90"
      >
        ▸
      </button>
      <span className="text-ls-fg-faint">{formatTime(log.timestamp)}</span>
      <Badge
        variant="level"
        className="justify-self-start"
        style={{ background: levelStyle.background, color: levelStyle.color }}
      >
        {log.level}
      </Badge>
      <span className="flex min-w-0 items-center gap-2 overflow-hidden text-ls-fg-dim">
        <span
          className="size-[9px] shrink-0 rounded-full"
          style={{ background: serviceColor }}
        />
        <span className="min-w-0 truncate">{log.service_name}</span>
      </span>
      <AttrStrip message={log.message} attributes={log.attributes} />
    </div>
  );
}
