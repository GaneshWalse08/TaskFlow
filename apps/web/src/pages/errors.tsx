import { CircleCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Pager } from '@/components/pager';
import { CodeBlock, Facts, PageHeader, Panel } from '@/components/panel';
import { RelativeTime } from '@/components/relative-time';
import { Loaded, Message } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAction, useApi } from '@/hooks/use-api';
import { useFilters } from '@/hooks/use-filters';
import { useUser } from '@/hooks/use-session';
import { request } from '@/lib/api';
import { formatNumber, sentence } from '@/lib/labels';
import type { ErrorReport, PageMeta } from '@/lib/types';

const ID_LABELS: Record<string, string> = {
  traceId: 'Trace ID', jobId: 'Job ID', executionId: 'Execution ID', workerId: 'Worker ID', scheduleId: 'Schedule ID', task: 'Task', queue: 'Queue',
};

export function ErrorsPage() {
  const { role } = useUser();
  if (role === 'ADMIN') return <ErrorList />;
  return (
    <Message
      title="For administrators"
      detail="Error reports can describe how the system works inside."
      action={
        <Button asChild variant="outline">
          <Link to="/">Go to overview</Link>
        </Button>
      }
    />
  );
}

function ErrorList() {
  const { values, page, set, setPage } = useFilters(['state']);
  const state = values.state === 'resolved' ? 'resolved' : 'open';
  const errors = useApi<ErrorReport[], PageMeta>('/errors', { state, page });
  return (
    <>
      <PageHeader title="Errors" description="Unexpected errors in the API and the workers. Jobs that fail for a known reason are not listed here.">
        <Tabs value={state} onValueChange={(next) => set({ state: next === 'open' ? '' : next })}>
          <TabsList aria-label="State">
            <TabsTrigger value="open">Open</TabsTrigger>
            <TabsTrigger value="resolved">Resolved</TabsTrigger>
          </TabsList>
        </Tabs>
      </PageHeader>
      <Panel flush>
        <Loaded query={errors}>
          {({ data, meta }) =>
            data.length === 0 ? (
              <Message icon={CircleCheck} title={state === 'open' ? 'No open errors' : 'No resolved errors'} />
            ) : (
              <>
                <ul className="divide-y">
                  {data.map((report) => (
                    <ErrorItem key={report.fingerprint} report={report} />
                  ))}
                </ul>
                <Pager meta={meta} onPage={setPage} />
              </>
            )
          }
        </Loaded>
      </Panel>
    </>
  );
}

function ErrorItem({ report }: { report: ErrorReport }) {
  const { fingerprint, service, name, message, stack, context, count, firstSeenAt, lastSeenAt, resolvedAt } = report;
  const resolve = useAction(() => request(`/errors/${fingerprint}/resolve`, { method: 'POST' }), { success: 'Error resolved', refresh: ['errors'] });
  const ids = Object.entries(context).flatMap(([key, value]): [string, ReactNode][] =>
    ID_LABELS[key] ? [[ID_LABELS[key], <span key={key} className="font-mono text-xs">{value}</span>]] : [],
  );
  return (
    <li className="px-5 py-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="font-medium [overflow-wrap:anywhere]">{message || name}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {service}, {sentence(context.during ?? name)}. Seen {formatNumber(count)} {count === 1 ? 'time' : 'times'}, last <RelativeTime value={lastSeenAt} />
          </p>
        </div>
        {!resolvedAt && (
          <Button variant="outline" size="sm" disabled={resolve.isPending} onClick={() => resolve.mutate()}>
            Resolve
          </Button>
        )}
      </div>
      <details className="mt-3">
        <summary className="cursor-pointer text-xs text-info-text">Details</summary>
        <div className="mt-3 space-y-4">
          <Facts items={[['Error type', name], ['First seen', <RelativeTime key="first" value={firstSeenAt} />], ...ids]} />
          {stack && <CodeBlock>{stack}</CodeBlock>}
        </div>
      </details>
    </li>
  );
}
