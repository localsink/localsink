import { expect, ingestLog, test } from './fixtures.ts';

// The live tail is 1 s HTTP polling of GET /api/logs?after_id=…, which is what
// the timeouts below are multiples of.

test('a newly ingested log appears at the live edge', async ({
  app,
  request,
}) => {
  await app.goto();

  await ingestLog(request, {
    service_name: 'e2e-tail',
    message: 'hello from the tail',
  });

  await expect(app.rowWithText('e2e-tail')).toBeVisible({ timeout: 5_000 });
  // Pinned to the live edge → the arrival is the last (newest) row.
  await expect(app.logRows.last()).toContainText('e2e-tail');
});

test('arrivals while scrolled up collect in the jump pill', async ({
  app,
  request,
}) => {
  await app.goto();

  // Force the list to overflow so there's somewhere to scroll up to.
  for (let i = 0; i < 40; i += 1) {
    await ingestLog(request, {
      service_name: 'e2e-bulk',
      message: `bulk ${String(i)}`,
    });
  }
  await expect(app.rowWithText('bulk 39')).toBeVisible({ timeout: 8_000 });

  // Scrolling to the top releases the pin; arrivals then buffer.
  await app.logRows.first().scrollIntoViewIfNeeded();

  await ingestLog(request, { service_name: 'e2e-pill', message: 'e2e-pill' });

  await expect(app.jumpPill).toBeVisible({ timeout: 5_000 });
  await expect(app.jumpPill).toContainText('new');
  await expect(app.rowWithText('e2e-pill')).toHaveCount(0);

  await app.jumpPill.click();
  await expect(app.rowWithText('e2e-pill')).toBeVisible();
  await expect(app.jumpPill).toHaveCount(0);
});

test('pausing the tail holds new logs until resumed', async ({
  app,
  request,
}) => {
  await app.goto();

  await app.tailToggle.click();
  await expect(app.tailToggle).toContainText('paused');

  await ingestLog(request, { service_name: 'e2e-pause', message: 'e2e-pause' });

  // More than two poll intervals: a live tail would have shown it by now.
  await app.page.waitForTimeout(2_500);
  await expect(app.rowWithText('e2e-pause')).toHaveCount(0);

  await app.tailToggle.click();
  await expect(app.rowWithText('e2e-pause')).toBeVisible({ timeout: 5_000 });
});

test('late timestamps stay in insertion order across live eviction and history', async ({
  app,
  backend,
}) => {
  await app.goto();
  await app.tailToggle.click();
  for (let i = 1; i <= 1001; i += 1) {
    await backend.db.createLog({
      service_name: 'late',
      level: 'info',
      message: `late event #${String(i)}.`,
      timestamp: 1002 - i,
    });
  }
  await app.tailToggle.click();
  await expect(app.logRows.last()).toContainText('late event #1001.', {
    timeout: 15000,
  });
  await expect(app.logRows).toHaveCount(1000);
  await expect(app.logRows.first()).toContainText('late event #2.');
  await app.logRows.first().scrollIntoViewIfNeeded();
  await expect(app.rowWithText('late event #1.')).toHaveCount(1);
  const late = await app.rowWithText('late event #').allTextContents();
  expect(late.length).toBeGreaterThan(950);
  expect(
    late.every((text, index) =>
      text.includes(`late event #${String(index + 1)}.`),
    ),
  ).toBe(true);
});

const history = (url: URL) =>
  url.pathname === '/api/logs' && url.searchParams.has('cursor');

const latest = (url: URL) =>
  url.pathname === '/api/logs' &&
  !url.searchParams.has('after_id') &&
  !url.searchParams.has('cursor') &&
  url.searchParams.get('limit') !== '1';

test('returning to live cancels older history before it can prepend a stale page', async ({
  app,
  backend,
}) => {
  const insert = async (count: number) => {
    for (let i = 0; i < count; i += 1)
      await backend.db.createLog({
        service_name: 'race',
        level: 'info',
        timestamp: 1,
        message: 'race row',
      });
  };
  await insert(100);
  await app.goto();
  await app.tailToggle.click();
  const bottom = Number(await app.logRows.last().getAttribute('data-log-id'));
  const { page } = app;
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(history, async (route) => {
    held.resolve();
    await release.promise;
    await route.continue();
  });
  try {
    await app.logRows.first().scrollIntoViewIfNeeded();
    await held.promise;
    const aborted = page.waitForEvent('requestfailed', (req) =>
      history(new URL(req.url())),
    );
    await app.logRows.last().scrollIntoViewIfNeeded();
    await aborted;
    await insert(1000);
    await app.tailToggle.click();
    await expect(app.logRows.last()).toHaveAttribute(
      'data-log-id',
      String(bottom + 1000),
      { timeout: 15000 },
    );
  } finally {
    release.resolve();
  }
  await page.unrouteAll({ behavior: 'wait' });
  expect(
    await app.page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-log-id]'), (row) =>
        Number(row.getAttribute('data-log-id')),
      ),
    ),
  ).toEqual(Array.from({ length: 1000 }, (_, i) => bottom + i + 1));
});

test('scrolling up while the latest page is in flight protects the reading position', async ({
  app,
  backend,
}) => {
  await app.goto();
  await app.tailToggle.click();
  for (let i = 0; i < 5000; i += 1)
    await backend.db.createLog({
      service_name: 'race',
      level: 'info',
      timestamp: 1,
      message: 'race row',
    });
  const { page } = app;
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(latest, async (route) => {
    held.resolve();
    await release.promise;
    await route.continue();
  });
  try {
    await app.tailToggle.click();
    await held.promise;
    const last = await app.logRows.last().getAttribute('data-log-id');
    const aborted = page.waitForEvent('requestfailed', (req) =>
      latest(new URL(req.url())),
    );
    const anchor = app.logRows.nth(100);
    await anchor.scrollIntoViewIfNeeded();
    await aborted;
    const top = await anchor.evaluate((el) => el.getBoundingClientRect().top);
    release.resolve();
    await expect(app.jumpPill).toHaveText('↓ live');
    const probe = await page.waitForRequest((req) => {
      const url = new URL(req.url());
      return (
        url.pathname === '/api/logs' && url.searchParams.get('limit') === '1'
      );
    });
    expect([...new URL(probe.url()).searchParams.keys()].toSorted()).toEqual([
      'limit',
      'order',
    ]);
    expect(await anchor.evaluate((el) => el.getBoundingClientRect().top)).toBe(
      top,
    );
    expect(await app.logRows.last().getAttribute('data-log-id')).toBe(last);
  } finally {
    release.resolve();
  }
});
