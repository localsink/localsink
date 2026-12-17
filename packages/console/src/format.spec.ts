import { format } from 'node:util';

import { formatFallback } from './format.ts';

describe('formatFallback', () => {
  it.each([
    [['hello', 'world', 42, true, null, undefined]],
    [['hello %s, you are %d', 'world', 42]],
    [['%i %f', '42.9px', '1.5']],
    [['%cstyled', 'color: red']],
    [['100%']],
    [['%s and %s', 'one']],
    [['%d%%', 50]],
    [[42, 'is a number']],
    [[]],
  ])('matches util.format for %j', (args) => {
    expect(formatFallback(...args)).toBe(format(...args));
  });

  it('prints objects as JSON', () => {
    expect(formatFallback('user', { id: 1 }, [1, 2])).toBe(
      'user {"id":1} [1,2]',
    );
    expect(formatFallback('%o', { id: 1 })).toBe('{"id":1}');
  });

  it('prints errors without their stack', () => {
    expect(formatFallback('failed', new TypeError('boom'))).toBe(
      'failed TypeError: boom',
    );
  });

  it('does not throw on circular references or symbols', () => {
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    expect(formatFallback(circular)).toBe('[object Object]');
    expect(formatFallback('%d', Symbol('x'))).toBe('NaN');
  });
});
