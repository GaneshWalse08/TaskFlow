import { changePasswordSchema, updateProfileSchema } from '@taskflow/validation';
import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Field, TimezoneInput, Toggle } from '@/components/fields';
import { PageHeader, Panel } from '@/components/panel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { readRetry, RetryFields, retryDraft } from '@/features/jobs/options-fields';
import { useSessionControl, useUser } from '@/hooks/use-session';
import { ApiError, errorMessage, request } from '@/lib/api';
import type { User } from '@/lib/types';
import { problemsFrom, problemsIn, type Errors } from '@/lib/validation';

export function SettingsPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader title="Settings" />
      <Profile />
      <JobDefaults />
      <NotificationSettings />
      <Security />
    </div>
  );
}

/** Saves part of the profile, with problems shown next to their fields. */
function useProfileForm() {
  const session = useSessionControl();
  const [errors, setErrors] = useState<Errors>({});
  const save = useMutation({
    mutationFn: async (body: object) => (await request<User>('/auth/me', { method: 'PATCH', body })).data,
    onSuccess: (user) => {
      session.update(user);
      toast.success('Settings saved');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.fields.length > 0) setErrors(problemsFrom(err.fields));
      else toast.error(errorMessage(err));
    },
  });
  return {
    errors,
    saving: save.isPending,
    submit: (body: object) => {
      const problems = problemsIn(updateProfileSchema, body);
      setErrors(problems);
      if (Object.keys(problems).length === 0) save.mutate(body);
    },
  };
}

interface SectionProps {
  title: string;
  description?: string;
  action: string;
  busy: boolean;
  onSubmit: () => void;
  children: ReactNode;
}

function Section({ title, description, action, busy, onSubmit, children }: SectionProps) {
  return (
    <Panel title={title} description={description}>
      <form
        noValidate
        className="space-y-5"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        {children}
        <Button type="submit" disabled={busy}>
          {action}
        </Button>
      </form>
    </Panel>
  );
}

function Profile() {
  const user = useUser();
  const { errors, saving, submit } = useProfileForm();
  const [name, setName] = useState(user.name);
  const [timezone, setTimezone] = useState(user.timezone);
  return (
    <Section title="Profile" action="Save profile" busy={saving} onSubmit={() => submit({ name, timezone })}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" error={errors.name}>
          {(control) => <Input {...control} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label="Email" hint="Your email cannot be changed.">
          {(control) => <Input {...control} value={user.email} readOnly className="text-muted-foreground" />}
        </Field>
        <Field label="Timezone" error={errors.timezone} hint="Used to show dates, and for new schedules.">
          {(control) => <TimezoneInput {...control} value={timezone} onChange={setTimezone} />}
        </Field>
      </div>
    </Section>
  );
}

function JobDefaults() {
  const user = useUser();
  const { errors, saving, submit } = useProfileForm();
  const [draft, setDraft] = useState(() =>
    retryDraft({
      maxAttempts: user.defaultMaxAttempts,
      backoffType: user.defaultBackoffType,
      backoffDelayMs: user.defaultBackoffDelayMs,
      timeoutSeconds: user.defaultTimeoutSeconds,
    }),
  );
  const save = () => {
    const { maxAttempts, backoffType, backoffDelayMs, timeoutSeconds } = readRetry(draft);
    submit({
      defaultMaxAttempts: maxAttempts, defaultBackoffType: backoffType, defaultBackoffDelayMs: backoffDelayMs, defaultTimeoutSeconds: timeoutSeconds,
    });
  };
  return (
    <Section title="Job defaults" description="Filled in for new jobs. Existing jobs do not change." action="Save defaults" busy={saving} onSubmit={save}>
      <RetryFields
        draft={draft}
        set={(changes) => setDraft((current) => ({ ...current, ...changes }))}
        errors={errors}
        errorKey={(field) => `default${field.charAt(0).toUpperCase()}${field.slice(1)}`}
      />
    </Section>
  );
}

function NotificationSettings() {
  const user = useUser();
  const { saving, submit } = useProfileForm();
  const [notifyOnFailure, setFailure] = useState(user.notifyOnFailure);
  const [notifyOnSuccess, setSuccess] = useState(user.notifyOnSuccess);
  return (
    <Section
      title="Notifications" description="Shown in the app while it is open. Nothing is sent by email."
      action="Save notifications" busy={saving} onSubmit={() => submit({ notifyOnFailure, notifyOnSuccess })}
    >
      <Toggle label="Job failed" hint="When a job fails or times out and has no attempts left." checked={notifyOnFailure} onChange={setFailure} />
      <Toggle label="Job completed" checked={notifyOnSuccess} onChange={setSuccess} />
    </Section>
  );
}

const NO_PASSWORDS = { currentPassword: '', newPassword: '', repeated: '' };

function Security() {
  const session = useSessionControl();
  const [values, setValues] = useState(NO_PASSWORDS);
  const [errors, setErrors] = useState<Errors>({});
  const change = useMutation({
    mutationFn: async (body: object) => (await request<User>('/auth/change-password', { method: 'POST', body })).data,
    onSuccess: (user) => {
      session.update(user);
      setValues(NO_PASSWORDS);
      toast.success('Password changed. Other devices are signed out.');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.fields.length > 0) setErrors(problemsFrom(err.fields));
      else toast.error(errorMessage(err));
    },
  });
  const submit = () => {
    const { repeated, ...body } = values;
    const problems = problemsIn(changePasswordSchema, body);
    if (repeated !== body.newPassword) problems.repeated = 'The new passwords are different';
    setErrors(problems);
    if (Object.keys(problems).length === 0) change.mutate(body);
  };
  const field = (key: keyof typeof values, label: string, autoComplete: string, hint?: string) => (
    <Field label={label} error={errors[key]} hint={hint}>
      {(control) => (
        <Input {...control} type="password" autoComplete={autoComplete} value={values[key]} onChange={(e) => setValues({ ...values, [key]: e.target.value })} />
      )}
    </Field>
  );
  return (
    <Section title="Password" description="Changing it signs out every other device." action="Change password" busy={change.isPending} onSubmit={submit}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2 sm:max-w-[calc(50%-0.5rem)]">{field('currentPassword', 'Current password', 'current-password')}</div>
        {field('newPassword', 'New password', 'new-password', 'At least 10 characters.')}
        {field('repeated', 'New password again', 'new-password')}
      </div>
    </Section>
  );
}
