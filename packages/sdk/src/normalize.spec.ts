import { normalizeLog } from './normalize.ts';
import type { LogInput } from './normalize.ts';

const normalize = (input: Partial<LogInput>) =>
  normalizeLog({ level: 'info', message: 'hi', ...input });

describe('normalizeLog', () => {
  it('leaves a valid log unchanged', () => {
    const log = {
      timestamp: 1700000000000,
      level: 'error',
      message: 'failed',
      trace_id: 'abc',
      span_id: 'def',
      logger: 'db',
      error: { message: 'boom', stack: 'at ...', type: 'TypeError', code: 5 },
      attributes: { id: 1, nested: { ok: true } },
    };
    expect(normalizeLog(log)).toEqual(log);
  });

  it('uses null for missing optional fields', () => {
    expect(normalize({})).toEqual({
      timestamp: expect.any(Number),
      level: 'info',
      message: 'hi',
      trace_id: null,
      span_id: null,
      logger: null,
      error: null,
      attributes: null,
    });
  });

  it.each([
    '2024-01-01T00:00:00.000Z',
    '2024-01-01T00:00:00.000000000Z',
    new Date('2024-01-01'),
    Date.UTC(2024, 0, 1) + 0.5,
  ])('converts the timestamp %s to epoch milliseconds', (timestamp) => {
    expect(normalize({ timestamp }).timestamp).toBe(Date.UTC(2024, 0, 1));
  });

  it.each([undefined, null, 'not-a-date', -1, Number.NaN])(
    'uses the current time for a timestamp of %s',
    (timestamp) => {
      const before = Date.now();
      expect(normalize({ timestamp }).timestamp).toBeGreaterThanOrEqual(before);
    },
  );

  it('converts numeric trace and span ids', () => {
    expect(normalize({ trace_id: 1, span_id: 2 })).toMatchObject({
      trace_id: '1',
      span_id: '2',
    });
  });

  it.each([
    [42, '42'],
    [{ a: 1 }, '{"a":1}'],
    [null, ''],
  ])('converts a message of %j from an untyped caller', (message, expected) => {
    const log: LogInput = JSON.parse(
      JSON.stringify({ level: 'info', message }),
    );
    expect(normalizeLog(log).message).toBe(expected);
  });

  describe('error', () => {
    it.each([
      ['db down', { message: 'db down' }],
      [404, { message: '404' }],
      [['a', 'b'], { message: '["a","b"]' }],
      [{}, null],
      [
        { message: { a: 1 }, type: 7, stack: null },
        { message: '{"a":1}', type: '7' },
      ],
    ])('converts %j', (error, expected) => {
      expect(normalize({ error }).error).toEqual(expected);
    });

    it('reads an Error, including its own properties', () => {
      const error = Object.assign(new TypeError('boom'), { code: 'E_DB' });
      expect(normalize({ error }).error).toEqual({
        type: 'TypeError',
        message: 'boom',
        stack: error.stack,
        code: 'E_DB',
      });
    });
  });

  it("keeps an error's own type instead of its class name", () => {
    // What body-parser 2.4 passes to Express for a JSON body it can't parse
    const error = Object.assign(new SyntaxError('Unexpected token'), {
      type: 'entity.parse.failed',
      status: 400,
    });
    expect(normalize({ error }).error).toMatchObject({
      type: 'entity.parse.failed',
      message: 'Unexpected token',
      status: 400,
    });
  });

  it('leaves out only the fields that cannot be serialized', () => {
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    const fields = { circular, big: 1n, id: 1 };
    expect(normalize({ attributes: fields, error: fields })).toMatchObject({
      attributes: { id: 1 },
      error: { id: 1 },
    });
    expect(normalize({ error: [circular] }).error).toEqual({
      message: '[object Array]',
    });
  });
});
