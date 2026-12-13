import { expect, test } from 'vitest';

import { levelStyleFor, matchSeverity } from './levels.ts';
import { PALETTE, paletteColor } from './service-color.ts';

test('aliases reuse canonical styles without mapping inherited properties', () => {
  expect(levelStyleFor('WARNING')).toBe(levelStyleFor('warn'));
  expect(levelStyleFor('fatal')).toBe(levelStyleFor('error'));
  for (const level of ['constructor', '__proto__', 'custom']) {
    expect(matchSeverity(level)).toBeNull();
    expect(levelStyleFor(level)).toMatchObject({
      rank: -1,
      color: paletteColor(level),
    });
  }
});

test('custom styles stay bounded and stable independent of metadata order', () => {
  const names = Array.from(
    { length: 1000 },
    (_, index) => 'level' + String(index),
  );
  const styles = names.map(levelStyleFor);
  expect(new Set(styles).size).toBe(PALETTE.length);
  for (const [index, name] of names.toReversed().entries())
    expect(levelStyleFor(name)).toBe(styles.at(-1 - index));
});
