import { isStorable } from '@taskflow/validation';
import type { z } from 'zod';
import { badRequest } from './errors.ts';

/** Parses untrusted input, or throws a 400 listing each invalid field. */
export function validate<T extends z.ZodType>(schema: T, input: unknown, pathPrefix: string[] = []): z.infer<T> {
  if (!isStorable(input)) throw badRequest('Text contains characters that cannot be stored');
  const result = schema.safeParse(input);
  if (!result.success) {
    throw badRequest(
      'Some fields are invalid',
      result.error.issues.map((issue) => ({ path: [...pathPrefix, ...issue.path].join('.'), message: issue.message })),
    );
  }
  return result.data;
}
