import type { IngestPayload } from '@localsink/contract';

type LogFields = Omit<IngestPayload, 'service_name'>;

export interface LogInput extends Omit<LogFields, 'error'> {
  error?: LogFields['error'] | Error;
}

/** Makes `error` and `attributes`, which can hold any value, safe to send as JSON. */
export function serializeLog(input: LogInput): LogFields {
  const { error, attributes, ...fields } = input;
  return {
    ...fields,
    error: error instanceof Error ? errorFields(error) : serializable(error),
    attributes: serializable(attributes),
  };
}

function errorFields(error: Error): LogFields['error'] {
  const fields = serializable(error);
  return {
    ...fields,
    // An error's own type wins, such as body-parser's 'entity.parse.failed'
    type:
      typeof fields?.['type'] === 'string'
        ? fields['type']
        : error.constructor.name,
    // Not enumerable on an Error
    message: error.message,
    stack: error.stack,
  };
}

// One circular or BigInt field would otherwise stop the whole log from sending.
function serializable(
  fields: object | null | undefined,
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
