import { mapNestLog } from './mapper.ts';

describe('mapNestLog', () => {
  it('maps context to logger and params to attributes', () => {
    expect(
      mapNestLog({
        level: 'verbose',
        message: 'created cat',
        context: 'CatsService',
        params: { catId: 7 },
      }),
    ).toEqual({
      timestamp: expect.any(Number),
      level: 'verbose',
      message: 'created cat',
      trace_id: null,
      span_id: null,
      logger: 'CatsService',
      error: null,
      attributes: { catId: 7 },
    });
  });

  it('uses null when there is no context or params', () => {
    expect(mapNestLog({ level: 'log', message: 'hi' })).toMatchObject({
      logger: null,
      attributes: null,
    });
  });

  it.each([
    ['camelCase', { traceId: 't1', spanId: 's1' }],
    ['snake_case', { trace_id: 't1', span_id: 's1' }],
  ])('lifts %s trace and span ids out of params', (_, params) => {
    expect(mapNestLog({ level: 'log', message: 'hi', params })).toMatchObject({
      trace_id: 't1',
      span_id: 's1',
      attributes: null,
    });
  });

  it('converts numeric trace and span ids to strings', () => {
    const params = { traceId: 1, spanId: 2 };
    expect(mapNestLog({ level: 'log', message: 'hi', params })).toMatchObject({
      trace_id: '1',
      span_id: '2',
    });
  });

  it('turns the fields of an object message into attributes', () => {
    expect(
      mapNestLog({ level: 'log', message: { message: 'hi', userId: 1 } }),
    ).toMatchObject({ message: 'hi', attributes: { userId: 1 } });
    expect(mapNestLog({ level: 'log', message: { userId: 1 } })).toMatchObject({
      message: '{"userId":1}',
      attributes: { userId: 1 },
    });
  });

  it.each([
    [[1, 2], '[1,2]'],
    [42, '42'],
    [null, 'null'],
    [undefined, 'undefined'],
  ])('stringifies a message of %j', (message, expected) => {
    expect(mapNestLog({ level: 'log', message })).toMatchObject({
      message: expected,
      attributes: null,
    });
  });
});
