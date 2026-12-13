import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { http, HttpResponse } from 'msw/http';
import { expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';

import { ThemeProvider } from './components/theme-provider.tsx';
import { worker } from './mocks/browser.ts';
import { createAppRouter } from './router.ts';

// Filters are URL state: the search params drive the backend query, and
// interactions write back to the URL. Memory history pins the starting URL.

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function renderAt(url: string) {
  const router = createAppRouter(
    createMemoryHistory({ initialEntries: [url] }),
  );
  const screen = await render(
    <QueryClientProvider client={new QueryClient()}>
      <ThemeProvider defaultTheme="dark">
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>,
  );
  return { screen, router };
}

test('a level filter in the URL narrows the rendered logs', async () => {
  const { screen } = await renderAt('/?level=error');

  await expect.element(screen.getByText('charge declined')).toBeInTheDocument();
  // audit-level row filtered out by ?level=error
  await expect
    .element(screen.getByText('role granted: admin to usr_9'))
    .not.toBeInTheDocument();
});

test('typing a search writes q back to the URL and narrows rows', async () => {
  const { screen, router } = await renderAt('/');
  await expect
    .element(screen.getByText('role granted: admin to usr_9'))
    .toBeInTheDocument();

  await screen.getByPlaceholder('Search logs…').fill('slow query');

  await expect.poll(() => router.state.location.search.q).toBe('slow query');
  await expect
    .element(screen.getByText('slow query detected'))
    .toBeInTheDocument();
  // The unfiltered page also contains the row above, so only this row's
  // disappearance proves the narrowed response actually rendered.
  await expect
    .element(screen.getByText('role granted: admin to usr_9'))
    .not.toBeInTheDocument();
});

test('normalizes shared facet values and displays unknown selections', async () => {
  const { screen, router } = await renderAt('/?service=missing%20,%20missing,');
  await expect
    .element(screen.getByText('missing', { exact: true }))
    .toBeInTheDocument();
  expect(router.state.location.search.service).toBe('missing');
});

test('a navigation supersedes an uncommitted search', async () => {
  const { screen, router } = await renderAt('/?q=first');
  await expect
    .element(screen.getByPlaceholder('Search logs…'))
    .toHaveValue('first');
  await router.navigate({ to: '/', search: { q: 'second' } });
  await expect
    .element(screen.getByPlaceholder('Search logs…'))
    .toHaveValue('second');
  await screen.getByPlaceholder('Search logs…').fill('superseded');
  router.history.back();
  await expect.poll(() => router.state.location.search.q).toBe('first');
  await expect
    .element(screen.getByPlaceholder('Search logs…'))
    .toHaveValue('first');
  await new Promise((resolve) => setTimeout(resolve, 350));
  expect(router.state.location.search.q).toBe('first');
});

test('traversal wins over a draft even when several entries share a numeric-looking query', async () => {
  const { screen, router } = await renderAt('/');
  const input = screen.getByPlaceholder('Search logs…');
  await input.fill('123');
  await expect.poll(() => router.state.location.search.q).toBe('123');
  for (const level of ['info', 'error'])
    await router.navigate({ to: '/', search: { q: '123', level } });
  await input.fill('draft');
  router.history.go(-2);
  await expect.element(input).toHaveValue('123');
  await input.fill('another');
  router.history.forward();
  await expect.element(input).toHaveValue('123');
  await new Promise((resolve) => setTimeout(resolve, 320));
  expect(router.state.location.search).toMatchObject({
    level: 'info',
    q: '123',
  });
});

test('a changed query pushed during the debounce supersedes the draft', async () => {
  const { screen, router } = await renderAt('/');
  const input = screen.getByPlaceholder('Search logs…');
  await input.fill('draft');
  await router.navigate({ to: '/', search: { q: 'external' } });
  await expect.element(input).toHaveValue('external');
  await new Promise((resolve) => setTimeout(resolve, 320));
  expect(router.state.location.search.q).toBe('external');
});

test('URL facets appear before metadata arrives', async () => {
  const gate = deferred();
  worker.use(
    http.get('/api/logs/meta', async () => {
      await gate.promise;
      return undefined;
    }),
  );
  try {
    const { screen } = await renderAt('/?service=missing');
    await expect
      .element(screen.getByText('missing', { exact: true }))
      .toBeInTheDocument();
  } finally {
    gate.resolve();
  }
});

test('a paused filter replacement labels the original rows until success or failure', async () => {
  await page.viewport(1100, 400);
  const { screen, router } = await renderAt('/');
  const row = screen.getByText('role granted: admin to usr_9');
  await expect.element(row).toBeInTheDocument();
  await screen.getByTestId('tail-toggle').click();
  const viewport = screen.container.querySelector(
    '[data-slot="scroll-area-viewport"]',
  );
  if (!viewport) throw new Error('Missing viewport');
  viewport.scrollTop = 10;
  await new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  );
  const before = viewport.scrollTop;
  const first = deferred();
  const second = deferred();
  let started = 0;
  worker.use(
    http.get('/api/logs', async ({ request }) => {
      const q = new URL(request.url).searchParams.get('q');
      if (q === 'fail') return new HttpResponse(null, { status: 500 });
      started++;
      await (q === 'first' ? first : second).promise;
      return undefined;
    }),
  );
  try {
    for (const [i, q] of ['first', 'charge'].entries()) {
      await router.navigate({ to: '/', search: { q } });
      await expect.poll(() => started).toBe(i + 1);
      await expect
        .element(screen.getByText('Showing previous results · all logs'))
        .toBeVisible();
      expect(viewport.closest('[inert]')?.getAttribute('aria-busy')).toBe(
        'true',
      );
      expect(viewport.scrollTop).toBe(before);
    }
    second.resolve();
    await expect.element(row).not.toBeInTheDocument();
    first.resolve();
    await expect.element(screen.getByText('charge declined')).toBeVisible();
    expect(viewport.closest('[inert]')).toBeNull();
    await router.navigate({ to: '/', search: { q: 'fail' } });
    await expect
      .element(screen.getByText('Unable to load logs.'))
      .toBeVisible();
    await expect
      .element(screen.getByText('charge declined'))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByText(/Showing previous results/))
      .not.toBeInTheDocument();
    await expect.element(screen.getByText('Retry now')).toBeVisible();
  } finally {
    first.resolve();
    second.resolve();
  }
});

