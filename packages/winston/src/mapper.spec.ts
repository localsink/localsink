import { mapWinstonLog } from './mapper.ts';

function notNull<T>(val: T | null): T {
  if (val === null) throw new Error('mapWinstonLog unexpectedly returned null');
  return val;
}

describe('mapWinstonLog', () => {
  describe('level mapping', () => {
    it.each([
      ['error', 'error'],
      ['warn', 'warn'],
      ['info', 'info'],
      ['http', 'http'],
      ['verbose', 'verbose'],
      ['debug', 'debug'],
      ['silly', 'silly'],
    ])('passes level %s through unchanged', (level, expected) => {
      const result = notNull(mapWinstonLog({ level, message: '' }));
      expect(result.level).toBe(expected);
    });

    it('passes custom levels through unchanged', () => {
      const result = notNull(mapWinstonLog({ level: 'custom', message: '' }));
      expect(result.level).toBe('custom');
    });
  });

  describe('field mapping', () => {
    it('maps message to message', () => {
      const result = notNull(
        mapWinstonLog({ level: 'info', message: 'hello world' }),
      );
      expect(result.message).toBe('hello world');
    });

    it('maps obj.logger to logger', () => {
      const result = notNull(
        mapWinstonLog({ level: 'info', message: '', logger: 'app' }),
      );
      expect(result.logger).toBe('app');
    });
  });

  describe('timestamp mapping', () => {
    it('converts an ISO 8601 string timestamp to epoch ms', () => {
      const iso = '2024-01-01T00:00:00.000Z';
      const result = notNull(
        mapWinstonLog({ level: 'info', message: '', timestamp: iso }),
      );
      expect(result.timestamp).toBe(new Date(iso).getTime());
    });

    it('passes a numeric timestamp through unchanged', () => {
      const result = notNull(
        mapWinstonLog({ level: 'info', message: '', timestamp: 1700000000000 }),
      );
      expect(result.timestamp).toBe(1700000000000);
    });

    it('falls back to Date.now() when timestamp is an invalid date string', () => {
      const before = Date.now();
      const result = notNull(
        mapWinstonLog({ level: 'info', message: '', timestamp: 'not-a-date' }),
      );
      const after = Date.now();
      expect(result.timestamp).toBeGreaterThanOrEqual(before);
      expect(result.timestamp).toBeLessThanOrEqual(after);
    });

    it('defaults to the current time when timestamp is absent', () => {
      const before = Date.now();
      const result = notNull(mapWinstonLog({ level: 'info', message: '' }));
      const after = Date.now();
      expect(result.timestamp).toBeGreaterThanOrEqual(before);
      expect(result.timestamp).toBeLessThanOrEqual(after);
    });
  });

  describe('error mapping', () => {
    it('maps obj.err with message, stack, type to structured error', () => {
      const result = notNull(
        mapWinstonLog({
          level: 'error',
          message: 'boom',
          err: {
            message: 'oops',
            stack: 'Error: oops\n  at ...',
            type: 'TypeError',
          },
        }),
      );
      expect(result.error).toEqual({
        message: 'oops',
        stack: 'Error: oops\n  at ...',
        type: 'TypeError',
      });
    });

    it('sets error to null when obj.err and obj.error are absent', () => {
      const result = notNull(mapWinstonLog({ level: 'info', message: '' }));
      expect(result.error).toBeNull();
    });

    it('sets error to null when obj.err is an empty object', () => {
      const result = notNull(
        mapWinstonLog({ level: 'error', message: '', err: {} }),
      );
      expect(result.error).toBeNull();
    });

    it('preserves custom error properties such as code', () => {
      const result = notNull(
        mapWinstonLog({
          level: 'error',
          message: 'fs error',
          err: { message: 'not found', type: 'Error', code: 'ENOENT' },
        }),
      );
      expect(result.error).toEqual({
        message: 'not found',
        type: 'Error',
        code: 'ENOENT',
      });
    });
  });

  describe('trace context', () => {
    it('maps obj.traceId to trace_id', () => {
      const result = notNull(
        mapWinstonLog({ level: 'info', message: '', traceId: 'abc123' }),
      );
      expect(result.trace_id).toBe('abc123');
    });

    it('falls back to obj.trace_id for trace_id', () => {
      const result = notNull(
        mapWinstonLog({ level: 'info', message: '', trace_id: 'fallback' }),
      );
      expect(result.trace_id).toBe('fallback');
    });

    it('maps obj.spanId to span_id', () => {
      const result = notNull(
        mapWinstonLog({ level: 'info', message: '', spanId: 'span-xyz' }),
      );
      expect(result.span_id).toBe('span-xyz');
    });

    it('sets trace_id and span_id to null when neither is present', () => {
      const result = notNull(mapWinstonLog({ level: 'info', message: '' }));
      expect(result.trace_id).toBeNull();
      expect(result.span_id).toBeNull();
    });
  });

  describe('attributes', () => {
    it('excludes extracted fields level, message, timestamp from attributes', () => {
      const result = notNull(
        mapWinstonLog({
          level: 'info',
          message: 'hi',
          timestamp: 1700000000000,
        }),
      );
      expect(result.attributes).toBeNull();
    });

    it('includes arbitrary fields userId and requestId in attributes', () => {
      const result = notNull(
        mapWinstonLog({
          level: 'info',
          message: '',
          userId: 'u1',
          requestId: 'r1',
        }),
      );
      expect(result.attributes).toEqual({ userId: 'u1', requestId: 'r1' });
    });

    it('sets attributes to null when no extra fields are present', () => {
      const result = notNull(mapWinstonLog({ level: 'info', message: '' }));
      expect(result.attributes).toBeNull();
    });
  });

  describe('null safety', () => {
    it('sets all optional fields to null (not undefined) when absent', () => {
      const result = notNull(mapWinstonLog({ level: 'info', message: '' }));
      expect(result.trace_id).toBeNull();
      expect(result.span_id).toBeNull();
      expect(result.logger).toBeNull();
      expect(result.error).toBeNull();
      expect(result.attributes).toBeNull();

      expect(result.trace_id).not.toBeUndefined();
      expect(result.span_id).not.toBeUndefined();
      expect(result.logger).not.toBeUndefined();
      expect(result.error).not.toBeUndefined();
      expect(result.attributes).not.toBeUndefined();
    });
  });

  describe('schema validation', () => {
    it('returns null when level is missing', () => {
      expect(mapWinstonLog({ message: 'hello' })).toBeNull();
    });

    it('returns null when level is not a string', () => {
      expect(mapWinstonLog({ level: 30, message: 'hello' })).toBeNull();
    });
  });

  describe('unexpected types', () => {
    it.each([
      [undefined, ''],
      [42, '42'],
      [{ a: 1 }, '{"a":1}'],
    ])('converts a message of %j to text', (message, expected) => {
      expect(mapWinstonLog({ level: 'info', message })?.message).toBe(expected);
    });

    it('accepts a Date timestamp', () => {
      const timestamp = new Date(1700000000000);
      expect(mapWinstonLog({ level: 'info', timestamp })?.timestamp).toBe(
        1700000000000,
      );
    });

    it('turns a string error into its message', () => {
      expect(
        mapWinstonLog({ level: 'error', error: 'db down' })?.error,
      ).toEqual({ message: 'db down' });
    });

    it('converts numeric ids and accepts null fields', () => {
      expect(
        mapWinstonLog({ level: 'info', traceId: 1, spanId: null, err: null }),
      ).toMatchObject({ trace_id: '1', span_id: null, error: null });
    });

    it('converts a message that cannot be serialized', () => {
      const circular: Record<string, unknown> = {};
      circular['self'] = circular;
      expect(mapWinstonLog({ level: 'info', message: circular })?.message).toBe(
        '[object Object]',
      );
    });

    it('keeps a cause that belongs to no error as an attribute', () => {
      expect(
        mapWinstonLog({ level: 'info', message: 'stopped', cause: 'deploy' }),
      ).toMatchObject({ error: null, attributes: { cause: 'deploy' } });
    });

    it('starts with the message when an error with a cause has no stack', () => {
      const err = Object.assign(new Error('outer', { cause: 'root' }), {
        stack: undefined,
      });
      expect(mapWinstonLog({ level: 'error', err })?.error?.stack).toBe(
        'outer\ncaused by: root',
      );
    });

    it('stops at a circular cause', () => {
      const err = new Error('boom');
      err.cause = err;
      const stack = mapWinstonLog({ level: 'error', err })?.error?.stack;
      expect(stack?.split('caused by: ')).toHaveLength(2);
    });

    it.each([
      [{ code: 'E_DB' }, { type: 'TypeError', code: 'E_DB' }],
      // What body-parser 2.4 sets when it can't parse a JSON body
      [{ type: 'entity.parse.failed' }, { type: 'entity.parse.failed' }],
      [{ type: 7 }, { type: '7' }],
    ])('reads an Error with its own fields %j', (own, expected) => {
      const err = Object.assign(new TypeError('boom'), own);
      expect(mapWinstonLog({ level: 'error', err })?.error).toEqual({
        message: 'boom',
        stack: err.stack,
        ...expected,
      });
    });
  });
});
