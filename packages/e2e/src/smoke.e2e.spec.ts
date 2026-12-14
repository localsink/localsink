import { sampleLogs } from '@localsink/contract/fixtures';

import { expect, test } from './fixtures.ts';

test('loads the SPA and renders seeded logs from the real backend', async ({
  app,
}) => {
  await app.goto();

  await expect(app.editionBadge).toBeVisible();

  // Populated from GET /api/logs/meta.
  for (const service of ['api', 'auth', 'worker', 'payments']) {
    await expect(app.facet(service)).toBeVisible();
  }

  await expect(app.logRows).toHaveCount(sampleLogs.length);
  await app.expectState('connected');
  await expect(app.tailToggle).toContainText('tailing');
});

test('expands and collapses a log row', async ({ app }) => {
  await app.goto();

  const rowButton = app
    .rowWithText('slow query detected')
    .getByRole('button')
    .first();
  await expect(rowButton).toHaveAttribute('aria-expanded', 'false');
  // The collapsed row shows only the first 3 attribute chips (AttrStrip
  // MAX_CHIPS); `rows` is the hidden 4th, so its value is expansion-only.
  await expect(app.page.getByText('18402')).toHaveCount(0);

  await rowButton.click();
  await expect(rowButton).toHaveAttribute('aria-expanded', 'true');
  await expect(app.page.getByText('18402')).toBeVisible();

  await rowButton.click();
  await expect(rowButton).toHaveAttribute('aria-expanded', 'false');
  await expect(app.page.getByText('18402')).toHaveCount(0);
});

test('the viewer remains usable with storage disabled and keyboard disclosure', async ({
  app,
}) => {
  await app.page.addInitScript(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      get() {
        throw new Error('storage blocked');
      },
    });
  });
  await app.goto();
  const control = app.rowWithText('slow query detected').getByRole('button');
  await control.press('Enter');
  await expect(control).toHaveAttribute('aria-expanded', 'true');
  await control.press('Space');
  await expect(control).toHaveAttribute('aria-expanded', 'false');
});
