import { expect, test } from './fixtures.ts';

test('the stored theme applies before React and system changes remain live', async ({
  app,
}) => {
  const { page } = app;
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => {
    if (!localStorage.getItem('vite-ui-theme'))
      localStorage.setItem('vite-ui-theme', 'light');
  });
  const gate = Promise.withResolvers<void>();
  await page.route('**/assets/*.js', async (route) => {
    await gate.promise;
    await route.continue();
  });
  try {
    await page.goto('/', { waitUntil: 'commit' });
    await expect(page.locator('html')).toHaveClass(/\blight\b/);
  } finally {
    gate.resolve();
  }
  await expect(app.search).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/\blight\b/);
  await page.evaluate(() => localStorage.setItem('vite-ui-theme', 'system'));
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveClass(/\blight\b/);
});

test('the sidebar follows the mobile media query in both directions', async ({
  app,
}) => {
  const { page } = app;
  await app.goto();
  await page.setViewportSize({ width: 767, height: 640 });
  await expect(app.tailToggle).toHaveCount(0);
  await page.getByRole('button', { name: 'Toggle Sidebar' }).click();
  await expect(page.locator('[data-mobile="true"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 768, height: 640 });
  await expect(app.tailToggle).toBeVisible();
  await expect(page.locator('[data-mobile="true"]')).toHaveCount(0);
});

test('the root error view retries an unexpected row render failure', async ({
  app,
}) => {
  await app.page.route(
    (url) => url.pathname === '/api/logs',
    (route) =>
      route.fulfill({
        json: {
          data: [{ id: 1, level: null }],
          next_cursor: null,
          has_more: false,
        },
      }),
    { times: 1 },
  );
  await app.page.goto('/?level=info');
  await expect(app.page.getByRole('alert')).toContainText('couldn’t display');
  await app.page.getByRole('button', { name: 'Try again' }).click();
  await expect(app.logRows.first()).toBeVisible();
  await expect(app.facet('info')).toHaveAttribute('aria-pressed', 'true');
});

test('visibility and focus do not refetch paused logs or scheduled queries', async ({
  app,
}) => {
  const requests: string[] = [];
  app.page.on('request', (req) => {
    const { pathname } = new URL(req.url());
    if (['/api/logs', '/api/license', '/api/logs/meta'].includes(pathname))
      requests.push(pathname);
  });
  await app.goto();
  await expect(app.editionBadge).toBeVisible();
  await expect(app.facet('info')).toBeVisible();
  await app.tailToggle.click();
  await expect(app.tailToggle).toContainText('paused');
  requests.length = 0;
  await app.page.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await app.page.waitForTimeout(1100);
  expect(requests).toEqual([]);
  await app.editionBadge.click();
  await expect.poll(() => requests).toContain('/api/license');
});
