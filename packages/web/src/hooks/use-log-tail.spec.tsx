import { worker } from '@/mocks/browser.ts';
import { http, HttpResponse } from 'msw/http';
import { StrictMode, useLayoutEffect } from 'react';
import { test, expect, vi } from 'vitest';
import { render } from 'vitest-browser-react';

import { logPageSchema } from '@localsink/contract';
import { sampleLogs } from '@localsink/contract/fixtures';

import { useLogTail } from './use-log-tail.ts';

function Reader({ hide }: { hide: () => void }) {
  const { view, jump, setPinned, retry } = useLogTail({});
  useLayoutEffect(() => {
    if (view.pinned && view.pendingCount === 1) hide();
  }, [view.pinned, view.pendingCount, hide]);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setPinned(false);
          retry();
        }}
      >
        hold
      </button>
      <button type="button" onClick={jump}>
        reveal {view.pendingCount}
      </button>
      <span>last {view.rows.at(-1)?.id}</span>
    </>
  );
}

test('Strict Mode suspends a reveal while hidden and releases the subscription on unmount', async () => {
  let requests = 0;
  worker.use(
    http.get('/api/logs', ({ request }) => {
      requests++;
      const after = Number(new URL(request.url).searchParams.get('after_id'));
      const length =
        after === 0 ? 1 : after === 1 ? 150 : after === 151 ? 1 : 0;
      return HttpResponse.json(
        logPageSchema.parse({
          data: Array.from({ length }, (_, i) => ({
            ...sampleLogs[0],
            id: after + i + 1,
          })),
          next_cursor: null,
          has_more: after === 1,
        }),
      );
    }),
  );
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  function visibility(value: boolean) {
    hidden.mockReturnValue(value);
    document.dispatchEvent(new Event('visibilitychange'));
  }
  try {
    const screen = await render(
      <StrictMode>
        <Reader hide={() => visibility(true)} />
      </StrictMode>,
    );
    await expect
      .element(screen.getByText('last 1', { exact: true }))
      .toBeVisible();
    await screen.getByText('hold').click();
    await screen.getByText('reveal 151').click();
    await expect.element(screen.getByText('last 151')).toBeVisible();
    window.dispatchEvent(new Event('online'));
    await new Promise((resolve) => window.setTimeout(resolve, 60));
    expect(requests).toBe(3);
    expect(document.hidden).toBe(true);
    visibility(false);
    await expect.element(screen.getByText('last 152')).toBeVisible();
    await expect.poll(() => requests).toBe(4);
    await screen.unmount();
    visibility(true);
    visibility(false);
    window.dispatchEvent(new Event('online'));
    await new Promise((resolve) => window.setTimeout(resolve, 60));
    expect(requests).toBe(4);
  } finally {
    hidden.mockRestore();
  }
});
