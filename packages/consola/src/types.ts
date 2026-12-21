import { z } from 'zod';

import type { LogInput } from '@localsink/sdk';

// The SDK converts ids of any type, so z.custom names the expected type
// without enforcing it.
export const FieldsSchema = z.looseObject({
  traceId: z.custom<LogInput['trace_id']>().optional(),
  trace_id: z.custom<LogInput['trace_id']>().optional(),
  spanId: z.custom<LogInput['span_id']>().optional(),
  span_id: z.custom<LogInput['span_id']>().optional(),
});
