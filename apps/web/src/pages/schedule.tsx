import { useParams } from 'react-router';
import { Pager } from '@/components/pager';
import { Facts, Json, PageHeader, Panel } from '@/components/panel';
import { RelativeTime } from '@/components/relative-time';
import { Loaded, Message } from '@/components/states';
import { PriorityLabel, StatusBadge } from '@/components/status';
import { JobTable } from '@/features/jobs/job-table';
import { describeRetry } from '@/features/jobs/options-fields';
import { describeCron } from '@/features/jobs/timing-fields';
import { ScheduleButtons } from '@/features/schedule-actions';
import { useApi } from '@/hooks/use-api';
import { useFilters } from '@/hooks/use-filters';
import { jobTypeLabel } from '@/lib/labels';
import { formatDateTime, formatDuration } from '@/lib/time';
import type { JobSummary, PageMeta, ScheduleDetails } from '@/lib/types';

export function SchedulePage() {
  const { id } = useParams() as { id: string };
  const { page, setPage } = useFilters([]);
  const schedule = useApi<ScheduleDetails>(`/schedules/${id}`);
  const runs = useApi<JobSummary[], PageMeta>('/jobs', { scheduleId: id, page });
  return (
    <Loaded query={schedule}>
      {({ data }) => (
        <>
          <PageHeader
            title={data.name}
            description={
              <span className="flex flex-wrap items-center gap-2">
                <StatusBadge status={data.isActive ? 'IDLE' : 'OFFLINE'} label={data.isActive ? 'Active' : 'Paused'} />
                {describeCron(data.cronExpression)}, {data.timezone}
              </span>
            }
          >
            <ScheduleButtons schedule={data} />
          </PageHeader>
          <div className="grid items-start gap-5 lg:grid-cols-3">
            <div className="min-w-0 space-y-5 lg:col-span-2">
              {data.lastSkipReason && data.lastSkippedAt && (
                <p className="rounded-md bg-warning/12 px-4 py-3 text-warning-text">
                  Last skipped <RelativeTime value={data.lastSkippedAt} />: {data.lastSkipReason}.
                </p>
              )}
              <Panel title="Runs" description="Each run is a separate job with its own history." flush>
                <Loaded query={runs}>
                  {({ data: jobs, meta }) =>
                    meta.total === 0 ? (
                      <Message title="No runs yet" detail={data.isActive ? 'The first job appears at the next run time.' : 'Resume the schedule to start it.'} />
                    ) : (
                      <>
                        <JobTable jobs={jobs} />
                        <Pager meta={meta} onPage={setPage} />
                      </>
                    )
                  }
                </Loaded>
              </Panel>
              <Panel title="Input">
                <Json value={data.payload} />
              </Panel>
            </div>
            <div className="space-y-5">
              <Panel title="Next runs" description={`Times in ${data.timezone}`}>
                {data.isActive ? (
                  <ol className="space-y-1.5 tabular-nums">
                    {data.nextRuns.map((at) => (
                      <li key={at}>{formatDateTime(at, data.timezone)}</li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-muted-foreground">None while paused.</p>
                )}
              </Panel>
              <Panel title="Settings">
                <Facts
                  className="sm:grid-cols-1"
                  items={[
                    ['Job type', jobTypeLabel(data.type)],
                    ['Cron expression', <span key="cron" className="font-mono">{data.cronExpression}</span>],
                    ['Priority', <PriorityLabel key="priority" priority={data.priority} />],
                    ['Retries', describeRetry(data)],
                    ['Timeout per attempt', formatDuration(data.timeoutSeconds * 1000)],
                    ...(data.description ? [['Description', data.description] as [string, string]] : []),
                  ]}
                />
              </Panel>
            </div>
          </div>
        </>
      )}
    </Loaded>
  );
}
