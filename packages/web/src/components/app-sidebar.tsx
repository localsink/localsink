import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
} from '@/components/ui/sidebar.tsx';
import { levelStyleFor } from '@/lib/levels.ts';
import { paletteColor } from '@/lib/service-color.ts';
import type { ConnectionState } from '@/lib/tail-state.ts';
import type { StyleVars } from '@/lib/utils.ts';
import { cn } from '@/lib/utils.ts';
import { CheckIcon } from 'lucide-react';

import type { LogMeta } from '@localsink/contract';

const FAINT = 'var(--ls-fg-faint)';

type Pulse = 'slow' | 'fast' | 'none';
const PULSE_CLASS: Record<Pulse, string> = {
  slow: 'animate-ls-pulse',
  fast: 'animate-ls-pulse-fast',
  none: '',
};

// Connection status → dot color (semantic, independent of the brand accent),
// footer label, and pulse cadence.
const CONN_STATUS: Record<
  ConnectionState,
  { color: string; label: string; pulse: Pulse }
> = {
  connected: { color: 'var(--ls-ok)', label: 'tailing', pulse: 'slow' },
  reconnecting: {
    color: 'var(--ls-warn)',
    label: 'reconnecting…',
    pulse: 'fast',
  },
  offline: { color: 'var(--ls-error)', label: 'offline', pulse: 'none' },
};

// Status dot with the radiating ls-pulse ring.
function StatusDot({ color, pulse }: { color: string; pulse: Pulse }) {
  const style: StyleVars = { background: color, '--ls-status': color };
  return (
    <span
      className={cn('size-[9px] shrink-0 rounded-full', PULSE_CLASS[pulse])}
      style={style}
    />
  );
}

// Visual facet checkbox — not an interactive control;
// the whole facet row handles the click. A spacer keeps the "all" row aligned.
function FacetCheck({ active, spacer }: { active: boolean; spacer?: boolean }) {
  if (spacer) {
    return (
      <span className="size-[14px] shrink-0 rounded-[4px] border-[1.5px] border-transparent" />
    );
  }
  return (
    <span
      className={cn(
        'flex size-[14px] shrink-0 items-center justify-center rounded-[4px] border-[1.5px] transition-colors',
        active
          ? 'border-ls-accent bg-ls-accent text-ls-bg-2'
          : 'border-ls-border',
      )}
    >
      {active ? <CheckIcon strokeWidth={3} className="size-2.5" /> : null}
    </span>
  );
}

function FacetRow({
  active,
  dotColor,
  name,
  nameColor,
  spacer = false,
  onClick,
}: {
  active: boolean;
  dotColor: string;
  name: string;
  nameColor?: string;
  spacer?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        'relative focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring mb-[2px] w-full flex cursor-pointer items-center gap-[9px] overflow-hidden rounded-[8px] px-[10px] py-[7px] text-[13px]',
        active ? 'text-ls-fg' : 'text-ls-fg-dim hover:text-ls-fg',
      )}
      onClick={onClick}
    >
      {active ? (
        <span className="absolute top-[6px] bottom-[6px] left-0 w-[2px] rounded-[2px] bg-ls-accent" />
      ) : null}
      <FacetCheck active={active} spacer={spacer} />
      <span
        className="size-[9px] shrink-0 rounded-full"
        style={{ background: dotColor }}
      />
      <span
        className="min-w-0 flex-[0_1_auto] truncate font-mono"
        style={nameColor ? { color: nameColor } : undefined}
      >
        {name}
      </span>
    </button>
  );
}

type Facet = 'service' | 'level';
type SetFacet = (name: Facet, value?: string) => void;
function FacetGroup({
  name,
  items,
  selected,
  setFacet,
}: {
  name: Facet;
  items: string[];
  selected: Set<string>;
  setFacet: SetFacet;
}) {
  const severity = name === 'level';
  return (
    <div role="group" aria-label={severity ? 'Severity' : 'Service'}>
      <span className="block font-mono px-[6px] pt-[14px] pb-[8px] text-[10.5px] tracking-[0.14em] text-ls-fg-faint uppercase">
        {severity ? 'Severity' : 'Service'}
      </span>
      <FacetRow
        active={!selected.size}
        dotColor={FAINT}
        name="all"
        spacer
        onClick={() => setFacet(name)}
      />
      {items.map((item) => {
        const color = severity ? levelStyleFor(item).color : paletteColor(item);
        return (
          <FacetRow
            key={item}
            active={selected.has(item)}
            dotColor={color}
            name={item}
            {...(severity ? { nameColor: color } : {})}
            onClick={() => setFacet(name, item)}
          />
        );
      })}
    </div>
  );
}

type AppSidebarProps = {
  meta: LogMeta | null;
  selectedServices: Set<string>;
  selectedLevels: Set<string>;
  setFacet: SetFacet;
  conn: ConnectionState;
  paused: boolean;
  onToggleTail: () => void;
};

export function AppSidebar({
  meta,
  selectedServices,
  selectedLevels,
  setFacet,
  conn,
  paused,
  onToggleTail,
}: AppSidebarProps) {
  const status = CONN_STATUS[conn];
  const connected = conn === 'connected';
  const live = connected && !paused;
  const services = meta?.services ?? [];
  // Severity facets ordered most-severe first; unrecognized levels (rank -1)
  // fall to the bottom.
  const levels = (meta?.levels ?? []).toSorted(
    (a, b) => levelStyleFor(b).rank - levelStyleFor(a).rank,
  );

  return (
    <Sidebar collapsible="offcanvas">
      <SidebarHeader
        data-testid="connection-status"
        data-state={conn}
        className="flex-row items-center gap-[9px] px-4 pt-[17px] pb-[15px]"
      >
        <StatusDot color={status.color} pulse={status.pulse} />
        <span className="font-mono text-[16px] font-semibold">localsink</span>
      </SidebarHeader>

      <SidebarContent className="px-3 py-0.5">
        <FacetGroup
          name="service"
          items={services}
          selected={selectedServices}
          setFacet={setFacet}
        />
        <FacetGroup
          name="level"
          items={levels}
          selected={selectedLevels}
          setFacet={setFacet}
        />
      </SidebarContent>

      <SidebarFooter className="p-0">
        <button
          type="button"
          aria-pressed={!paused}
          title="Toggle live tail"
          onClick={onToggleTail}
          data-testid="tail-toggle"
          className={cn(
            'flex w-full flex-row items-center gap-[9px] border-t border-ls-border-soft px-[18px] py-[13px] font-mono text-[12px] text-ls-fg-dim',
            'cursor-pointer hover:bg-ls-bg-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          )}
        >
          <span className="text-ls-fg-faint">live tail</span>
          <span
            className="ml-auto flex items-center gap-[7px]"
            style={{ color: connected && paused ? FAINT : status.color }}
          >
            {conn === 'offline' ? null : (
              // Paused mutes the whole tail state: faint static dot, no pulse
              // (the pulse reads as "live"). The header dot keeps showing raw
              // connectivity.
              <StatusDot
                color={connected && paused ? FAINT : status.color}
                pulse={connected && paused ? 'none' : status.pulse}
              />
            )}
            {live ? 'tailing' : connected ? '▸ paused' : status.label}
          </span>
        </button>
      </SidebarFooter>
    </Sidebar>
  );
}
