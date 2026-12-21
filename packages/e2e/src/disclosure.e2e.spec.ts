import { expect, test } from './fixtures.ts';

test('one tab stop supports keyboard navigation, native activation and text selection', async ({
  app,
}) => {
  await app.goto();
  const { page, logRows } = app;
  const buttons = logRows.getByRole('button');
  await expect(page.locator('[data-disclosure][tabindex="0"]')).toHaveCount(1);
  await expect(buttons.last()).toHaveAttribute('tabindex', '0');
  await buttons.last().focus();
  for (const [key, index] of [
    ['Home', 0],
    ['ArrowDown', 1],
    ['ArrowUp', 0],
    ['End', -1],
  ] as const) {
    await page.keyboard.press(key);
    await expect(buttons.nth(index)).toBeFocused();
    await expect(buttons.nth(index)).toHaveAttribute('tabindex', '0');
  }
  // Modified keys belong to the browser: focus stays and nothing is prevented.
  // The handle resolves once the listener is attached, before the key is pressed.
  const prevented = await page.evaluateHandle(() => {
    const result = new Promise<boolean>((resolve) => {
      document.addEventListener(
        'keydown',
        (event) => setTimeout(() => resolve(event.defaultPrevented)),
        { once: true },
      );
    });
    return { result };
  });
  await page.keyboard.press('Shift+ArrowUp');
  expect(await prevented.evaluate(({ result }) => result)).toBe(false);
  await expect(buttons.last()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(buttons.last()).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Space');
  await expect(buttons.last()).toHaveAttribute('aria-expanded', 'false');
  const text = page.getByText('slow query detected', { exact: true });
  await text.scrollIntoViewIfNeeded();
  const box = await text.boundingBox();
  if (!box) throw new Error('Missing text');
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 54, y, { steps: 8 });
  await page.mouse.up();
  expect(
    await page.evaluate(() => window.getSelection()?.toString()),
  ).toBeTruthy();
  const control = app.rowWithText('slow query detected').getByRole('button');
  await expect(control).toHaveAttribute('aria-expanded', 'false');
  await control.click();
  await app.facet('api').click();
  await expect(page.locator('[inert] [data-log-id]')).toHaveCount(0);
  await expect(control).toHaveAttribute('aria-expanded', 'true');
  await app.facet('error').click();
  await expect(control).toHaveCount(0);
  await expect(
    page.locator('[data-disclosure][aria-expanded="true"]'),
  ).toHaveCount(0);
});

test('focus follows both window trims only when the removed disclosure owns it', async ({
  app,
  backend,
}) => {
  const write = async (count: number) => {
    for (let i = 0; i < count; i++)
      await backend.db.createLog({
        service_name: 'keyboard',
        level: 'info',
        timestamp: 1,
        message: 'row',
      });
  };
  await write(150);
  await app.goto();
  await app.tailToggle.click();
  await write(950);
  await app.tailToggle.click();
  const { logRows, page } = app;
  await expect(logRows).toHaveCount(1000, { timeout: 10000 });
  await expect(page.locator('[data-disclosure][tabindex="0"]')).toHaveCount(1);
  const buttons = page.locator('[data-disclosure]');
  const top = Number(await logRows.first().getAttribute('data-log-id'));
  await buttons.first().evaluate((button) => {
    if (button instanceof HTMLElement) button.focus({ preventScroll: true });
  });
  await expect(buttons.first()).toBeFocused();
  await write(1);
  await expect(logRows.first()).toHaveAttribute('data-log-id', String(top + 1));
  await expect(buttons.first()).toBeFocused();

  // Click actual whitespace while the same disclosure is still mounted.
  await page.locator('header').click({ position: { x: 4, y: 5 } });
  await expect(buttons.first()).not.toBeFocused();
  await write(1);
  await expect(logRows.first()).toHaveAttribute('data-log-id', String(top + 2));
  await expect(buttons.first()).not.toBeFocused();

  await buttons.last().focus();
  const bottom = await logRows.last().getAttribute('data-log-id');
  await logRows.first().scrollIntoViewIfNeeded();
  await expect(logRows.last()).not.toHaveAttribute(
    'data-log-id',
    String(bottom),
  );
  await expect(buttons.last()).toBeFocused();
  await expect(app.jumpPill).toHaveText('↓ live');
  await app.search.focus();
  await logRows.first().scrollIntoViewIfNeeded();
  await expect(logRows.first()).toHaveAttribute(
    'data-log-id',
    String(top - 98),
  );
  await expect(app.search).toBeFocused();
});

test('Back keeps focus in the logs group when a disclosure becomes inert', async ({
  app,
}) => {
  const { page } = app;
  await app.goto();
  await app.facet('info').click();
  await expect(app.rowWithText('charge declined')).toHaveCount(0);
  await page.locator('[data-disclosure]').last().focus();
  const logs = page.getByRole('group', { name: 'Logs', exact: true });
  const release = Promise.withResolvers<void>();
  await page.route(
    (url) => url.pathname === '/api/logs' && !url.searchParams.has('after_id'),
    async (route) => {
      await release.promise;
      await route.continue();
    },
  );
  try {
    await page.goBack();
    await expect(logs.locator('[aria-busy=true][inert]')).toHaveCount(1);
    await expect(logs).toBeFocused();
    await app.search.focus();
  } finally {
    release.resolve();
  }
  await expect(app.rowWithText('charge declined')).toHaveCount(1);
  await expect(app.search).toBeFocused();
});
