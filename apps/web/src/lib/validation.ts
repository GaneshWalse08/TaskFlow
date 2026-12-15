import type { z } from 'zod';
import type { FieldProblem } from './api';

/** The first problem for each field, by its path in the request, such as "payload.to". */
export type Errors = Record<string, string>;

type Issue = z.core.$ZodIssue;

/** Zod's built-in messages are written for developers, so the common ones are replaced. */
function friendly(issue: Issue): string {
  const builtIn = /^(Invalid|Too (small|big)|Unrecognized)/.test(issue.message);
  if (!builtIn) return issue.message;
  if (issue.code === 'invalid_type') {
    if (issue.message.endsWith('undefined')) return 'Required';
    if (issue.expected === 'int') return 'Use a whole number';
    return issue.expected === 'number' ? 'Enter a number' : `Must be ${issue.expected === 'array' ? 'a list' : `a ${issue.expected}`}`;
  }
  if (issue.code === 'too_small') {
    if (issue.origin === 'string') return issue.minimum === 1 ? 'Required' : `Use at least ${issue.minimum} characters`;
    if (issue.origin === 'array') return `Add at least ${issue.minimum}`;
    return `Must be at least ${issue.minimum}`;
  }
  if (issue.code === 'too_big') {
    if (issue.origin === 'string') return `Use at most ${issue.maximum} characters`;
    if (issue.origin === 'array') return `Use at most ${issue.maximum}`;
    return `Must be at most ${issue.maximum}`;
  }
  if (issue.code === 'invalid_format' && issue.format === 'email') return 'Enter an email address';
  if (issue.code === 'invalid_format' && issue.format === 'uuid') return 'Choose a file';
  return 'Not valid';
}

export function problemsIn(schema: z.ZodType, value: unknown, prefix = ''): Errors {
  const result = schema.safeParse(value);
  const errors: Errors = {};
  for (const issue of result.error?.issues ?? []) {
    const path = [...(prefix ? [prefix] : []), ...issue.path].join('.');
    errors[path] ??= friendly(issue);
  }
  return errors;
}

export const problemsFrom = (fields: readonly FieldProblem[]): Errors =>
  Object.fromEntries([...fields].reverse().map(({ path, message }) => [path, message]));
