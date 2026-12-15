import { BACKOFF_TYPES, JOB_PRIORITIES, type BackoffType, type JobPriority } from '@taskflow/shared';
import { Choice, Field } from '@/components/fields';
import { Input } from '@/components/ui/input';
import { BACKOFF_LABELS, PRIORITY_LABELS } from '@/lib/labels';
import { formatDuration } from '@/lib/time';
import type { Errors } from '@/lib/validation';

/** Retry and timeout settings as typed. The delay is entered in seconds. */
export interface RetryDraft {
  maxAttempts: string;
  backoffType: BackoffType;
  backoffDelaySeconds: string;
  timeoutSeconds: string;
}

interface RetryPolicy {
  maxAttempts: number;
  backoffType: BackoffType;
  backoffDelayMs: number;
  timeoutSeconds: number;
}

const toNumber = (text: string) => (text.trim() === '' ? Number.NaN : Number(text));

export const retryDraft = (policy: RetryPolicy): RetryDraft => ({
  maxAttempts: String(policy.maxAttempts),
  backoffType: policy.backoffType,
  backoffDelaySeconds: String(policy.backoffDelayMs / 1000),
  timeoutSeconds: String(policy.timeoutSeconds),
});

export const readRetry = (draft: RetryDraft): RetryPolicy => ({
  maxAttempts: toNumber(draft.maxAttempts),
  backoffType: draft.backoffType,
  backoffDelayMs: Math.round(toNumber(draft.backoffDelaySeconds) * 1000),
  timeoutSeconds: toNumber(draft.timeoutSeconds),
});

/** "3 attempts, waiting 2.0 s, then 4.0 s" */
export function describeRetry({ maxAttempts, backoffType, backoffDelayMs }: RetryPolicy): string {
  if (maxAttempts === 1) return '1 attempt, no retries';
  const waits = Array.from({ length: Math.min(maxAttempts - 1, 3) }, (_, i) =>
    formatDuration(backoffType === 'EXPONENTIAL' ? backoffDelayMs * 2 ** i : backoffDelayMs));
  const pattern = backoffType === 'FIXED' ? `${waits[0]} apart` : `waiting ${waits.join(', then ')}${maxAttempts > 4 ? ' and so on' : ''}`;
  return `${maxAttempts} attempts, ${pattern}`;
}

interface RetryFieldsProps {
  draft: RetryDraft;
  set: (changes: Partial<RetryDraft>) => void;
  errors: Errors;
  /** Prefix of the request's field names: "default" for the profile settings. */
  errorKey?: (field: keyof RetryPolicy) => string;
}

export function RetryFields({ draft, set, errors, errorKey = (field) => field }: RetryFieldsProps) {
  const policy = readRetry(draft);
  const valid = Number.isInteger(policy.maxAttempts) && policy.maxAttempts > 0 && policy.backoffDelayMs >= 0;
  // The delay is checked in milliseconds but typed in seconds.
  const delayError = errors[errorKey('backoffDelayMs')] && 'Must be between 0.1 and 3600 seconds';
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Attempts" error={errors[errorKey('maxAttempts')]} hint="The first run plus any retries, up to 10.">
          {(control) => <Input {...control} inputMode="numeric" value={draft.maxAttempts} onChange={(e) => set({ maxAttempts: e.target.value })} />}
        </Field>
        <Field label="Timeout (seconds)" error={errors[errorKey('timeoutSeconds')]} hint="Each attempt is stopped after this long.">
          {(control) => <Input {...control} inputMode="numeric" value={draft.timeoutSeconds} onChange={(e) => set({ timeoutSeconds: e.target.value })} />}
        </Field>
        <Field label="Delay between attempts" hint={draft.backoffType === 'FIXED' ? 'The same wait every time.' : 'The wait doubles every time.'}>
          {({ id }) => (
            <Choice id={id} value={draft.backoffType} onChange={(backoffType) => set({ backoffType })} options={BACKOFF_TYPES.map((type) => [type, BACKOFF_LABELS[type]] as const)} />
          )}
        </Field>
        <Field label="First delay (seconds)" error={delayError}>
          {(control) => <Input {...control} inputMode="decimal" value={draft.backoffDelaySeconds} onChange={(e) => set({ backoffDelaySeconds: e.target.value })} />}
        </Field>
      </div>
      {valid && <p className="text-xs text-muted-foreground">Result: {describeRetry(policy)}.</p>}
    </>
  );
}

const PRIORITY_HINT: Record<JobPriority, string> = {
  CRITICAL: 'Runs first, on worker slots kept for Critical and High jobs.',
  HIGH: 'Runs after Critical jobs, on the same slots.',
  NORMAL: 'Suits most jobs.',
  LOW: 'Runs only when no Normal jobs are waiting.',
};

export function PriorityField({ value, onChange }: { value: JobPriority; onChange: (value: JobPriority) => void }) {
  return (
    <Field label="Priority" hint={PRIORITY_HINT[value]}>
      {({ id }) => <Choice id={id} value={value} onChange={onChange} options={JOB_PRIORITIES.map((priority) => [priority, PRIORITY_LABELS[priority]] as const)} />}
    </Field>
  );
}
