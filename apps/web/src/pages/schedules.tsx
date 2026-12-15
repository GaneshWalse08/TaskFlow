import { PlusCircle } from 'lucide-react';
import { Link } from 'react-router';
import { Pager } from '@/components/pager';
import { PageHeader, Panel } from '@/components/panel';
import { RelativeTime } from '@/components/relative-time';
import { Loaded, Message } from '@/components/states';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { JobTable } from '@/features/jobs/job-table';
import { describeCron } from '@/features/jobs/timing-fields';
import { ScheduleButtons } from '@/features/schedule-actions';
import { useApi } from '@/hooks/use-api';
import { useFilters } from '@/hooks/use-filters';
import { jobTypeLabel } from '@/lib/labels';
import type { JobSummary, PageMeta, ScheduleSummary } from '@/lib/types';

const create = (mode: string, label: string) => (
  <Button asChild>
    <Link to={`/jobs/new?mode=${mode}`}>
      <PlusCircle /> {label}
    </Link>
  </Button>
);

export function SchedulesPage() {
  const { values, set } = useFilters(['tab']);
  const tab = values.tab === 'delayed' ? 'delayed' : 'recurring';
  return (
    <>
      <PageHeader title="Schedules">
        {tab === 'recurring' ? create('recurring', 'Create schedule') : create('later', 'Schedule a job')}
      </PageHeader>
      <Tabs value={tab} onValueChange={(value) => set({ tab: value === 'delayed' ? value : '' })}>
        <TabsList className="mb-2">
          <TabsTrigger value="recurring">Recurring</TabsTrigger>
          <TabsTrigger value="delayed">Run once later</TabsTrigger>
        </TabsList>
        <TabsContent value="recurring">
          <Recurring />
        </TabsContent>
        <TabsContent value="delayed">
          <Delayed />
        </TabsContent>
      </Tabs>
    </>
  );
}

function Recurring() {
  const schedules = useApi<ScheduleSummary[]>('/schedules');
  return (
    <Panel flush>
      <Loaded query={schedules}>
        {({ data }) =>
          data.length === 0 ? (
            <Message title="No recurring schedules" detail="A schedule creates a new job every time it is due." action={create('recurring', 'Create schedule')} />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Name</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Repeats</TableHead>
                  <TableHead>State</TableHead>
                  <TableHead>Next run</TableHead>
                  <TableHead>Last run</TableHead>
                  <TableHead className="pr-5">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.map((schedule) => (
                  <TableRow key={schedule.id}>
                    <TableCell className="max-w-56 truncate pl-5">
                      <Link to={`/schedules/${schedule.id}`} className="font-medium hover:underline">
                        {schedule.name}
                      </Link>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{jobTypeLabel(schedule.type)}</TableCell>
                    <TableCell>
                      {describeCron(schedule.cronExpression)}
                      <span className="block text-xs text-muted-foreground">{schedule.timezone}</span>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={schedule.isActive ? 'IDLE' : 'OFFLINE'} label={schedule.isActive ? 'Active' : 'Paused'} />
                    </TableCell>
                    <TableCell>
                      <RelativeTime value={schedule.nextRunAt} />
                    </TableCell>
                    <TableCell>
                      {schedule.lastJob ? (
                        <Link to={`/jobs/${schedule.lastJob.id}`} className="inline-flex items-center gap-2 hover:underline">
                          <StatusBadge status={schedule.lastJob.status} />
                          <RelativeTime value={schedule.lastJob.scheduledFor} />
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">Not yet</span>
                      )}
                    </TableCell>
                    <TableCell className="pr-5 text-right">
                      <ScheduleButtons schedule={schedule} compact />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )
        }
      </Loaded>
    </Panel>
  );
}

function Delayed() {
  const { page, setPage } = useFilters([]);
  const jobs = useApi<JobSummary[], PageMeta>('/jobs', { status: 'SCHEDULED', page });
  return (
    <Panel flush>
      <Loaded query={jobs}>
        {({ data, meta }) =>
          meta.total === 0 ? (
            <Message title="Nothing is waiting for a set time" detail="Jobs created to run later appear here until they start." action={create('later', 'Schedule a job')} />
          ) : (
            <>
              <JobTable jobs={data} />
              <Pager meta={meta} onPage={setPage} />
            </>
          )
        }
      </Loaded>
    </Panel>
  );
}
