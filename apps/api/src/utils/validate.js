import { isStorable } from '@taskflow/validation';
import { badRequest } from './errors.js';

/** Parses untrusted input, or throws a 400 listing each invalid field. */
export function validate(schema, input, pathPrefix = []) {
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
