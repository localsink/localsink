import { z } from 'zod';

import type { LogInput } from '@localsink/sdk';

// Only the level is checked. The SDK converts any other field that has an
// unexpected type, so z.custom names the expected type without enforcing it.
export const PinoLogSchema = z.looseObject({
  level: z.union([z.number(), z.string()]),
  time: z.custom<LogInput['timestamp']>().optional(),
  msg: z.custom<string>().optional(),
  traceId: z.custom<LogInput['trace_id']>().optional(),
  trace_id: z.custom<LogInput['trace_id']>().optional(),
  spanId: z.custom<LogInput['span_id']>().optional(),
  span_id: z.custom<LogInput['span_id']>().optional(),
  logger: z.custom<LogInput['logger']>().optional(),
});
