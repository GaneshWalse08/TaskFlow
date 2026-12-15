import { JOB_TYPES, type JobPriority, type JobType } from '@taskflow/shared';
import { createJobSchema, createScheduleSchema, JOB_TYPE_REGISTRY } from '@taskflow/validation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { cn } from 'cn';
import { ArrowLeft, ArrowRight, CalendarClock, Check, Clock, Code, FileSpreadsheet, FileText, FlaskConical, Globe, Image, Mail, Play, type LucideIcon } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { Field } from '@/components/fields';
import { Facts, Json, PageHeader, Panel } from '@/components/panel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { describeRetry, PriorityField, readRetry, RetryFields, retryDraft, type RetryDraft } from '@/features/jobs/options-fields';
import { initialDraft, PayloadFields, readPayload, type Draft } from '@/features/jobs/payload-forms';
import { CRON_PRESETS, CronFields, describeCron } from '@/features/jobs/timing-fields';
import { useUser } from '@/hooks/use-session';
import { ApiError, errorMessage, request } from '@/lib/api';
import { jobTypeLabel, PRIORITY_LABELS } from '@/lib/labels';
import { dateToLocalInput, formatDateTime, formatDuration, localInputToDate } from '@/lib/time';
import { problemsFrom, problemsIn, type Errors } from '@/lib/validation';

const TYPE_ICONS: Record<JobType, LucideIcon> = {
  EMAIL_SIMULATION: Mail,
  PDF_REPORT: FileText,
  IMAGE_RESIZE: Image,
  CSV_PROCESSING: FileSpreadsheet,
  DATA_TRANSFORM: Code,
  HTTP_REQUEST: Globe,
  DEMO_TASK: FlaskConical,
};

const MODES = [
  { mode: 'now', label: 'Now', detail: 'Runs as soon as a worker is free.', icon: Play },
  { mode: 'later', label: 'Later', detail: 'Runs once, at a time you choose.', icon: Clock },
  { mode: 'recurring', label: 'Repeatedly', detail: 'Runs on a schedule until you pause it.', icon: CalendarClock },
] as const;
type Mode = (typeof MODES)[number]['mode'];

const STEPS = ['Type', 'Details', 'When', 'Options', 'Review'];

interface JobDraft {
  type: JobType | null;
  name: string;
  description: string;
  /** Kept per type, so trying another type does not lose what was typed. */
  payloads: Partial<Record<JobType, Draft>>;
  mode: Mode;
  runAt: string;
  cronExpression: string;
  timezone: string;
  priority: JobPriority;
  retry: RetryDraft;
}

/** The step that contains each request field, so problems found by the server lead there. */
function stepOf(path: string): number {
  if (path === 'type') return 0;
  if (path === 'name' || path === 'description' || path.startsWith('payload')) return 1;
  return ['scheduledAt', 'cronExpression', 'timezone'].includes(path) ? 2 : 3;
}

function buildRequest(draft: JobDraft, userTimezone: string) {
  const { type, mode } = draft;
  if (!type) return { body: null, errors: { type: 'Choose a job type' } as Errors };
  const { payload, errors } = readPayload(type, draft.payloads[type] ?? initialDraft(type));
  const body = {
    type,
    name: draft.name,
    description: draft.description.trim() || null,
    payload,
    priority: draft.priority,
    ...readRetry(draft.retry),
  };
  if (mode === 'recurring') {
    const schedule = { ...body, cronExpression: draft.cronExpression, timezone: draft.timezone };
    return { body: schedule, errors: { ...problemsIn(createScheduleSchema, schedule), ...errors } };
  }
  const scheduledAt = mode === 'later' ? localInputToDate(draft.runAt, userTimezone)?.toISOString() : null;
  const job = { ...body, scheduledAt };
  const missingTime: Errors = scheduledAt === undefined ? { scheduledAt: 'Choose a date and time' } : {};
  return { body: job, errors: { ...problemsIn(createJobSchema, job), ...errors, ...missingTime } };
}

const isMode = (value: string | null): value is Mode => MODES.some(({ mode }) => mode === value);
const isType = (value: string | null): value is JobType => JOB_TYPES.includes(value as JobType);

