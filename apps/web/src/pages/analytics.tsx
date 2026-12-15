import { JOB_PRIORITIES, JOB_TYPES } from '@taskflow/shared';
import { TimeLineChart } from '@/components/chart';
import { ExecutionsChart } from '@/components/executions-chart';
import { FilterBar, SelectFilter } from '@/components/filters';
import { Meter } from '@/components/meter';
import { PageHeader, Panel, StatTile } from '@/components/panel';
import { ErrorMessage, Loaded, Message } from '@/components/states';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { QUEUE_LABELS } from '@/features/queue-card';
import { useApi } from '@/hooks/use-api';
import { useFilters } from '@/hooks/use-filters';
import { formatNumber, formatPercent, jobTypeLabel, PRIORITY_LABELS } from '@/lib/labels';
import { formatDuration } from '@/lib/time';
import type { JobAnalytics, PerformanceAnalytics, WorkerAnalytics } from '@/lib/types';

const RANGES = [['1h', '1 hour'], ['24h', '24 hours'], ['7d', '7 days'], ['30d', '30 days']] as const;
const SCOPES = [['own', 'Your jobs'], ['platform', 'Platform']] as const;

const QUEUES = [
  { key: 'jobs-standard', label: QUEUE_LABELS['jobs-standard']!, color: 'var(--series-1)' },
  { key: 'jobs-priority', label: QUEUE_LABELS['jobs-priority']!, color: 'var(--series-2)' },
] as const;
const AVERAGE_AND_P95 = [
  { key: 'average', label: 'Average', color: 'var(--series-1)' },
  { key: 'p95', label: '95th percentile', color: 'var(--series-2)' },
] as const;
const UTILIZATION = [{ key: 'utilization', label: 'Utilization', color: 'var(--series-1)' }] as const;

export default function AnalyticsPage() {
  const { values, set } = useFilters(['scope', 'range', 'type', 'priority']);
  const range = RANGES.some(([known]) => known === values.range) ? values.range : '24h';
  const platform = values.scope === 'platform';
  return (
    <>
      <PageHeader
        title="Analytics"
        description={
          platform
            ? 'Jobs of all users together. No job or user is identified.'
            : 'Your own jobs, counted by attempt. A job that fails once and then succeeds counts in both.'
        }
      >
        <Switcher label="Scope" value={platform ? 'platform' : 'own'} options={SCOPES} onChange={(scope) => set({ scope: scope === 'own' ? '' : scope })} />
        <Switcher label="Period" value={range} options={RANGES} onChange={(next) => set({ range: next })} />
      </PageHeader>
      {platform ? (
        <Platform range={range} />
      ) : (
        <>
          <FilterBar active={Boolean(values.type || values.priority)} onClear={() => set({ type: '', priority: '' })}>
            <SelectFilter label="Type" value={values.type} onChange={(type) => set({ type })} options={JOB_TYPES.map((type) => [type, jobTypeLabel(type)] as const)} />
            <SelectFilter label="Priority" value={values.priority} onChange={(priority) => set({ priority })} options={JOB_PRIORITIES.map((priority) => [priority, PRIORITY_LABELS[priority]] as const)} />
          </FilterBar>
          <YourJobs range={range} type={values.type} priority={values.priority} />
        </>
      )}
    </>
  );
}

interface SwitcherProps {
  label: string;
  value: string;
  options: readonly (readonly [value: string, label: string])[];
  onChange: (value: string) => void;
}

