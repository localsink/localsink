import { mapConsoleArgs } from './mapper.ts';

describe('mapConsoleArgs', () => {
  describe('level', () => {
    it.each(['log', 'error', 'warn', 'info', 'debug', 'trace'] as const)(
      'passes level %s through unchanged',
      (level) => {
        const result = mapConsoleArgs(level, ['msg']);
        expect(result.level).toBe(level);
      },
    );
  });

  describe('message formatting', () => {
    it('uses a single string argument as the message', () => {
      const result = mapConsoleArgs('log', ['hello world']);
      expect(result.message).toBe('hello world');
    });

    it('space-joins multiple string arguments', () => {
      const result = mapConsoleArgs('log', ['hello', 'world']);
      expect(result.message).toBe('hello world');
    });

    it('formats %s specifiers', () => {
      const result = mapConsoleArgs('log', ['hello %s', 'world']);
      expect(result.message).toBe('hello world');
    });

    it('formats %d specifiers', () => {
      const result = mapConsoleArgs('log', ['count: %d', 42]);
      expect(result.message).toBe('count: 42');
    });

    it('converts a number argument to a string', () => {
      const result = mapConsoleArgs('log', [42]);
      expect(result.message).toBe('42');
    });
  });

  describe('error extraction', () => {
    it('extracts message, stack, and type when first arg is an Error', () => {
      const err = new TypeError('something went wrong');
      const result = mapConsoleArgs('error', [err]);
      expect(result.error).toMatchObject({
        message: 'something went wrong',
        type: 'TypeError',
      });
      expect(result.error?.stack).toContain('TypeError');
    });

    it('extracts error when it is not the first argument', () => {
      const err = new TypeError('something went wrong');
      const result = mapConsoleArgs('error', ['DB failed', err]);
      expect(result.error).toMatchObject({
        message: 'something went wrong',
        type: 'TypeError',
      });
    });

    it('preserves custom enumerable error properties such as code', () => {
      const err = Object.assign(new Error('not found'), { code: 'ENOENT' });
      const result = mapConsoleArgs('error', [err]);
      expect(result.error).toMatchObject({
        message: 'not found',
        type: 'Error',
        code: 'ENOENT',
      });
    });

    it('omits error when first arg is a string', () => {
      const result = mapConsoleArgs('error', ['plain message']);
      expect(result.error).toBeUndefined();
    });

    it('omits error when args is empty', () => {
      const result = mapConsoleArgs('log', []);
      expect(result.error).toBeUndefined();
    });
  });

  describe('attributes', () => {
    it('collects the fields of plain object arguments', () => {
      const result = mapConsoleArgs('log', ['hi', { id: 1 }, { ok: true }]);
      expect(result.attributes).toEqual({ id: 1, ok: true });
      expect(result.message).toBe('hi { id: 1 } { ok: true }');
    });

    it('ignores arrays, class instances and errors', () => {
      const result = mapConsoleArgs('log', [[1], new Date(), new Error('x')]);
      expect(result.attributes).toBeUndefined();
    });
  });

  it('drops only the fields that cannot be serialized', () => {
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    const fields = { circular, big: 1n, id: 1 };
    const result = mapConsoleArgs('error', [
      fields,
      Object.assign(new Error('boom'), fields),
    ]);
    expect(result.attributes).toEqual({ id: 1 });
    expect(result.error).toEqual({
      id: 1,
      message: 'boom',
      type: 'Error',
      stack: expect.any(String),
    });
  });

  it('sends the causes of an error', () => {
    const cause = new TypeError('middle', { cause: 'root' });
    const { error } = mapConsoleArgs('error', [new Error('outer', { cause })]);
    expect(error?.stack).toMatch(
      /^Error: outer[^]*\ncaused by: TypeError: middle[^]*\ncaused by: root$/,
    );
  });

  it.each([
    // What body-parser 2.4 sets when it can't parse a JSON body
    ['entity.parse.failed', 'entity.parse.failed'],
    // The server only accepts a string
    [7, 'SyntaxError'],
  ])("sends an error's own type of %j as %j", (type, expected) => {
    const error = Object.assign(new SyntaxError('Unexpected token'), { type });
    expect(mapConsoleArgs('error', [error]).error?.type).toBe(expected);
  });

  it('starts with the message when an error with a cause has no stack', () => {
    const error = Object.assign(new Error('outer', { cause: 'root' }), {
      stack: undefined,
    });
    expect(mapConsoleArgs('error', [error]).error?.stack).toBe(
      'outer\ncaused by: root',
    );
  });

  describe('timestamp', () => {
    it('sets timestamp to a number close to Date.now()', () => {
      const before = Date.now();
      const result = mapConsoleArgs('log', ['msg']);
      const after = Date.now();
      expect(result.timestamp).toBeGreaterThanOrEqual(before);
      expect(result.timestamp).toBeLessThanOrEqual(after);
    });
  });

  describe('logger', () => {
    it('sets logger to "console"', () => {
      const result = mapConsoleArgs('log', ['msg']);
      expect(result.logger).toBe('console');
    });
  });

  describe('optional fields', () => {
    it('omits trace_id, span_id, and attributes when not present', () => {
      const result = mapConsoleArgs('log', ['msg']);
      expect(result.trace_id).toBeUndefined();
      expect(result.span_id).toBeUndefined();
      expect(result.attributes).toBeUndefined();
    });
  });
});
