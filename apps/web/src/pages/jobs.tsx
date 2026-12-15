import { JOB_PRIORITIES, JOB_STATUSES, JOB_TYPES } from '@taskflow/shared';
import { PlusCircle } from 'lucide-react';
import { Link } from 'react-router';
import { DateRangeFilter, FilterBar, SearchFilter, SelectFilter } from '@/components/filters';
import { Pager } from '@/components/pager';
import { PageHeader, Panel } from '@/components/panel';
import { Loaded, Message } from '@/components/states';
import { Button } from '@/components/ui/button';
import { JobTable } from '@/features/jobs/job-table';
import { useApi } from '@/hooks/use-api';
import { useFilters } from '@/hooks/use-filters';
import { useDates } from '@/hooks/use-session';
import { jobTypeLabel, PRIORITY_LABELS, sentence } from '@/lib/labels';
import { dayEnd, dayStart } from '@/lib/time';
import type { JobSummary, PageMeta } from '@/lib/types';

const STATUS_OPTIONS = [
  ['CREATED,QUEUED,RETRYING', 'Waiting (all)'],
  ['FAILED,TIMED_OUT', 'Unsuccessful (all)'],
  ...JOB_STATUSES.map((status) => [status, sentence(status)] as const),
] as const;

export function JobsPage() {
  const { timezone } = useDates();
  const { values, page, active, set, setPage, clear } = useFilters(['search', 'status', 'type', 'priority', 'from', 'to', 'archived']);
  const { from, to, ...query } = values;
  const jobs = useApi<JobSummary[], PageMeta>('/jobs', {
    ...query, page, createdFrom: dayStart(from, timezone), createdTo: dayEnd(to, timezone),
  });
  const create = (
    <Button asChild>
      <Link to="/jobs/new">
        <PlusCircle /> Create job
      </Link>
    </Button>
  );
  return (
    <>
      <PageHeader title="Jobs">{create}</PageHeader>
      <FilterBar active={active} onClear={clear}>
        <SearchFilter label="Search by name" value={values.search} onChange={(search) => set({ search })} />
        <SelectFilter label="Status" value={values.status} onChange={(status) => set({ status })} options={STATUS_OPTIONS} />
        <SelectFilter label="Type" value={values.type} onChange={(type) => set({ type })} options={JOB_TYPES.map((type) => [type, jobTypeLabel(type)] as const)} />
        <SelectFilter label="Priority" value={values.priority} onChange={(priority) => set({ priority })} options={JOB_PRIORITIES.map((priority) => [priority, PRIORITY_LABELS[priority]] as const)} />
        <DateRangeFilter label="Created" from={from} to={to} onChange={set} />
        <Button variant={values.archived ? 'secondary' : 'outline'} aria-pressed={values.archived === 'true'} onClick={() => set({ archived: values.archived ? '' : 'true' })}>
          Archived
        </Button>
      </FilterBar>
      <Panel flush>
        <Loaded query={jobs} rows={8}>
          {({ data, meta }) =>
            data.length > 0 || meta.total > 0 ? (
              <>
                <JobTable jobs={data} />
                <Pager meta={meta} onPage={setPage} />
              </>
            ) : active ? (
              <Message title="No jobs match these filters" action={<Button variant="outline" onClick={clear}>Clear filters</Button>} />
            ) : (
              <Message title="No jobs yet" detail="Create your first job and watch a worker run it." action={create} />
            )
          }
        </Loaded>
      </Panel>
    </>
  );
}