export function CreateJobPage() {
  const user = useUser();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [params] = useSearchParams();
  const [draft, setDraft] = useState<JobDraft>(() => {
    const [type, mode] = [params.get('type'), params.get('mode')];
    return {
      type: isType(type) ? type : null,
      name: '',
      description: '',
      payloads: {},
      mode: isMode(mode) ? mode : 'now',
      runAt: dateToLocalInput(new Date(Date.now() + 3_600_000), user.timezone),
      cronExpression: CRON_PRESETS[1][0],
      timezone: user.timezone,
      priority: 'NORMAL',
      retry: retryDraft({
        maxAttempts: user.defaultMaxAttempts,
        backoffType: user.defaultBackoffType,
        backoffDelayMs: user.defaultBackoffDelayMs,
        timeoutSeconds: user.defaultTimeoutSeconds,
      }),
    };
  });
  const [step, setStep] = useState(draft.type ? 1 : 0);
  const [showErrors, setShowErrors] = useState(false);
  const [serverErrors, setServerErrors] = useState<Errors>({});
  // Sending the same key again returns the job already created, so a lost reply cannot cause a duplicate.
  const idempotencyKey = useRef<string | null>(null);

  const { body, errors: found } = buildRequest(draft, user.timezone);
  const errors = { ...found, ...serverErrors };
  const stepErrors = Object.keys(errors).filter((path) => stepOf(path) === step);
  const visible = showErrors ? errors : {};

  const set = (changes: Partial<JobDraft>) => {
    setDraft((current) => ({ ...current, ...changes }));
    setServerErrors({});
    idempotencyKey.current = null;
  };
  const goTo = (next: number) => {
    setStep(next);
    setShowErrors(false);
    window.scrollTo({ top: 0 });
  };
  const fail = (err: unknown) => {
    const problems = err instanceof ApiError ? problemsFrom(err.fields) : {};
    const [first] = Object.keys(problems);
    if (!first) return toast.error(errorMessage(err));
    setServerErrors(problems);
    setStep(Math.min(...Object.keys(problems).map(stepOf)));
    setShowErrors(true);
  };

  const submit = useMutation({
    mutationFn: async () => {
      if (draft.mode === 'recurring') {
        const { data } = await request<{ id: string }>('/schedules', { method: 'POST', body });
        return `/schedules/${data.id}`;
      }
      idempotencyKey.current ??= crypto.randomUUID();
      const { data } = await request<{ id: string }>('/jobs', { method: 'POST', body: { ...body, idempotencyKey: idempotencyKey.current } });
      return `/jobs/${data.id}`;
    },
    onSuccess: (path) => {
      toast.success(draft.mode === 'recurring' ? 'Schedule created' : 'Job created');
      for (const group of ['jobs', 'schedules', 'queues', 'analytics']) void client.invalidateQueries({ queryKey: [group] });
      void navigate(path);
    },
    onError: fail,
  });
  const checkTiming = useMutation({
    mutationFn: () => request('/schedules/preview', { query: { cronExpression: draft.cronExpression, timezone: draft.timezone } }),
    onSuccess: () => goTo(3),
    onError: fail,
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (stepErrors.length > 0) return setShowErrors(true);
    if (step === STEPS.length - 1) return submit.mutate();
    // Only the server can judge a cron expression.
    if (step === 2 && draft.mode === 'recurring') return checkTiming.mutate();
    goTo(step + 1);
  }

  const { type } = draft;
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Create job" />
      <ol className="mb-6 flex gap-1.5" aria-label="Steps">
        {STEPS.map((label, i) => (
          <li key={label} className="flex-1" aria-current={i === step ? 'step' : undefined}>
            <button
              type="button"
              disabled={i >= step}
              onClick={() => goTo(i)}
              className={cn('w-full border-t-2 pt-2 text-left text-xs', i <= step ? 'border-primary' : 'border-border text-muted-foreground', i === step && 'font-semibold')}
            >
              <span className="hidden sm:inline">{i + 1}. </span>
              {label}
            </button>
          </li>
        ))}
      </ol>

      <form onSubmit={onSubmit} noValidate>
        {step === 0 && (
          <Panel title="What should it do?">
            <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Job type">
              {JOB_TYPES.map((option) => {
                const Icon = TYPE_ICONS[option];
                return (
                  <Card key={option} selected={type === option} icon={Icon} title={jobTypeLabel(option)} detail={JOB_TYPE_REGISTRY[option].description} onSelect={() => set({ type: option })} />
                );
              })}
            </div>
            {visible.type && <p className="mt-3 text-xs text-danger-text">{visible.type}</p>}
          </Panel>
        )}

        {step === 1 && type && (
          <Panel title={jobTypeLabel(type)} description={JOB_TYPE_REGISTRY[type].description}>
            <div className="space-y-5">
              <Field label="Job name" error={visible.name}>
                {(control) => <Input {...control} autoFocus value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="Weekly sales report" />}
              </Field>
              <Field label="Description (optional)" error={visible.description}>
                {(control) => <Textarea {...control} rows={2} value={draft.description} onChange={(e) => set({ description: e.target.value })} />}
              </Field>
              <hr />
              <PayloadFields
                type={type}
                draft={draft.payloads[type] ?? initialDraft(type)}
                set={(changes) => {
                  // An upload can finish after other edits, so this builds on the latest state.
                  setDraft((current) => ({
                    ...current,
                    payloads: { ...current.payloads, [type]: { ...(current.payloads[type] ?? initialDraft(type)), ...changes } },
                  }));
                  set({});
                }}
                errors={visible}
              />
            </div>
          </Panel>
        )}

        {step === 2 && (
          <Panel title="When should it run?">
            <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="When to run">
              {MODES.map(({ mode, label, detail, icon }) => (
                <Card key={mode} selected={draft.mode === mode} icon={icon} title={label} detail={detail} onSelect={() => set({ mode })} />
              ))}
            </div>
            {draft.mode === 'later' && (
              <Field label="Run at" className="mt-5 sm:max-w-xs" error={visible.scheduledAt} hint={`In your timezone, ${user.timezone}.`}>
                {(control) => <Input {...control} type="datetime-local" value={draft.runAt} onChange={(e) => set({ runAt: e.target.value })} />}
              </Field>
            )}
            {draft.mode === 'recurring' && (
              <div className="mt-5 space-y-5">
                <CronFields cronExpression={draft.cronExpression} timezone={draft.timezone} onChange={set} error={visible.cronExpression} />
              </div>
            )}
          </Panel>
        )}

        {step === 3 && (
          <Panel title="Priority and retries">
            <div className="space-y-5">
              <PriorityField value={draft.priority} onChange={(priority) => set({ priority })} />
              <RetryFields draft={draft.retry} set={(changes) => set({ retry: { ...draft.retry, ...changes } })} errors={visible} />
            </div>
          </Panel>
        )}

        {step === 4 && type && body && <Review draft={draft} type={type} payload={body.payload} timezone={user.timezone} />}

        <div className="mt-5 flex items-center justify-between">
          <Button type="button" variant="outline" disabled={step === 0} onClick={() => goTo(step - 1)}>
            <ArrowLeft /> Back
          </Button>
          <div className="flex items-center gap-3">
            {showErrors && stepErrors.length > 0 && (
              <span role="alert" className="text-xs text-danger-text">
                Fix the marked fields to continue
              </span>
            )}
            <Button type="submit" disabled={submit.isPending || checkTiming.isPending}>
              {step < STEPS.length - 1 ? (
                <>
                  Continue <ArrowRight />
                </>
              ) : (
                <>
                  <Check /> {draft.mode === 'recurring' ? 'Create schedule' : 'Create job'}
                </>
              )}
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}

interface CardProps {
  selected: boolean;
  icon: LucideIcon;
  title: string;
  detail: string;
  onSelect: () => void;
}

function Card({ selected, icon: Icon, title, detail, onSelect }: CardProps) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn('flex flex-col items-start rounded-md border p-4 text-left transition-colors', selected ? 'border-primary bg-primary/10' : 'hover:border-ring/60')}
    >
      <span className="flex items-center gap-2 font-medium">
        <Icon className="size-4 text-info-text" aria-hidden />
        {title}
      </span>
      <span className="mt-1 block text-xs text-muted-foreground">{detail}</span>
    </button>
  );
}

function Review({ draft, type, payload, timezone }: { draft: JobDraft; type: JobType; payload: object; timezone: string }) {
  const runAt = localInputToDate(draft.runAt, timezone);
  const when =
    draft.mode === 'now'
      ? 'As soon as a worker is free'
      : draft.mode === 'later'
        ? runAt && `${formatDateTime(runAt, timezone)} (${timezone})`
        : `${describeCron(draft.cronExpression)} (${draft.timezone})`;
  const retry = readRetry(draft.retry);
  return (
    <Panel title="Check and create">
      <Facts
        items={[
          ['Name', draft.name],
          ['Type', jobTypeLabel(type)],
          ['When', when],
          ['Priority', PRIORITY_LABELS[draft.priority]],
          ['Retries', describeRetry(retry)],
          ['Timeout', formatDuration(retry.timeoutSeconds * 1000)],
          ...(draft.description.trim() ? [['Description', draft.description] as [string, string]] : []),
        ]}
      />
      <p className="mt-5 mb-1.5 text-xs text-muted-foreground">Data sent to the worker</p>
      <Json value={payload} />
    </Panel>
  );
}
