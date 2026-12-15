import { useState } from 'react';
import { ExecutionsChart } from '@/components/executions-chart';
import { Meter } from '@/components/meter';
import { PageHeader, Panel, StatTile } from '@/components/panel';
import { ErrorMessage, Loaded, Message } from '@/components/states';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useApi } from '@/hooks/use-api';
import { formatNumber, formatPercent, jobTypeLabel } from '@/lib/labels';
import { formatDuration } from '@/lib/time';
import type { JobAnalytics } from '@/lib/types';

const RANGES = [['24h', '24 hours'], ['7d', '7 days'], ['30d', '30 days']] as const;

export default function AnalyticsPage() {
  const [range, setRange] = useState('24h');
  const analytics = useApi<JobAnalytics>('/analytics/jobs', { range });
  const totals = analytics.data?.data.totals;
  return (
    <>
      <PageHeader title="Analytics" description="Your own jobs, counted by attempt. A job that fails once and then succeeds counts in both.">
        <Tabs value={range} onValueChange={setRange}>
          <TabsList aria-label="Period">
            {RANGES.map(([value, label]) => (
              <TabsTrigger key={value} value={value}>
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </PageHeader>
      {analytics.isError && !totals ? (
        <ErrorMessage error={analytics.error} onRetry={() => void analytics.refetch()} />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <StatTile label="Completed" value={totals && formatNumber(totals.completed)} dot="bg-success" />
            <StatTile label="Failed or timed out" value={totals && formatNumber(totals.failed)} dot="bg-danger" />
            <StatTile label="Success rate" value={totals && formatPercent(totals.successRate)} />
            <StatTile label="Average duration" value={totals && formatDuration(totals.avgDurationMs)} note="Completed attempts" />
            <StatTile label="Average wait in queue" value={totals && formatDuration(totals.avgQueueWaitMs)} note="Before the first attempt" />
          </div>
          <Panel title="Finished attempts over time">
            <Loaded query={analytics} rows={6}>
              {({ data }) => <ExecutionsChart series={data.series} unit={data.unit} timezone={data.timezone} />}
            </Loaded>
          </Panel>
          <div className="grid items-start gap-5 lg:grid-cols-3">
            <Panel title="By job type" className="lg:col-span-2" flush>
              <Loaded query={analytics}>{({ data }) => <ByType rows={data.byType} />}</Loaded>
            </Panel>
            <Panel title="Reasons for failure">
              <Loaded query={analytics}>{({ data }) => <Failures rows={data.failures} />}</Loaded>
            </Panel>
          </div>
        </div>
      )}
    </>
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
