import { expect, test } from './fixtures.ts';

// The browser URL param is `service`; the backend's is `service_name`.

test('facets filter rows and sync to the URL', async ({ app }) => {
  await app.goto();

  await app.facet('api').click();
  await expect(app.page).toHaveURL(/service=api/);
  await expect(app.rowWithText('GET /health 200')).toBeVisible();
  await expect(app.rowWithText('user login succeeded')).toHaveCount(0);

  await app.facet('error').click();
  await expect(app.page).toHaveURL(/service=api/);
  await expect(app.page).toHaveURL(/level=error/);
  await expect(app.rowWithText('unhandled exception')).toBeVisible();
  await expect(app.rowWithText('GET /health 200')).toHaveCount(0);
});

test('filters rehydrate from the URL on reload', async ({ app }) => {
  await app.goto();
  await app.facet('api').click();
  await app.facet('error').click();
  await expect(app.rowWithText('unhandled exception')).toBeVisible();

  await app.page.reload();

  await expect(app.facet('api')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.facet('error')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.rowWithText('unhandled exception')).toBeVisible();
  await expect(app.rowWithText('GET /health 200')).toHaveCount(0);
});

test('an impossible facet combination shows the empty state', async ({
  app,
}) => {
  await app.goto();
  // `web` only has info/debug rows — pairing it with `error` yields nothing.
  await app.facet('web').click();
  await app.facet('error').click();

  await expect(app.emptyState).toBeVisible();
  await expect(app.logRows).toHaveCount(0);
});

test('quick filters keep the original rows at full opacity without flashing a status', async ({
  app,
}) => {
  const { page } = app;
  const now = new Date('2026-01-01T12:00:00Z');
  await page.clock.install({ time: now });
  await app.goto();
  await expect(app.facet('info')).toBeVisible();
  await page.clock.pauseAt(new Date(now.getTime() + 60_000));

  const release = Promise.withResolvers<void>();
  await page.route(
    (url) => url.pathname === '/api/logs' && url.searchParams.has('level'),
    async (route) => {
      await release.promise;
      await route.continue();
    },
  );
  const busy = page.locator('[aria-busy="true"][inert]');
  const previous = page.getByText(/Showing previous results/);
  try {
    await app.facet('info').click();
    await expect(busy).toHaveCount(1);
    await page.clock.runFor(100);
    await expect(busy).toHaveCSS('opacity', '1');
    await expect(previous).toHaveCount(0);
  } finally {
    release.resolve();
  }
  await expect(busy).toHaveCount(0);
  await page.clock.runFor(300);
  await expect(previous).toHaveCount(0);
  await expect(app.rowWithText('charge declined')).toHaveCount(0);
});
