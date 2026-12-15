/** Zod's built-in messages are written for developers, so the common ones are replaced. */
function friendly(issue) {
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

export function problemsIn(schema, value, prefix = '') {
  const result = schema.safeParse(value);
  const errors = {};
  for (const issue of result.error?.issues ?? []) {
    const path = [...(prefix ? [prefix] : []), ...issue.path].join('.');
    errors[path] ??= friendly(issue);
  }
  return errors;
}

export const problemsFrom = (fields) =>
  Object.fromEntries([...fields].reverse().map(({ path, message }) => [path, message]));
