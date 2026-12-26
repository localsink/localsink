import { BinaryReader } from '@bufbuild/protobuf/wire';

// Decodes binary OTLP into the shape its JSON encoding has, so that everything
// after this handles one format. Field numbers and names come from
// https://github.com/open-telemetry/opentelemetry-proto. Fields that localsink
// doesn't use are left out, and skipped like unknown ones.

type Scalar =
  | 'string'
  | 'bool'
  | 'double'
  | 'int64'
  | 'fixed64'
  | 'enum'
  | 'hex'
  | 'base64';
type Field = [name: string, type: Scalar | Message, repeated?: 'repeated'];
export interface Message {
  [fieldNumber: number]: Field;
}

const anyValue: Message = {
  1: ['stringValue', 'string'],
  2: ['boolValue', 'bool'],
  3: ['intValue', 'int64'],
  4: ['doubleValue', 'double'],
  7: ['bytesValue', 'base64'],
};
const keyValue: Message = { 1: ['key', 'string'], 2: ['value', anyValue] };
// Added afterwards because values nest.
anyValue[5] = ['arrayValue', { 1: ['values', anyValue, 'repeated'] }];
anyValue[6] = ['kvlistValue', { 1: ['values', keyValue, 'repeated'] }];

const resource: Message = { 1: ['attributes', keyValue, 'repeated'] };
const scope: Message = { 1: ['name', 'string'] };

const span: Message = {
  1: ['traceId', 'hex'],
  2: ['spanId', 'hex'],
  4: ['parentSpanId', 'hex'],
  5: ['name', 'string'],
  6: ['kind', 'enum'],
  7: ['startTimeUnixNano', 'fixed64'],
  8: ['endTimeUnixNano', 'fixed64'],
  9: ['attributes', keyValue, 'repeated'],
  11: [
    'events',
    {
      1: ['timeUnixNano', 'fixed64'],
      2: ['name', 'string'],
      3: ['attributes', keyValue, 'repeated'],
    },
    'repeated',
  ],
  13: [
    'links',
    {
      1: ['traceId', 'hex'],
      2: ['spanId', 'hex'],
      4: ['attributes', keyValue, 'repeated'],
    },
    'repeated',
  ],
  15: ['status', { 2: ['message', 'string'], 3: ['code', 'enum'] }],
};

/** ExportTraceServiceRequest */
export const traceRequest: Message = {
  1: [
    'resourceSpans',
    {
      1: ['resource', resource],
      2: [
        'scopeSpans',
        { 1: ['scope', scope], 2: ['spans', span, 'repeated'] },
        'repeated',
      ],
    },
    'repeated',
  ],
};

function readScalar(reader: BinaryReader, type: Scalar): unknown {
  switch (type) {
    case 'string':
      return reader.string();
    case 'bool':
      return reader.bool();
    case 'double':
      return reader.double();
    case 'int64':
      return String(reader.int64());
    case 'fixed64':
      return String(reader.fixed64());
    case 'enum':
      return reader.int32();
    case 'hex':
      return Buffer.from(reader.bytes()).toString('hex');
    default:
      return Buffer.from(reader.bytes()).toString('base64');
  }
}

/** Throws if the bytes aren't valid protobuf. */
export function decode(
  bytes: Uint8Array,
  message: Message,
): Record<string, unknown> {
  const reader = new BinaryReader(bytes);
  const result: Record<string, unknown> = {};
  while (reader.pos < reader.len) {
    const [fieldNumber, wireType] = reader.tag();
    const field = message[fieldNumber];
    if (!field) {
      reader.skip(wireType, fieldNumber);
      continue;
    }
    const [name, type, repeated] = field;
    const value =
      typeof type === 'string'
        ? readScalar(reader, type)
        : decode(reader.bytes(), type);
    const items = result[name];
    if (!repeated) result[name] = value;
    else if (Array.isArray(items)) items.push(value);
    else result[name] = [value];
  }
  return result;
}
