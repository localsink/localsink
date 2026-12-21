import { serializable } from './serializable.ts';

describe('serializable', () => {
  it('keeps every field that can be serialized', () => {
    const fields = { id: 1, nested: { ok: true }, none: null };
    expect(serializable(fields)).toEqual(fields);
  });

  it('leaves out only the fields that cannot be serialized', () => {
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    expect(serializable({ circular, big: 1n, id: 1 })).toEqual({ id: 1 });
  });

  it.each([null, undefined])('returns null for %s', (fields) => {
    expect(serializable(fields)).toBeNull();
  });
});
