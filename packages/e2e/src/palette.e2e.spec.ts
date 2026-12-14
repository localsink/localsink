import { expect, test } from './fixtures.ts';

test('raw labels and stable colors survive delayed metadata and reload', async ({
  app,
  backend,
}) => {
  const levels = ['constructor', '__proto__', 'custom', 'WARNING', 'warn'];
  for (const level of levels)
    await backend.db.createLog({
      service_name: 'late',
      level,
      message: 'raw ' + level,
      timestamp: 1,
    });
  const gate = Promise.withResolvers<void>();
  const { page } = app;
  await page.route('**/api/logs/meta*', async (route) => {
    await gate.promise;
    await route.continue();
  });
  const colors = () =>
    Promise.all(
      levels.map((level) =>
        app
          .rowWithText('raw ' + level)
          .getByText(level, { exact: true })
          .evaluate((el) => getComputedStyle(el).color),
      ),
    );
  try {
    await app.goto();
    const initial = await colors();
    expect(initial.at(-1)).toBe(initial.at(-2));
    gate.resolve();
    await expect(
      page
        .getByRole('group', { name: 'Severity' })
        .getByRole('button', { name: 'custom' }),
    ).toBeVisible();
    expect(await colors()).toEqual(initial);
    await page.reload();
    expect(await colors()).toEqual(initial);
  } finally {
    gate.resolve();
  }
});
