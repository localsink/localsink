/**
 * Leaves out fields that JSON can't represent, because one circular or BigInt
 * value would otherwise stop the whole log from sending.
 */
export function serializable(
  fields: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!fields) return null;
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => {
      try {
        return JSON.stringify(value) !== undefined;
      } catch {
        return false;
      }
    }),
  );
}
