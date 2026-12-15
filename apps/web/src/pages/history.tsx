import { EXECUTION_STATUSES, JOB_TYPES } from '@taskflow/shared';
import { Link } from 'react-router';
import { DateRangeFilter, FilterBar, SearchFilter, SelectFilter } from '@/components/filters';
import { Pager } from '@/components/pager';
import { PageHeader, Panel } from '@/components/panel';
import { RelativeTime } from '@/components/relative-time';
import { Loaded, Message } from '@/components/states';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApi } from '@/hooks/use-api';
import { useFilters } from '@/hooks/use-filters';
import { useDates } from '@/hooks/use-session';
import { jobTypeLabel, sentence } from '@/lib/labels';
import { dayEnd, dayStart, formatDuration } from '@/lib/time';
import type { ExecutionWithJob, PageMeta, WorkerInfo } from '@/lib/types';

/** Shortest and longest duration in milliseconds. */
const DURATIONS = [
  ['0-999', 'Under 1 second'],
  ['1000-9999', '1 to 10 seconds'],
  ['10000-59999', '10 to 60 seconds'],
  ['60000-', 'Over 1 minute'],
] as const;

export function HistoryPage() {
  const { timezone } = useDates();
  const { values, page, active, set, setPage, clear } = useFilters(['search', 'status', 'type', 'workerId', 'duration', 'from', 'to']);
  const { from, to, duration, ...query } = values;
  const [minDurationMs, maxDurationMs] = duration.split('-');
  const executions = useApi<ExecutionWithJob[], PageMeta>('/executions', {
    ...query, page, minDurationMs, maxDurationMs, startedFrom: dayStart(from, timezone), startedTo: dayEnd(to, timezone),
  });
  const workers = useApi<WorkerInfo[]>('/workers');
  const workerOptions: [id: string, label: string][] = (workers.data?.data ?? []).map(({ id, name }) => [id, `${name} (${id.slice(0, 8)})`]);
  // An older worker can come from a bookmark or from a row in the table.
  if (values.workerId && !workerOptions.some(([id]) => id === values.workerId)) {
    workerOptions.push([values.workerId, `Worker ${values.workerId.slice(0, 8)}`]);
  }
  return (
    <>
      <PageHeader title="Execution history" description="Every attempt to run one of your jobs, including retries." />
      <FilterBar active={active} onClear={clear}>
        <SearchFilter label="Search by job name" value={values.search} onChange={(search) => set({ search })} />
        <SelectFilter label="Status" value={values.status} onChange={(status) => set({ status })} options={EXECUTION_STATUSES.map((status) => [status, sentence(status)] as const)} />
        <SelectFilter label="Type" value={values.type} onChange={(type) => set({ type })} options={JOB_TYPES.map((type) => [type, jobTypeLabel(type)] as const)} />
        <SelectFilter label="Worker" value={values.workerId} onChange={(workerId) => set({ workerId })} options={workerOptions} />
        <SelectFilter label="Duration" value={duration} onChange={(value) => set({ duration: value })} options={DURATIONS} />
        <DateRangeFilter label="Started" from={from} to={to} onChange={set} />
      </FilterBar>
      <Panel flush>
        <Loaded query={executions} rows={8}>
          {({ data, meta }) =>
            meta.total === 0 ? (
              active ? (
                <Message title="No attempts match these filters" action={<Button variant="outline" onClick={clear}>Clear filters</Button>} />
              ) : (
                <Message title="Nothing has run yet" detail="Attempts appear here as workers pick up your jobs." />
              )
            ) : (
              <>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-5">Job</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Attempt</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Worker</TableHead>
                      <TableHead>Started</TableHead>
                      <TableHead className="pr-5 text-right">Duration</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.map((execution) => (
                      <TableRow key={execution.id}>
                        <TableCell className="max-w-64 truncate pl-5">
                          <Link to={`/jobs/${execution.jobId}`} className="font-medium hover:underline">
                            {execution.job.name}
                          </Link>
                        </TableCell>
                        <TableCell className="text-muted-foreground">{jobTypeLabel(execution.job.type)}</TableCell>
                        <TableCell className="tabular-nums">
                          {execution.attemptNumber}
                          {execution.runNumber > 1 && <span className="text-muted-foreground"> (run {execution.runNumber})</span>}
                        </TableCell>
                        <TableCell title={execution.errorMessage ?? undefined}>
                          <StatusBadge status={execution.status} />
                          {execution.errorCode && <span className="mt-1 block font-mono text-xs text-muted-foreground">{execution.errorCode}</span>}
                        </TableCell>
                        <TableCell>{execution.worker?.name ?? '–'}</TableCell>
                        <TableCell>
                          <RelativeTime value={execution.startedAt} />
                        </TableCell>
                        <TableCell className="pr-5 text-right tabular-nums">{formatDuration(execution.durationMs)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <Pager meta={meta} onPage={setPage} />
              </>
            )
          }
        </Loaded>
      </Panel>
    </>
  );
}