test('an earlier search confirmation cannot overwrite the next edit', async () => {
  const { screen, router } = await renderAt('/');
  const input = screen.getByPlaceholder('Search logs…');
  await expect.element(input).toHaveValue('');
  const gate = deferred();
  const navigate = router.navigate;
  const delayed = vi
    .spyOn(router, 'navigate')
    .mockImplementationOnce(async (options: Parameters<typeof navigate>[0]) => {
      await gate.promise;
      return navigate(options);
    });
  let last: string | null = null;
  worker.use(
    http.get('/api/logs', ({ request }) => {
      last = new URL(request.url).searchParams.get('q');
      return undefined;
    }),
  );
  try {
    await input.fill('ab');
    await expect.poll(() => delayed.mock.calls.length).toBe(1);
    await input.fill('abc');
    gate.resolve();
    await expect.poll(() => router.state.location.search.q).toBe('abc');
    await expect.poll(() => last).toBe('abc');
    await expect.element(input).toHaveValue('abc');
  } finally {
    gate.resolve();
    delayed.mockRestore();
  }
});

test('rapid facet toggles compose with the search draft', async () => {
  const { screen, router } = await renderAt('/');
  const info = screen.getByRole('button', { name: 'info', exact: true });
  await expect.element(info).toBeVisible();
  const input = screen.getByPlaceholder('Search logs…');
  await input.fill('queued');
  info.element().dispatchEvent(new MouseEvent('click', { bubbles: true }));
  screen
    .getByRole('button', { name: 'error', exact: true })
    .element()
    .dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await expect
    .poll(() => router.state.location.search)
    .toMatchObject({ level: 'info,error', q: 'queued' });
  await expect.element(input).toHaveValue('queued');
});
