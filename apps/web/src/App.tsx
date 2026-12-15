import { useQuery } from '@tanstack/react-query';
import { CircleCheck, CircleQuestionMark, CircleX, Workflow } from 'lucide-react';

interface Check {
  status: 'up' | 'down';
  latencyMs: number;
}
interface Readiness {
  status: 'ready' | 'unavailable';
  checks: { postgres: Check; redis: Check };
}

async function fetchReadiness(): Promise<Readiness> {
  const response = await fetch('/health/ready', { signal: AbortSignal.timeout(5000) });
  // 503 is a valid answer: the API is up but a dependency is not.
  if (!response.ok && response.status !== 503) throw new Error('API unreachable');
  const { data } = (await response.json()) as { data: Readiness };
  return data;
}

function ServiceRow({ name, state, detail }: { name: string; state: 'up' | 'down' | 'unknown'; detail: string }) {
  const Icon = { up: CircleCheck, down: CircleX, unknown: CircleQuestionMark }[state];
  const color = { up: 'text-emerald-400', down: 'text-red-400', unknown: 'text-slate-400' }[state];
  return (
    <li className="flex items-center gap-3 px-5 py-4">
      <Icon className={`size-5 shrink-0 ${color}`} aria-hidden />
      <span className="font-medium">{name}</span>
      <span className="ml-auto text-sm text-slate-400">{detail}</span>
    </li>
  );
}

export function App() {
  const { data, isPending, isError } = useQuery({
    queryKey: ['readiness'],
    queryFn: fetchReadiness,
    refetchInterval: 5000,
    retry: false,
  });

  const dependency = (name: string, check: Check | undefined) =>
    isError || !check ? (
      <ServiceRow name={name} state="unknown" detail={isPending ? 'Checking' : 'Unknown'} />
    ) : (
      <ServiceRow name={name} state={check.status} detail={check.status === 'up' ? `Up, ${check.latencyMs} ms` : 'Down'} />
    );

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 p-4 text-slate-100">
      <div className="w-full max-w-md">
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <Workflow className="size-6 text-blue-400" aria-hidden />
          TaskFlow
        </h1>
        <p className="mt-1 text-sm text-slate-400">Live service status, refreshed every 5 seconds.</p>
        <ul aria-live="polite" className="mt-6 divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-900">
          <ServiceRow
            name="API"
            state={isPending ? 'unknown' : isError ? 'down' : 'up'}
            detail={isPending ? 'Checking' : isError ? 'Unreachable' : 'Up'}
          />
          {dependency('PostgreSQL', data?.checks.postgres)}
          {dependency('Redis', data?.checks.redis)}
        </ul>
        <a href="/api/docs/" className="mt-4 inline-block text-sm text-blue-400 underline-offset-4 hover:underline">
          API documentation
        </a>
      </div>
    </main>
  );
}
