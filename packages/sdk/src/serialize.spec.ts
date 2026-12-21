import { serializeLog } from './serialize.ts';
import type { LogInput } from './serialize.ts';

const serialize = (input: Partial<LogInput>) =>
  serializeLog({ timestamp: 0, level: 'info', message: 'hi', ...input });

describe('serializeLog', () => {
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
    expect(serializeLog(log)).toEqual(log);
  });

  it('reads an Error, including its own properties', () => {
    const error = Object.assign(new TypeError('boom'), { code: 'E_DB' });
    expect(serialize({ error }).error).toEqual({
      type: 'TypeError',
      message: 'boom',
      stack: error.stack,
      code: 'E_DB',
    });
  });

  it.each([
    // What body-parser 2.4 passes to Express for a JSON body it can't parse
    ['entity.parse.failed', 'entity.parse.failed'],
    // The server only accepts a string
    [7, 'SyntaxError'],
  ])("turns an error's own type of %j into %j", (type, expected) => {
    const error = Object.assign(new SyntaxError('Unexpected token'), { type });
    expect(serialize({ error }).error).toMatchObject({ type: expected });
  });

  it('leaves out only the fields that cannot be serialized', () => {
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    const fields = { circular, big: 1n, id: 1 };
    expect(serialize({ attributes: fields, error: fields })).toMatchObject({
      attributes: { id: 1 },
      error: { id: 1 },
    });
    expect(
      serialize({ error: Object.assign(new Error('boom'), fields) }).error,
    ).toMatchObject({ message: 'boom', id: 1 });
  });
});
