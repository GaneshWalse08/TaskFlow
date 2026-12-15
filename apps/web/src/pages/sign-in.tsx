import { loginSchema, registerSchema } from '@taskflow/validation';
import { useMutation } from '@tanstack/react-query';
import { Workflow } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { Field } from '@/components/fields';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSessionControl } from '@/hooks/use-session';
import { ApiError, errorMessage, request } from '@/lib/api';
import { browserTimezone } from '@/lib/time';
import type { User } from '@/lib/types';
import { problemsFrom, problemsIn, type Errors } from '@/lib/validation';

const TEXT = {
  login: { title: 'Sign in to TaskFlow', action: 'Sign in', question: 'New here?', other: 'Create an account', to: '/register' },
  register: { title: 'Create your account', action: 'Create account', question: 'Already have an account?', other: 'Sign in', to: '/login' },
};

export function SignInPage({ mode }: { mode: 'login' | 'register' }) {
  const text = TEXT[mode];
  const { state } = useLocation();
  const session = useSessionControl();
  const [values, setValues] = useState({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState<Errors>({});

  // Signing in changes the session, and the router then leaves this page.
  const submit = useMutation({
    mutationFn: async (body: object) => {
      let user = (await request<User>(`/auth/${mode}`, { method: 'POST', body })).data;
      if (mode === 'register') {
        // Saves a trip to Settings. If it fails, the account simply stays on UTC.
        user = await request<User>('/auth/me', { method: 'PATCH', body: { timezone: browserTimezone() } }).then(({ data }) => data, () => user);
      }
      await session.start(user);
    },
    onError: (err) => {
      if (err instanceof ApiError) setErrors(problemsFrom(err.fields));
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const { name, ...credentials } = values;
    const body = mode === 'register' ? { name, ...credentials } : credentials;
    const problems = problemsIn(mode === 'register' ? registerSchema : loginSchema, body);
    setErrors(problems);
    if (Object.keys(problems).length === 0) submit.mutate(body);
  }

  const field = (key: keyof typeof values, label: string, type: string, autoComplete: string, hint?: string) => (
    <Field label={label} error={errors[key]} hint={hint}>
      {(control) => (
        <Input {...control} type={type} autoComplete={autoComplete} value={values[key]} onChange={(e) => setValues({ ...values, [key]: e.target.value })} />
      )}
    </Field>
  );
  return (
    <main className="grid min-h-svh place-items-center px-4 py-10">
      <div className="w-full max-w-sm">
        <span className="mb-5 grid size-10 place-items-center rounded-lg bg-primary">
          <Workflow className="size-5 text-primary-foreground" aria-hidden />
        </span>
        <h1 className="text-xl font-semibold tracking-tight">{text.title}</h1>
        <p className="mt-1 mb-6 text-muted-foreground">Run background jobs now, later or on a schedule.</p>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {submit.isError && Object.keys(errors).length === 0 && (
            <p role="alert" className="rounded-md bg-danger/15 px-3 py-2 text-danger-text">
              {errorMessage(submit.error)}
            </p>
          )}
          {mode === 'register' && field('name', 'Name', 'text', 'name')}
          {field('email', 'Email', 'email', 'email')}
          {mode === 'login'
            ? field('password', 'Password', 'password', 'current-password')
            : field('password', 'Password', 'password', 'new-password', 'At least 10 characters.')}
          <Button type="submit" className="w-full" disabled={submit.isPending}>
            {text.action}
          </Button>
        </form>
        <p className="mt-5 text-muted-foreground">
          {text.question}{' '}
          <Link to={text.to} state={state} className="text-info-text hover:underline">
            {text.other}
          </Link>
        </p>
      </div>
    </main>
  );
}
