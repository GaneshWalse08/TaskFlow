import { JOB_TYPES } from '@taskflow/shared';
import { z } from 'zod';
import { timezoneSchema } from './common.ts';
import { payloadEnvelope, templateFields } from './jobs.ts';

/** Only the shape is checked here. The API also parses the expression. */
const cronExpressionSchema = z.string().trim().min(1, 'Enter a cron expression').max(100);

export const createScheduleSchema = z.strictObject({
  name: templateFields.name,
  type: z.enum(JOB_TYPES),
  payload: payloadEnvelope,
  cronExpression: cronExpressionSchema,
  // When omitted, the user's saved timezone and defaults apply.
  timezone: timezoneSchema.optional(),
  description: templateFields.description.default(null),
  priority: templateFields.priority.default('NORMAL'),
  maxAttempts: templateFields.maxAttempts.optional(),
  backoffType: templateFields.backoffType.optional(),
  backoffDelayMs: templateFields.backoffDelayMs.optional(),
  timeoutSeconds: templateFields.timeoutSeconds.optional(),
});

export const updateScheduleSchema = z
  .strictObject({ ...templateFields, payload: payloadEnvelope, cronExpression: cronExpressionSchema, timezone: timezoneSchema })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update');

export const previewScheduleSchema = z.strictObject({ cronExpression: cronExpressionSchema, timezone: timezoneSchema });

export type CreateScheduleInput = z.infer<typeof createScheduleSchema>;
export type UpdateScheduleInput = z.infer<typeof updateScheduleSchema>;
