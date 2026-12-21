import { z } from 'zod';

// Only the level is required. The mapper converts the other fields, so that one
// unexpected type doesn't lose the whole log.
export const PinoLogSchema = z.looseObject({
  level: z.union([z.number(), z.string()]),
});
