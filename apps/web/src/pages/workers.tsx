import { Link } from 'react-router';
import { PageHeader, Panel, StatTile } from '@/components/panel';
import { Elapsed, RelativeTime } from '@/components/relative-time';
import { Loaded, Message } from '@/components/states';
import { StatusBadge } from '@/components/status';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApi } from '@/hooks/use-api';
import { useUser } from '@/hooks/use-session';
import { formatNumber } from '@/lib/labels';
import { formatDuration } from '@/lib/time';
import type { WorkerInfo } from '@/lib/types';

const isOnline = ({ status }: WorkerInfo) => status !== 'OFFLINE';

export function WorkersPage() {
  const workers = useApi<WorkerInfo[]>('/workers');
  const ready = workers.data?.data.filter(({ status }) => status === 'IDLE' || status === 'PROCESSING');
  const total = (key: 'activeJobs' | 'concurrency') => ready && formatNumber(ready.reduce((sum, worker) => sum + worker[key], 0));
  return (
    <>
      <PageHeader title="Workers" description="Processes that run jobs, shared by all users. Seen in the last 24 hours." />
      {!workers.isError && (
        <div className="mb-5 grid grid-cols-3 gap-3">
          <StatTile label="Available" value={ready && formatNumber(ready.length)} />
          <StatTile label="Slots in use" value={total('activeJobs')} />
          <StatTile label="Total slots" value={total('concurrency')} />
        </div>
      )}
      <Panel flush>
        <Loaded query={workers}>
          {({ data }) =>
            data.length === 0 ? (
              <Message title="No workers" detail="Jobs wait in the queue until a worker starts." />
            ) : (
              <WorkerTable workers={[...data.filter(isOnline), ...data.filter((worker) => !isOnline(worker))]} />
            )
          }
        </Loaded>
      </Panel>
    </>
  );
}

function WorkerTable({ workers }: { workers: WorkerInfo[] }) {
  const { role } = useUser();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pl-5">Worker</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Current jobs</TableHead>
          <TableHead>Slots</TableHead>
          <TableHead className="text-right">Completed</TableHead>
          <TableHead className="text-right">Failed</TableHead>
          <TableHead>Last heartbeat</TableHead>
          <TableHead className="pr-5">Uptime</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {workers.map((worker) => {
          const hidden = worker.activeJobs - worker.currentJobs.length;
          return (
            <TableRow key={worker.id} className={isOnline(worker) ? undefined : 'text-muted-foreground'}>
              <TableCell className="pl-5">
                <span className="font-medium">{worker.name}</span>
                <span className="block font-mono text-xs text-muted-foreground" title={worker.id}>
                  {worker.id.slice(0, 8)}
                  {role === 'ADMIN' && ` · ${worker.hostname}:${worker.processId}`}
                </span>
              </TableCell>
              <TableCell>
                <StatusBadge status={worker.status} />
              </TableCell>
              <TableCell className="max-w-56">
                {worker.currentJobs.slice(0, 3).map((job) => (
                  <Link key={job.id} to={`/jobs/${job.id}`} className="block truncate hover:underline">
                    {job.name}
                  </Link>
                ))}
                {worker.currentJobs.length > 3 && <span className="block text-xs text-muted-foreground">and {worker.currentJobs.length - 3} more of yours</span>}
                {hidden > 0 && <span className="block text-xs text-muted-foreground">{hidden} from other users</span>}
                {worker.activeJobs === 0 && <span className="text-muted-foreground">None</span>}
              </TableCell>
              <TableCell className="tabular-nums">
                {worker.activeJobs} / {worker.concurrency}
              </TableCell>
              <TableCell className="text-right tabular-nums">{formatNumber(worker.completedCount)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatNumber(worker.failedCount)}</TableCell>
              <TableCell>
                <RelativeTime value={worker.lastHeartbeatAt} />
              </TableCell>
              <TableCell className="pr-5 whitespace-nowrap tabular-nums">
                {isOnline(worker) ? (
                  <Elapsed since={worker.startedAt} />
                ) : (
                  // A crashed worker has no stop time, so its last heartbeat is used.
                  `Ran for ${formatDuration(Date.parse(worker.stoppedAt ?? worker.lastHeartbeatAt) - Date.parse(worker.startedAt))}`
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
