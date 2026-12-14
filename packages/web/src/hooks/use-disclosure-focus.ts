import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, FocusEvent } from 'react';

import type { LogRow } from '@localsink/contract';

const DISCLOSURE = 'button[data-disclosure]';

function navigate(event: KeyboardEvent<HTMLDivElement>) {
  // Leave modified keys to the browser and OS: selection, scrolling and
  // history shortcuts all use Shift, Alt, Ctrl or Cmd with these keys.
  if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
  const button = event.target;
  if (!(button instanceof HTMLButtonElement) || !button.matches(DISCLOSURE))
    return;
  const entry = button.closest('[data-log-id]');
  if (!entry) return;
  let target: Element | null | undefined;
  switch (event.key) {
    case 'Home':
      target = entry.parentElement?.firstElementChild;
      break;
    case 'End':
      target = entry.parentElement?.lastElementChild;
      break;
    case 'ArrowUp':
      target = entry.previousElementSibling;
      break;
    case 'ArrowDown':
      target = entry.nextElementSibling;
      break;
    default:
      return;
  }
  // At either end of the mounted window the key keeps its native behaviour
  // and scrolls the list, which can load more history.
  const next = target?.querySelector<HTMLButtonElement>(DISCLOSURE);
  if (!next) return;
  event.preventDefault();
  next.focus();
}

export function useDisclosureFocus(rows: LogRow[], stale: boolean) {
  const [active, setActive] = useState<number | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const removed = useRef<number | null>(null);

  // Follow the newest row until a disclosure actually receives focus.
  // A trim can only remove a prefix or suffix of the ordered window.
  if (active !== null && !rows.some((row) => row.id === active)) {
    const first = rows[0]?.id;
    setActive(
      first !== undefined && active < first ? first : (rows.at(-1)?.id ?? null),
    );
  }

  function onFocus(event: FocusEvent<HTMLDivElement>) {
    if (event.target.matches(DISCLOSURE))
      setActive(Number(event.target.dataset['disclosure']));
  }

  const activeDisclosureRef = useCallback(
    (button: HTMLButtonElement | null) => {
      if (!button) return undefined;
      const id = Number(button.dataset['disclosure']);
      return () => {
        // After DOM removal, blur and a deliberate click on whitespace both
        // leave focus on the body. Check ownership before the node goes away.
        if (document.activeElement === button) removed.current = id;
      };
    },
    [],
  );

  useLayoutEffect(() => {
    const id = removed.current;
    removed.current = null;
    const list = container.current;
    if (stale) {
      // Back and Forward can make the focused row inert. Keep keyboard
      // focus on the stable group without selecting a different result.
      const focused = document.activeElement;
      if (focused?.matches(DISCLOSURE) && list?.contains(focused))
        list.focus({ preventScroll: true });
      return;
    }
    if (
      id === null ||
      document.activeElement !== document.body ||
      rows.some((row) => row.id === id)
    )
      return;
    const target = list?.querySelector<HTMLButtonElement>(
      'button[data-disclosure][tabindex="0"]',
    );
    (target ?? list)?.focus({ preventScroll: true });
  });
  return {
    container,
    onFocus,
    onKeyDown: navigate,
    activeDisclosureRef,
    tabStop: active ?? rows.at(-1)?.id,
  };
}