function Switcher({ label, value, options, onChange }: SwitcherProps) {
  return (
    <Tabs value={value} onValueChange={onChange}>
      <TabsList aria-label={label}>
        {options.map(([option, text]) => (
          <TabsTrigger key={option} value={option}>
            {text}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

function YourJobs({ range, type, priority }: { range: string; type: string; priority: string }) {
  const analytics = useApi<JobAnalytics>('/analytics/jobs', { range, type, priority });
  const totals = analytics.data?.data.totals;
  if (analytics.isError && !totals) return <ErrorMessage error={analytics.error} onRetry={() => void analytics.refetch()} />;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <StatTile label="Completed" value={totals && formatNumber(totals.completed)} dot="bg-success" />
        <StatTile label="Failed or timed out" value={totals && formatNumber(totals.failed)} dot="bg-danger" />
        <StatTile label="Success rate" value={totals && formatPercent(totals.successRate)} />
        <StatTile label="Retries" value={totals && formatNumber(totals.retries)} note="Attempts after a failure" />
        <StatTile label="Average duration" value={totals && formatDuration(totals.avgDurationMs)} note="Completed attempts" />
        <StatTile label="Average wait in queue" value={totals && formatDuration(totals.avgQueueWaitMs)} note="Before the first attempt" />
      </div>
      <Panel title="Finished attempts">
        <Loaded query={analytics} rows={6}>
          {({ data }) => <ExecutionsChart series={data.series} unit={data.unit} timezone={data.timezone} />}
        </Loaded>
      </Panel>
      <div className="grid items-start gap-5 lg:grid-cols-3">
        <Panel title="Execution time" description="Completed attempts" className="lg:col-span-2">
          <Loaded query={analytics} rows={6}>
            {({ data }) => (
              <TimeLineChart
                label="execution time"
                series={AVERAGE_AND_P95}
                data={data.series.map(({ at, avgDurationMs, p95DurationMs }) => ({ at, average: avgDurationMs, p95: p95DurationMs }))}
                format={formatDuration}
                unit={data.unit}
                timezone={data.timezone}
                empty="No attempts completed in this period"
              />
            )}
          </Loaded>
        </Panel>
        <Panel title="Share of job types" description="Finished attempts">
          <Loaded query={analytics}>{({ data }) => <Shares rows={data.byType} />}</Loaded>
        </Panel>
        <Panel title="By job type" className="lg:col-span-2" flush>
          <Loaded query={analytics}>{({ data }) => <ByType rows={data.byType} />}</Loaded>
        </Panel>
        <Panel title="Reasons for failure">
          <Loaded query={analytics}>{({ data }) => <Failures rows={data.failures} />}</Loaded>
        </Panel>
      </div>
    </div>
  );
}

function Platform({ range }: { range: string }) {
  const performance = useApi<PerformanceAnalytics>('/analytics/performance', { range });
  const workers = useApi<WorkerAnalytics>('/analytics/workers', { range });
  const totals = performance.data?.data.totals;
  const utilization = workers.data ? formatPercent(workers.data.data.utilization) : workers.isError ? '–' : undefined;
  if (performance.isError && !totals) return <ErrorMessage error={performance.error} onRetry={() => void performance.refetch()} />;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        <StatTile label="Processed per minute" value={totals && formatNumber(totals.perMinute)} note="Last 5 minutes" />
        <StatTile label="Completed" value={totals && formatNumber(totals.completed)} dot="bg-success" />
        <StatTile label="Success rate" value={totals && formatPercent(totals.successRate)} />
        <StatTile label="Average wait in queue" value={totals && formatDuration(totals.avgQueueWaitMs)} note="Before the first attempt" />
        <StatTile label="Worker utilization" value={utilization} note="Share of slot time in use" />
      </div>
      <Panel title="Throughput" description="Attempts finished">
        <Loaded query={performance} rows={6}>
          {({ data }) => <ExecutionsChart series={data.series} unit={data.unit} timezone={data.timezone} />}
        </Loaded>
      </Panel>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Panel title="Queue backlog" description="Most jobs waiting at once, sampled every minute">
          <Loaded query={performance} rows={6}>
            {({ data }) => (
              <TimeLineChart
                label="queue backlog"
                series={QUEUES}
                data={data.backlog}
                wholeNumbers
                format={(value) => (value === null ? '–' : formatNumber(value))}
                unit={data.unit}
                timezone={data.timezone}
                empty="No samples in this period"
              />
            )}
          </Loaded>
        </Panel>
        <Panel title="Wait in queue" description="Before the first attempt">
          <Loaded query={performance} rows={6}>
            {({ data }) => (
              <TimeLineChart
                label="wait in queue"
                series={AVERAGE_AND_P95}
                data={data.series.map(({ at, avgQueueWaitMs, p95QueueWaitMs }) => ({ at, average: avgQueueWaitMs, p95: p95QueueWaitMs }))}
                format={formatDuration}
                unit={data.unit}
                timezone={data.timezone}
                empty="No jobs finished in this period"
              />
            )}
          </Loaded>
        </Panel>
        <Panel title="Worker activity" description="Share of slot time in use. A gap means that no worker was running.">
          <Loaded query={workers} rows={6}>
            {({ data }) => (
              <TimeLineChart
                label="worker activity"
                series={UTILIZATION}
                data={data.series}
                max={1}
                format={formatPercent}
                unit={data.unit}
                timezone={data.timezone}
                empty="No workers ran in this period"
              />
            )}
          </Loaded>
        </Panel>
        <Panel title="By worker" description="Busiest first. A restarted worker is listed again." flush>
          <Loaded query={workers}>{({ data }) => <ByWorker rows={data.workers} />}</Loaded>
        </Panel>
      </div>
    </div>
  );
}

function ByWorker({ rows }: { rows: WorkerAnalytics['workers'] }) {
  if (rows.length === 0) return <Message title="No workers ran in this period" />;
  return (
    <div className="max-h-80 overflow-y-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-5">Worker</TableHead>
            <TableHead className="w-1/3">Utilization</TableHead>
            <TableHead className="text-right">Completed</TableHead>
            <TableHead className="pr-5 text-right">Failed</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ id, name, utilization, completed, failed }) => (
            <TableRow key={id} className="tabular-nums">
              <TableCell className="pl-5">
                {name}
                <span className="block font-mono text-xs text-muted-foreground" title={id}>{id.slice(0, 8)}</span>
              </TableCell>
              <TableCell>
                <span className="flex items-center gap-3">
                  <span className="w-12">{formatPercent(utilization)}</span>
                  <span className="min-w-16 flex-1">
                    <Meter value={utilization ?? 0} max={1} label={`Utilization of ${name}`} />
                  </span>
                </span>
              </TableCell>
              <TableCell className="text-right">{formatNumber(completed)}</TableCell>
              <TableCell className="pr-5 text-right">{formatNumber(failed)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function ByType({ rows }: { rows: JobAnalytics['byType'] }) {
  if (rows.length === 0) return <Message title="No attempts finished in this period" />;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pl-5">Type</TableHead>
          <TableHead className="text-right">Completed</TableHead>
          <TableHead className="text-right">Failed</TableHead>
          <TableHead className="text-right">Success rate</TableHead>
          <TableHead className="text-right">Average</TableHead>
          <TableHead className="pr-5 text-right" title="95% of completed attempts were at least this fast">
            95th percentile
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(({ type, completed, failed, avgDurationMs, p95DurationMs }) => (
          <TableRow key={type} className="tabular-nums">
            <TableCell className="pl-5">{jobTypeLabel(type)}</TableCell>
            <TableCell className="text-right">{formatNumber(completed)}</TableCell>
            <TableCell className="text-right">{formatNumber(failed)}</TableCell>
            <TableCell className="text-right">{formatPercent(completed / (completed + failed))}</TableCell>
            <TableCell className="text-right">{formatDuration(avgDurationMs)}</TableCell>
            <TableCell className="pr-5 text-right">{formatDuration(p95DurationMs)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function Shares({ rows }: { rows: JobAnalytics['byType'] }) {
  if (rows.length === 0) return <p className="text-muted-foreground">No attempts finished in this period.</p>;
  const total = rows.reduce((sum, { completed, failed }) => sum + completed + failed, 0);
  return (
    <ul className="space-y-3.5">
      {rows.map(({ type, completed, failed }) => (
        <li key={type}>
          <span className="mb-1.5 flex justify-between gap-3">
            <span>{jobTypeLabel(type)}</span>
            <span className="tabular-nums">{formatPercent((completed + failed) / total)}</span>
          </span>
          <Meter value={completed + failed} max={total} label={jobTypeLabel(type)} />
        </li>
      ))}
    </ul>
  );
}

function Failures({ rows }: { rows: JobAnalytics['failures'] }) {
  if (rows.length === 0) return <p className="text-muted-foreground">No failures in this period.</p>;
  const most = Math.max(...rows.map(({ count }) => count));
  return (
    <ul className="space-y-3.5">
      {rows.map(({ code, count }) => (
        <li key={code}>
          <span className="mb-1.5 flex justify-between gap-3">
            <span className="font-mono text-xs break-all">{code}</span>
            <span className="tabular-nums">{formatNumber(count)}</span>
          </span>
          <Meter value={count} max={most} label={code} className="bg-danger" />
        </li>
      ))}
    </ul>
  );
}
