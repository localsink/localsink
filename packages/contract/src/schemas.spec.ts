import { licenseKeyInputSchema } from './schemas.ts';
import { normalizeLicenseKey } from './wire.ts';

describe('licenseKeyInputSchema', () => {
  const key = '0f8fad5b-d9cb-469f-a165-70867728950e';

  it('accepts a key as minted', () => {
    expect(normalizeLicenseKey(key)).toBe(key);
    expect(licenseKeyInputSchema.parse({ key })).toEqual({ key });
  });

  it('normalizes whitespace and case before the shape check', () => {
    expect(normalizeLicenseKey(`  ${key.toUpperCase()}\n`)).toBe(key);
    expect(
      licenseKeyInputSchema.parse({ key: `  ${key.toUpperCase()}\n` }),
    ).toEqual({ key });
  });

  it.each(['', 'not-a-key', `${key}0`, key.replaceAll('-', '')])(
    'rejects %j',
    (input) => {
      expect(normalizeLicenseKey(input)).toBeNull();
      expect(licenseKeyInputSchema.safeParse({ key: input }).success).toBe(
        false,
      );
    },
  );
});
