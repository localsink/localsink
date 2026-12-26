import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';

import { BinaryWriter, WireType } from '@bufbuild/protobuf/wire';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';

import { decode } from './protobuf.ts';
import type { Message } from './protobuf.ts';

// The OTLP/HTTP rules that every signal shares:
// https://opentelemetry.io/docs/specs/otlp/#otlphttp

const JSON_TYPE = 'application/json';
const PROTOBUF_TYPE = 'application/x-protobuf';

/** What the spec recommends, applied before and after decompression. */
const MAX_BYTES = 64 * 1024 * 1024;

const gunzipAsync = promisify(gunzip);

function mediaType(c: Context): string | undefined {
  return c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase();
}

/** An error in the encoding the client sent. The body is a google.rpc.Status. */
export function otlpError(
  c: Context,
  status: 400 | 413 | 415,
  message: string,
): Response {
  if (mediaType(c) !== PROTOBUF_TYPE) return c.json({ message }, status);
  const body = new BinaryWriter()
    .tag(2, WireType.LengthDelimited)
    .string(message)
    .finish();
  return c.body(body, status, { 'Content-Type': PROTOBUF_TYPE });
}

/** Clients report rejected records, but don't send them again. */
export function otlpSuccess(c: Context, rejected: number): Response {
  const errorMessage = 'Some records had an invalid ID or time.';
  if (mediaType(c) === JSON_TYPE) {
    return c.json(
      rejected > 0
        ? {
            partialSuccess: { rejectedSpans: String(rejected), errorMessage },
          }
        : {},
    );
  }
  const writer = new BinaryWriter();
  if (rejected > 0) {
    writer
      .tag(1, WireType.LengthDelimited)
      .fork()
      .tag(1, WireType.Varint)
      .int64(rejected)
      .tag(2, WireType.LengthDelimited)
      .string(errorMessage)
      .join();
  }
  return c.body(writer.finish(), 200, { 'Content-Type': PROTOBUF_TYPE });
}

export const otlpBodyLimit = bodyLimit({
  maxSize: MAX_BYTES,
  onError: (c) => otlpError(c, 413, 'Request body is too large.'),
});

/** Reads a protobuf or JSON body, gzipped or not, into its JSON shape. */
export async function readOtlp(c: Context, message: Message): Promise<unknown> {
  const fail = (status: 400 | 413 | 415, text: string) =>
    new HTTPException(status, { res: otlpError(c, status, text) });

  const type = mediaType(c);
  if (type !== JSON_TYPE && type !== PROTOBUF_TYPE) {
    throw fail(415, `Content-Type must be ${PROTOBUF_TYPE} or ${JSON_TYPE}.`);
  }
  const encoding = c.req.header('content-encoding')?.toLowerCase();
  if (encoding && encoding !== 'gzip' && encoding !== 'identity') {
    throw fail(415, 'Content-Encoding must be gzip, if set.');
  }

  let body: Uint8Array = new Uint8Array(await c.req.arrayBuffer());
  if (encoding === 'gzip') {
    try {
      body = await gunzipAsync(body, { maxOutputLength: MAX_BYTES });
    } catch (error) {
      throw error instanceof RangeError
        ? fail(413, 'Request body is too large.')
        : fail(400, 'Request body is not valid gzip.');
    }
  }

  try {
    return type === JSON_TYPE
      ? JSON.parse(new TextDecoder().decode(body))
      : decode(body, message);
  } catch {
    throw fail(400, `Request body is not valid ${type}.`);
  }
}
