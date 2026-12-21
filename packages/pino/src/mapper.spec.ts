import { mapPinoLog } from './mapper.ts';

function notNull<T>(val: T | null): T {
  if (val === null) throw new Error('mapPinoLog unexpectedly returned null');
  return val;
}

describe('mapPinoLog', () => {
  describe('level mapping', () => {
    it.each([
      [10, 'trace'],
      [20, 'debug'],
      [30, 'info'],
      [40, 'warn'],
      [50, 'error'],
      [60, 'fatal'],
    ])('maps level %i to %s', (num, text) => {
      const result = notNull(mapPinoLog({ level: num, time: 0, msg: '' }));
      expect(result.level).toBe(text);
    });

    it('maps unknown level to its string representation', () => {
      const result = notNull(mapPinoLog({ level: 35, time: 0, msg: '' }));
      expect(result.level).toBe('35');
    });
  });

  describe('field mapping', () => {
    it('maps obj.msg to message', () => {
      const result = notNull(
        mapPinoLog({ level: 30, time: 0, msg: 'hello world' }),
      );
      expect(result.message).toBe('hello world');
    });

    it('maps obj.time to timestamp unchanged', () => {
      const result = notNull(
        mapPinoLog({ level: 30, time: 1700000000000, msg: '' }),
      );
      expect(result.timestamp).toBe(1700000000000);
    });

    it('maps obj.logger to logger', () => {
      const result = notNull(
        mapPinoLog({ level: 30, time: 0, msg: '', logger: 'app' }),
      );
      expect(result.logger).toBe('app');
    });
  });

  describe('error mapping', () => {
    it('maps obj.err with message, stack, type to structured error', () => {
      const result = notNull(
        mapPinoLog({
          level: 50,
          time: 0,
          msg: 'boom',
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
      const result = notNull(mapPinoLog({ level: 30, time: 0, msg: '' }));
      expect(result.error).toBeNull();
    });

    it('sets error to null when obj.err is an empty object', () => {
      const result = notNull(
        mapPinoLog({ level: 50, time: 0, msg: '', err: {} }),
      );
      expect(result.error).toBeNull();
    });

    it('preserves custom error properties such as code', () => {
      const result = notNull(
        mapPinoLog({
          level: 50,
          time: 0,
          msg: 'fs error',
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
        mapPinoLog({ level: 30, time: 0, msg: '', traceId: 'abc123' }),
      );
      expect(result.trace_id).toBe('abc123');
    });

    it('falls back to obj.trace_id for trace_id', () => {
      const result = notNull(
        mapPinoLog({ level: 30, time: 0, msg: '', trace_id: 'fallback' }),
      );
      expect(result.trace_id).toBe('fallback');
    });

    it('maps obj.spanId to span_id', () => {
      const result = notNull(
        mapPinoLog({ level: 30, time: 0, msg: '', spanId: 'span-xyz' }),
      );
      expect(result.span_id).toBe('span-xyz');
    });

    it('sets trace_id and span_id to null when neither is present', () => {
      const result = notNull(mapPinoLog({ level: 30, time: 0, msg: '' }));
      expect(result.trace_id).toBeNull();
      expect(result.span_id).toBeNull();
    });
  });

  describe('attributes', () => {
    it('excludes pino internal fields pid, hostname, v from attributes', () => {
      const result = notNull(
        mapPinoLog({
          level: 30,
          time: 0,
          msg: '',
          pid: 1234,
          hostname: 'box',
          v: 1,
        }),
      );
      expect(result.attributes).toBeNull();
    });

    it('excludes extracted fields level, time, msg from attributes', () => {
      const result = notNull(mapPinoLog({ level: 30, time: 0, msg: 'hi' }));
      expect(result.attributes).toBeNull();
    });

    it('includes arbitrary fields userId and requestId in attributes', () => {
      const result = notNull(
        mapPinoLog({
          level: 30,
          time: 0,
          msg: '',
          userId: 'u1',
          requestId: 'r1',
        }),
      );
      expect(result.attributes).toEqual({ userId: 'u1', requestId: 'r1' });
    });

    it('sets attributes to null when no extra fields are present', () => {
      const result = notNull(mapPinoLog({ level: 30, time: 0, msg: '' }));
      expect(result.attributes).toBeNull();
    });
  });

  describe('null safety', () => {
    it('sets all optional fields to null (not undefined) when absent', () => {
      const result = notNull(mapPinoLog({ level: 30, time: 0, msg: '' }));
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
      expect(mapPinoLog({ time: 0, msg: 'hello' })).toBeNull();
    });

    it('defaults timestamp to Date.now() when time is absent', () => {
      const before = Date.now();
      const result = notNull(mapPinoLog({ level: 30, msg: 'hello' }));
      const after = Date.now();
      expect(result.timestamp).toBeGreaterThanOrEqual(before);
      expect(result.timestamp).toBeLessThanOrEqual(after);
    });

    it('defaults message to empty string when msg is absent', () => {
      const result = notNull(mapPinoLog({ level: 30, time: 0 }));
      expect(result.message).toBe('');
    });

    it('returns null when level is neither a number nor a string', () => {
      expect(mapPinoLog({ level: {}, time: 0, msg: 'hello' })).toBeNull();
    });
  });

  describe('unexpected types', () => {
    it('keeps a level that a formatter turned into a string', () => {
      expect(mapPinoLog({ level: 'info', msg: 'hi' })?.level).toBe('info');
    });

    it.each(['2024-01-01T00:00:00.000Z', '2024-01-01T00:00:00.000000000Z'])(
      'parses the ISO time %s',
      (time) => {
        expect(mapPinoLog({ level: 30, time })?.timestamp).toBe(
          Date.UTC(2024, 0, 1),
        );
      },
    );

    it.each([null, 'not-a-date', -1])(
      'uses the current time for %j',
      (time) => {
        const before = Date.now();
        expect(
          mapPinoLog({ level: 30, time })?.timestamp,
        ).toBeGreaterThanOrEqual(before);
      },
    );

    it.each([
      ['db down', 'db down'],
      [404, '404'],
      [['a', 'b'], '["a","b"]'],
    ])('turns an error of %j into its message', (error, message) => {
      expect(mapPinoLog({ level: 50, error })?.error).toEqual({ message });
    });

    it('converts error fields that must be strings', () => {
      const err = { message: { a: 1 }, type: 7, stack: null, code: 5 };
      expect(mapPinoLog({ level: 50, err })?.error).toEqual({
        message: '{"a":1}',
        type: '7',
        code: 5,
      });
    });

    it('converts numeric ids and accepts null fields', () => {
      expect(
        mapPinoLog({ level: 30, msg: 42, traceId: 1, spanId: null, err: null }),
      ).toMatchObject({
        message: '42',
        trace_id: '1',
        span_id: null,
        error: null,
      });
    });
  });
});
