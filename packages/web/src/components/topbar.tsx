import { levelStyleFor } from '@/lib/levels.ts';

import type { LogMeta } from '@localsink/contract';

function summarizeFacet(selected: Set<string>, order: string[]): string {
  if (selected.size === 0) return 'all';
  const items = order.filter((value) => selected.has(value));
  for (const item of selected) if (!items.includes(item)) items.push(item);
  if (items.length <= 2) return items.join(', ');
  return `${items.slice(0, 2).join(', ')} +${String(items.length - 2)}`;
}

type TopbarProps = {
  meta: LogMeta | null;
  selectedServices: Set<string>;
  selectedLevels: Set<string>;
};

export function Topbar({
  meta,
  selectedServices,
  selectedLevels,
}: TopbarProps) {
  const services = meta?.services ?? [];
  const levels = meta?.levels ?? [];
  // A single selected level tints its summary with the level color.
  const singleLevel =
    selectedLevels.size === 1 ? ([...selectedLevels][0] ?? null) : null;

  return (
    <span className="flex min-w-0 items-center gap-2 truncate font-mono text-[13.5px] text-ls-fg">
      <span className="text-ls-fg-faint">service:</span>
      <span>{summarizeFacet(selectedServices, services)}</span>
      {selectedLevels.size > 0 ? (
        <>
          <span className="text-ls-fg-faint">›</span>
          <span
            style={
              singleLevel
                ? { color: levelStyleFor(singleLevel).color }
                : undefined
            }
          >
            {summarizeFacet(selectedLevels, levels)}
          </span>
        </>
      ) : null}
    </span>
  );
}
