import { z } from 'zod';

export const NestLogSchema = z.object({
  level: z.string(),
  message: z.unknown(),
  context: z.string().optional(),
  error: z
    .looseObject({
      message: z.string().optional(),
      stack: z.string().optional(),
      type: z.string().optional(),
    })
    .optional(),
  params: z.record(z.string(), z.unknown()).optional(),
});

export type NestLog = z.infer<typeof NestLogSchema>;
