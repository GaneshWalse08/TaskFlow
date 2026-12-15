import { useState } from 'react';
import { Choice, Field, TimezoneInput } from '@/components/fields';
import { Input } from '@/components/ui/input';
import { useApi } from '@/hooks/use-api';
import { useSettled } from '@/hooks/use-settled';
import { ApiError, errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/time';

export const CRON_PRESETS = [
  ['* * * * *', 'Every minute'],
  ['*/5 * * * *', 'Every 5 minutes'],
  ['0 * * * *', 'Every hour'],
  ['0 9 * * *', 'Every day at 09:00'],
  ['0 9 * * MON', 'Every Monday at 09:00'],
] as const;

/** A plain description for the presets. Other expressions are shown as written. */
export const describeCron = (expression: string) => CRON_PRESETS.find(([preset]) => preset === expression)?.[1] ?? expression;

interface CronFieldsProps {
  cronExpression: string;
  timezone: string;
  onChange: (changes: { cronExpression?: string; timezone?: string }) => void;
  error?: string;
}

/** Chooses when a schedule runs, with the resulting times worked out by the server. */
export function CronFields({ cronExpression, timezone, onChange, error }: CronFieldsProps) {
  const isPreset = CRON_PRESETS.some(([preset]) => preset === cronExpression);
  const [custom, setCustom] = useState(!isPreset);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Repeat">
          {({ id }) => (
            <Choice
              id={id}
              value={custom ? 'custom' : cronExpression}
              onChange={(value) => {
                setCustom(value === 'custom');
                if (value !== 'custom') onChange({ cronExpression: value });
              }}
              options={[...CRON_PRESETS, ['custom', 'Custom (cron)']]}
            />
          )}
        </Field>
        <Field label="Timezone" hint="Run times follow this timezone, including daylight saving changes.">
          {(control) => <TimezoneInput {...control} value={timezone} onChange={(value) => onChange({ timezone: value })} />}
        </Field>
      </div>
      {custom && (
        <Field label="Cron expression" error={error} hint="Five fields: minute, hour, day of month, month, day of week. For example, 30 8 * * MON-FRI.">
          {(control) => <Input {...control} className="font-mono" value={cronExpression} onChange={(e) => onChange({ cronExpression: e.target.value })} />}
        </Field>
      )}
      <NextRuns cronExpression={cronExpression} timezone={timezone} />
    </>
  );
}

function NextRuns({ timezone, ...typed }: { cronExpression: string; timezone: string }) {
  const cronExpression = useSettled(typed.cronExpression);
  const { data, error, isPending } = useApi<{ nextRuns: string[] }>('/schedules/preview', { cronExpression, timezone }, { enabled: cronExpression.trim() !== '' });
  return (
    <div className="rounded-md border bg-background/50 px-4 py-3" aria-live="polite">
      <p className="text-xs text-muted-foreground">Next runs ({timezone})</p>
      {error ? (
        <p className="mt-1.5 text-danger-text">{(error instanceof ApiError && error.fields[0]?.message) || errorMessage(error)}</p>
      ) : isPending ? (
        <p className="mt-1.5 text-muted-foreground">–</p>
      ) : (
        <ol className="mt-1.5 space-y-0.5 tabular-nums">
          {data.data.nextRuns.map((at) => (
            <li key={at}>{formatDateTime(at, timezone)}</li>
          ))}
        </ol>
      )}
    </div>
  );
}
