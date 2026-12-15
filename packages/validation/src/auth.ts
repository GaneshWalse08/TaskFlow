import { BACKOFF_TYPES } from '@taskflow/shared';
import { z } from 'zod';
import { backoffDelayMsSchema, maxAttemptsSchema, timeoutSecondsSchema, timezoneSchema } from './common.ts';

const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

const newPasswordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  // bcrypt silently ignores everything after byte 72, so longer input is refused.
  .refine((value) => new TextEncoder().encode(value).length <= 72, 'Use at most 72 bytes');

const nameSchema = z.string().trim().min(1).max(100);

export const registerSchema = z.strictObject({
  name: nameSchema,
  email: emailSchema,
  password: newPasswordSchema,
});

export const loginSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1).max(1000),
});

export const changePasswordSchema = z.strictObject({
  currentPassword: z.string().min(1).max(1000),
  newPassword: newPasswordSchema,
});

export const updateProfileSchema = z
  .strictObject({
    name: nameSchema,
    timezone: timezoneSchema,
    defaultMaxAttempts: maxAttemptsSchema,
    defaultBackoffType: z.enum(BACKOFF_TYPES),
    defaultBackoffDelayMs: backoffDelayMsSchema,
    defaultTimeoutSeconds: timeoutSecondsSchema,
    notifyOnFailure: z.boolean(),
    notifyOnSuccess: z.boolean(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update');

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
