import type { JobPriority } from '@taskflow/shared';
import { updateScheduleSchema } from '@taskflow/validation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { Field } from '@/components/fields';
import { PageHeader, Panel } from '@/components/panel';
import { Loaded } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { PriorityField, readRetry, RetryFields, retryDraft } from '@/features/jobs/options-fields';
import { draftFromPayload, PayloadFields, readPayload, type Draft } from '@/features/jobs/payload-forms';
import { CronFields } from '@/features/jobs/timing-fields';
import { useApi } from '@/hooks/use-api';
import { ApiError, errorMessage, request } from '@/lib/api';
import { jobTypeLabel } from '@/lib/labels';
import type { ScheduleDetails } from '@/lib/types';
import { problemsFrom, problemsIn, type Errors } from '@/lib/validation';

export function EditSchedulePage() {
  const { id } = useParams() as { id: string };
  const schedule = useApi<ScheduleDetails>(`/schedules/${id}`);
  // The form starts from the first answer, and later refreshes do not overwrite typing.
  return <Loaded query={schedule}>{({ data }) => <EditForm key={id} schedule={data} />}</Loaded>;
}

function EditForm({ schedule }: { schedule: ScheduleDetails }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const path = `/schedules/${schedule.id}`;
  const [name, setName] = useState(schedule.name);
  const [description, setDescription] = useState(schedule.description ?? '');
  const [timing, setTiming] = useState({ cronExpression: schedule.cronExpression, timezone: schedule.timezone });
  const [priority, setPriority] = useState<JobPriority>(schedule.priority);
  const [retry, setRetry] = useState(() => retryDraft(schedule));
  const [draft, setDraft] = useState<Draft>(() => draftFromPayload(schedule.type, schedule.payload));
  const [errors, setErrors] = useState<Errors>({});

  const save = useMutation({
    mutationFn: (body: object) => request(path, { method: 'PATCH', body }),
    onSuccess: async () => {
      toast.success('Schedule saved');
      await client.invalidateQueries({ queryKey: ['schedules'] });
      await navigate(path);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.fields.length > 0) setErrors(problemsFrom(err.fields));
      else toast.error(errorMessage(err));
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const { payload, errors: payloadErrors } = readPayload(schedule.type, draft);
    const body = { name, description: description.trim() || null, ...timing, priority, ...readRetry(retry), payload };
    const problems = { ...problemsIn(updateScheduleSchema, body), ...payloadErrors };
    setErrors(problems);
    if (Object.keys(problems).length === 0) save.mutate(body);
  }

  return (
    <form onSubmit={onSubmit} noValidate className="mx-auto max-w-3xl space-y-5">
      <PageHeader title="Edit schedule" description="Changes apply to future runs. Jobs already created stay as they are." />
      <Panel title="Details">
        <div className="space-y-5">
          <Field label="Name" error={errors.name}>
            {(control) => <Input {...control} value={name} onChange={(e) => setName(e.target.value)} />}
          </Field>
          <Field label="Description (optional)" error={errors.description}>
            {(control) => <Textarea {...control} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />}
          </Field>
        </div>
      </Panel>
      <Panel title="When it runs">
        <div className="space-y-5">
          <CronFields {...timing} onChange={(changes) => setTiming((current) => ({ ...current, ...changes }))} error={errors.cronExpression} />
        </div>
      </Panel>
      <Panel title={jobTypeLabel(schedule.type)} description="The type of a schedule cannot be changed.">
        <div className="space-y-5">
          <PayloadFields type={schedule.type} draft={draft} set={(changes) => setDraft((current) => ({ ...current, ...changes }))} errors={errors} />
        </div>
      </Panel>
      <Panel title="Priority and retries">
        <div className="space-y-5">
          <PriorityField value={priority} onChange={setPriority} />
          <RetryFields draft={retry} set={(changes) => setRetry((current) => ({ ...current, ...changes }))} errors={errors} />
        </div>
      </Panel>
      <div className="flex items-center justify-end gap-3">
        {Object.keys(errors).length > 0 && (
          <span role="alert" className="text-xs text-danger-text">
            Fix the marked fields to save
          </span>
        )}
        <Button asChild variant="outline">
          <Link to={path}>Back without saving</Link>
        </Button>
        <Button type="submit" disabled={save.isPending}>
          Save changes
        </Button>
      </div>
    </form>
  );
}
