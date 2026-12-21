import { z } from 'zod';

// Only the level is required. The mapper converts the other fields, so that one
// unexpected type doesn't lose the whole log.
export const WinstonLogSchema = z.looseObject({
  level: z.string(),
});
