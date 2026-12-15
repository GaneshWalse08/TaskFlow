import { createJobSchema, JOB_TYPE_REGISTRY, registerSchema } from '@taskflow/validation';
import { expect, it } from 'vitest';
import { problemsIn } from './validation.ts';

it('explains problems in plain words, by field', () => {
  expect(problemsIn(registerSchema, { name: ' ', email: 'nope', password: 'short' })).toEqual({
    name: 'Required', email: 'Enter an email address', password: 'Use at least 10 characters',
  });
  expect(problemsIn(createJobSchema, { name: 'x'.repeat(121), type: 'DEMO_TASK', payload: {}, maxAttempts: 11, timeoutSeconds: 1.5 })).toEqual({
    name: 'Use at most 120 characters', maxAttempts: 'Must be at most 10', timeoutSeconds: 'Use a whole number',
  });
  expect(problemsIn(JOB_TYPE_REGISTRY.IMAGE_RESIZE.payloadSchema, { fileId: '', width: undefined }, 'payload')).toEqual({
    'payload.fileId': 'Choose a file', 'payload.width': 'Required',
  });
  expect(problemsIn(JOB_TYPE_REGISTRY.PDF_REPORT.payloadSchema, { title: 'ok', sections: [] }, 'payload')).toEqual({
    'payload.sections': 'Add at least 1',
  });
  expect(problemsIn(JOB_TYPE_REGISTRY.DEMO_TASK.payloadSchema, {})).toEqual({});
});
