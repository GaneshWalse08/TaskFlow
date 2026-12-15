import { BACKOFF_TYPES, JOB_PRIORITIES, JOB_STATUSES, JOB_TYPES } from '@taskflow/shared';
import { z } from 'zod';
import { backoffDelayMsSchema, maxAttemptsSchema, timeoutSecondsSchema } from './common.ts';

const MAX_SCHEDULE_AHEAD_MS = 366 * 24 * 60 * 60 * 1000;

const scheduledAtSchema = z.iso
  .datetime({ offset: true, error: 'Use an ISO 8601 date-time with a timezone, e.g. 2027-01-31T09:00:00Z' })
  .transform((value) => new Date(value))
  .refine((date) => date.getTime() > Date.now(), 'Must be in the future')
  .refine((date) => date.getTime() < Date.now() + MAX_SCHEDULE_AHEAD_MS, 'Must be within one year');

/** Everything about a job except its type, its payload and when it runs. */
export const templateFields = {
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).nullable(),
  priority: z.enum(JOB_PRIORITIES),
  maxAttempts: maxAttemptsSchema,
  backoffType: z.enum(BACKOFF_TYPES),
  backoffDelayMs: backoffDelayMsSchema,
  timeoutSeconds: timeoutSecondsSchema,
};

const jobFields = {
  ...templateFields,
  /** Null means "run as soon as a worker is free". */
  scheduledAt: scheduledAtSchema.nullable(),
};

/** Payload stays unknown here; it is checked against the registry for its type. */
export const payloadEnvelope = z.record(z.string(), z.unknown());

export const createJobSchema = z.strictObject({
  name: jobFields.name,
  type: z.enum(JOB_TYPES),
  payload: payloadEnvelope,
  description: jobFields.description.default(null),
  priority: jobFields.priority.default('NORMAL'),
  scheduledAt: jobFields.scheduledAt.default(null),
  // When omitted, the user's saved defaults apply.
  maxAttempts: jobFields.maxAttempts.optional(),
  backoffType: jobFields.backoffType.optional(),
  backoffDelayMs: jobFields.backoffDelayMs.optional(),
  timeoutSeconds: jobFields.timeoutSeconds.optional(),
  idempotencyKey: z.string().regex(/^[\w.:-]{1,128}$/, 'Use 1-128 letters, digits or . _ : -').optional(),
});

export const updateJobSchema = z
  .strictObject({ ...jobFields, payload: payloadEnvelope })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update');

const dateFilter = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

export const listJobsSchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  /** One status, or several separated by commas. */
  status: z
    .string()
    .transform((value) => value.split(','))
    .pipe(z.array(z.enum(JOB_STATUSES)))
    .optional(),
  type: z.enum(JOB_TYPES).optional(),
  priority: z.enum(JOB_PRIORITIES).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  createdFrom: dateFilter.optional(),
  createdTo: dateFilter.optional(),
  scheduleId: z.uuid().optional(),
  archived: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
});

export type CreateJobInput = z.infer<typeof createJobSchema>;
export type UpdateJobInput = z.infer<typeof updateJobSchema>;
export type ListJobsQuery = z.infer<typeof listJobsSchema>;
