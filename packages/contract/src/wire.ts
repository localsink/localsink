// Keyset cursor codec. The encoding is a wire-format detail owned by the
// contract: everything that mints or parses a cursor (server pagination, the
// web tail's window slide, the MSW pseudo-backend) goes through these two
// functions instead of assuming "<timestamp>:<id>".
export function encodeCursor(row: { timestamp: number; id: number }): string {
  return `${String(row.timestamp)}:${String(row.id)}`;
}

// Keep the opaque cursor shape even when the query ignores timestamps.
export function encodeIdCursor(id: number): string {
  return encodeCursor({ timestamp: 0, id });
}

export function decodeCursor(cursor: string): {
  timestamp: number;
  id: number;
} {
  const [tsStr = '', idStr = ''] = cursor.split(':');
  return { timestamp: Number(tsStr), id: Number(idStr) };
}

// The shape of a license key: the lowercase UUID the licensing service mints.
// Structural only — whether the key exists is the licensing service's call.
export const LICENSE_KEY_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function normalizeLicenseKey(raw: string): string | null {
  const key = raw.trim().toLowerCase();
  return LICENSE_KEY_REGEX.test(key) ? key : null;
}
