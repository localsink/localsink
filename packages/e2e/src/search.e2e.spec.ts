import { sampleLogs } from '@localsink/contract/fixtures';

import { expect, test } from './fixtures.ts';

test('full-text search narrows to matching rows and clears back', async ({
  app,
}) => {
  await app.goto();
  await expect(app.logRows).toHaveCount(sampleLogs.length);

  await app.search.fill('slow query');
  // Of the seed, only "slow query detected" matches both terms.
  await expect(app.rowWithText('slow query detected')).toBeVisible();
  await expect(app.rowWithText('GET /health 200')).toHaveCount(0);
  await expect(app.logRows).toHaveCount(1);

  await app.search.fill('');
  await expect(app.rowWithText('GET /health 200')).toBeVisible();
  await expect(app.logRows).toHaveCount(sampleLogs.length);
});

test('mount normalization preserves a draft and the normalized service', async ({
  app,
}) => {
  const requests: string[] = [];
  app.page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.pathname === '/api/logs') requests.push(url.search);
  });
  await app.page.goto('/?service=a,,a');
  await app.search.fill('queued');
  await expect
    .poll(() => new URL(app.page.url()).searchParams.get('q'))
    .toBe('queued');
  expect(new URL(app.page.url()).searchParams.getAll('service')).toEqual(['a']);
  await expect(app.search).toHaveValue('queued');
  await expect
    .poll(() => new URLSearchParams(requests.at(-1)).get('q'))
    .toBe('queued');
  expect(new URLSearchParams(requests.at(-1)).getAll('service_name')).toEqual([
    'a',
  ]);
});

test('a facet click keeps pending text and traversal cancels the next draft', async ({
  app,
}) => {
  await app.goto();
  const { page } = app;
  const sent = page.waitForRequest((req) => {
    const url = new URL(req.url());
    return (
      url.pathname === '/api/logs' &&
      url.searchParams.get('q') === 'queued' &&
      url.searchParams.get('level') === 'info'
    );
  });
  await app.search.fill('queued');
  await app.facet('info').click();
  await sent;
  await expect(page).toHaveURL(/level=info/);
  await expect(page).toHaveURL(/q=queued/);
  await expect(app.search).toHaveValue('queued');
  await page.goBack();
  await expect(app.search).toHaveValue('');
  await page.goForward();
  await expect(app.search).toHaveValue('queued');
  await app.facet('api').click();
  await app.search.fill('abandoned');
  await page.goBack();
  await expect(app.search).toHaveValue('queued');
  await page.waitForTimeout(320);
  expect(new URL(page.url()).searchParams.has('service')).toBe(false);
  expect(new URL(page.url()).searchParams.get('q')).toBe('queued');
});
