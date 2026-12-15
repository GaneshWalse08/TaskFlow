import { CircleCheck, PlusCircle } from 'lucide-react';
import { Link } from 'react-router';
import { JOB_TYPES } from '@taskflow/shared';
import { ExecutionsChart } from '@/components/executions-chart';
import { Meter } from '@/components/meter';
import { PageHeader, Panel, PanelLink, StatTile } from '@/components/panel';
import { RelativeTime } from '@/components/relative-time';
import { Loaded, Message } from '@/components/states';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { QUEUE_LABELS } from '@/features/queue-card';
import { useApi } from '@/hooks/use-api';
import { formatNumber, formatPercent, jobTypeLabel } from '@/lib/labels';
import { formatDuration } from '@/lib/time';
import type { ExecutionWithJob, JobAnalytics, JobSummary, Overview, PageMeta, QueueInfo, WorkerInfo } from '@/lib/types';

const FAILED = 'FAILED,TIMED_OUT';

function QuickCreate() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button>
          <PlusCircle /> Create job
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {JOB_TYPES.map((type) => (
          <DropdownMenuItem key={type} asChild>
            <Link to={`/jobs/new?type=${type}`}>{jobTypeLabel(type)}</Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const isAvailable = ({ status }: WorkerInfo) => status === 'IDLE' || status === 'PROCESSING';

export default function OverviewPage() {
  const overview = useApi<Overview>('/analytics/overview');
  const chart = useApi<JobAnalytics>('/analytics/jobs', { range: '24h' });
  const workers = useApi<WorkerInfo[]>('/workers');
  const queues = useApi<QueueInfo[]>('/queues');
  const failures = useApi<JobSummary[], PageMeta>('/jobs', { status: FAILED, pageSize: 5 });
  const recent = useApi<ExecutionWithJob[], PageMeta>('/executions', { pageSize: 8 });

  const jobs = overview.data?.data.jobs;
  const day = overview.data?.data.last24Hours;
  const sum = (...statuses: (keyof Overview['jobs']['byStatus'])[]) =>
    jobs && formatNumber(statuses.reduce((total, status) => total + jobs.byStatus[status], 0));
  // A tile whose source failed shows a dash. The panel below explains the problem.
  const orDash = (value: string | undefined, failed: boolean) => value ?? (failed ? '–' : undefined);
  const available = workers.data?.data.filter(isAvailable).length;
  const backlog = queues.data?.data.reduce((total, queue) => total + queue.counts.waiting, 0);
  const tile = (value: string | undefined) => orDash(value, overview.isError);

  return (
    <>
      <PageHeader title="Overview">
        <QuickCreate />
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="Total jobs" value={tile(jobs && formatNumber(jobs.total))} to="/jobs" />
        <StatTile label="Running" value={tile(sum('RUNNING'))} to="/jobs?status=RUNNING" dot="bg-info" />
        <StatTile label="Queued" value={tile(sum('CREATED', 'QUEUED', 'RETRYING'))} to="/jobs?status=CREATED,QUEUED,RETRYING" dot="bg-warning" />
        <StatTile label="Scheduled" value={tile(sum('SCHEDULED'))} to="/schedules?tab=delayed" dot="bg-warning" />
        <StatTile label="Completed" value={tile(sum('COMPLETED'))} to="/jobs?status=COMPLETED" dot="bg-success" />
        <StatTile label="Failed" value={tile(sum('FAILED', 'TIMED_OUT'))} to={`/jobs?status=${FAILED}`} dot="bg-danger" />
        <StatTile label="Active workers" value={orDash(available === undefined ? undefined : formatNumber(available), workers.isError)} note="Shared by all users" to="/workers" />
        <StatTile label="Queue backlog" value={orDash(backlog === undefined ? undefined : formatNumber(backlog), queues.isError)} note="Waiting, all users" to="/queues" />
      </div>

      <div className="mt-5 grid items-start gap-5 lg:grid-cols-3">
        <div className="min-w-0 space-y-5 lg:col-span-2">
          <Panel title="Your attempts, last 24 hours" action={<PanelLink to="/analytics">Analytics</PanelLink>}>
            <Loaded query={chart} rows={6}>
              {({ data }) => <ExecutionsChart series={data.series} unit={data.unit} timezone={data.timezone} />}
            </Loaded>
            {day && day.completed + day.failed > 0 && (
              <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-3 border-t pt-4">
                {(
                  [
                    ['Success rate', formatPercent(day.successRate)],
                    ['Average duration', formatDuration(day.avgDurationMs)],
                    ['Average wait in queue', formatDuration(day.avgQueueWaitMs)],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="mt-0.5 font-medium">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </Panel>

          <Panel title="Recent activity" action={<PanelLink to="/history">Execution history</PanelLink>} flush>
            <Loaded query={recent}>
              {({ data }) =>
                data.length === 0 ? (
                  <Message title="Nothing has run yet" detail="Attempts appear here as workers pick up your jobs." />
                ) : (
                  <ul className="divide-y border-t">
                    {data.map((execution) => (
                      <li key={execution.id} className="flex items-center gap-3 px-5 py-2.5">
                        <Link to={`/jobs/${execution.jobId}`} className="min-w-0 flex-1 truncate hover:underline">
                          {execution.job.name}
                        </Link>
                        <StatusBadge status={execution.status} />
                        <span className="hidden w-16 text-right text-muted-foreground tabular-nums sm:block">{formatDuration(execution.durationMs)}</span>
                        <span className="w-28 text-right text-xs text-muted-foreground">
                          <RelativeTime value={execution.startedAt} />
                        </span>
                      </li>
                    ))}
                  </ul>
                )
              }
            </Loaded>
          </Panel>
        </div>

        <div className="space-y-5">
          <Panel title="Failed jobs" action={<PanelLink to={`/jobs?status=${FAILED}`}>View all</PanelLink>} flush>
            <Loaded query={failures}>
              {({ data }) =>
                data.length === 0 ? (
                  <Message icon={CircleCheck} title="No failed jobs" />
                ) : (
                  <ul className="divide-y border-t">
                    {data.map((job) => (
                      <li key={job.id} className="px-5 py-2.5">
                        <Link to={`/jobs/${job.id}`} className="block truncate hover:underline">
                          {job.name}
                        </Link>
                        <span className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                          <StatusBadge status={job.status} />
                          <RelativeTime value={job.updatedAt} />
                        </span>
                      </li>
                    ))}
                  </ul>
                )
              }
            </Loaded>
          </Panel>

          <Panel title="Workers" action={<PanelLink to="/workers">View all</PanelLink>}>
            <Loaded query={workers}>
              {({ data }) => {
                const online = data.filter(({ status }) => status !== 'OFFLINE');
                if (online.length === 0) return <p className="text-warning-text">No workers are online. Jobs will wait until one starts.</p>;
                return (
                  <ul className="space-y-4">
                    {online.slice(0, 5).map((worker) => (
                      <li key={worker.id}>
                        <span className="mb-1.5 flex items-center justify-between gap-2">
                          <span className="truncate">{worker.name}</span>
                          <StatusBadge status={worker.status} />
                        </span>
                        <Meter value={worker.activeJobs} max={worker.concurrency} label={`Slots in use on ${worker.name}`} />
                        <span className="mt-1 block text-xs text-muted-foreground">
                          {worker.activeJobs} of {worker.concurrency} slots in use
                        </span>
                      </li>
                    ))}
                  </ul>
                );
              }}
            </Loaded>
          </Panel>

          <Panel title="Queues" action={<PanelLink to="/queues">Details</PanelLink>}>
            <Loaded query={queues}>
              {({ data }) => (
                <ul className="space-y-3">
                  {data.map((queue) => (
                    <li key={queue.name}>
                      <p>{QUEUE_LABELS[queue.name] ?? queue.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatNumber(queue.counts.waiting)} waiting, {formatNumber(queue.counts.active)} active, {formatNumber(queue.throughput.lastHour)} done in the last hour
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Loaded>
          </Panel>
        </div>
      </div>
    </>
  );
}
