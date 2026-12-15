import { useState } from 'react';
import { Choice } from '@/components/fields';
import { PageHeader, Panel } from '@/components/panel';
import { RelativeTime } from '@/components/relative-time';
import { Loaded, Message } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { QUEUE_LABELS, QUEUE_STATE_LABELS, QueueCard } from '@/features/queue-card';
import { useApi } from '@/hooks/use-api';
import { useUser } from '@/hooks/use-session';
import { jobTypeLabel } from '@/lib/labels';
import { QUEUE_STATES, type QueueEntry, type QueueInfo, type QueueState } from '@/lib/types';

export function QueuesPage() {
  const { role } = useUser();
  const queues = useApi<QueueInfo[]>('/queues');
  return (
    <>
      <PageHeader
        title="Queues"
        description="Jobs from all users. Completed and failed count recent queue entries only; they are cleared after a day and a week."
      />
      <Loaded query={queues}>
        {({ data }) => (
          <div className="grid gap-5 xl:grid-cols-2">
            {data.map((queue) => (
              <QueueCard key={queue.name} queue={queue} />
            ))}
          </div>
        )}
      </Loaded>
      {role === 'ADMIN' && queues.data && <Inspector names={queues.data.data.map(({ name }) => name)} />}
    </>
  );
}

const PAGE_SIZE = 20;

/** Administrators can see which entries are in a queue, but not their data. */
function Inspector({ names }: { names: string[] }) {
  const [name, setName] = useState(names[0]!);
  const [state, setState] = useState<QueueState>('waiting');
  const [page, setPage] = useState(1);
  const entries = useApi<QueueEntry[]>(`/queues/${name}/jobs`, { state, page, pageSize: PAGE_SIZE });
  return (
    <Panel
      title="Entries"
      description="Visible to administrators. Job data is not shown."
      className="mt-5"
      flush
      action={
        <div className="flex flex-wrap justify-end gap-2">
          <Choice aria-label="Queue" className="w-40" value={name} options={names.map((option) => [option, QUEUE_LABELS[option] ?? option] as const)} onChange={(next) => { setName(next); setPage(1); }} />
          <Choice aria-label="State" className="w-36" value={state} options={QUEUE_STATES.map((option) => [option, QUEUE_STATE_LABELS[option]] as const)} onChange={(next) => { setState(next); setPage(1); }} />
        </div>
      }
    >
      <Loaded query={entries}>
        {({ data }) => (
          <>
            {data.length === 0 ? (
              <Message title="No entries in this state" />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Job ID</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Attempts started</TableHead>
                    <TableHead>Added</TableHead>
                    <TableHead className="pr-5">Due</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.map((entry) => (
                    <TableRow key={`${entry.jobId}-${entry.dispatchVersion}`}>
                      <TableCell className="pl-5 font-mono text-xs">{entry.jobId}</TableCell>
                      <TableCell>{jobTypeLabel(entry.type)}</TableCell>
                      <TableCell className="tabular-nums">{entry.attemptsMade}</TableCell>
                      <TableCell>
                        <RelativeTime value={entry.addedAt} />
                      </TableCell>
                      <TableCell className="pr-5">
                        <RelativeTime value={entry.dueAt} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {(page > 1 || data.length === PAGE_SIZE) && (
              <div className="flex justify-end gap-2 border-t px-5 py-3">
                <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
                <Button variant="outline" size="sm" disabled={data.length < PAGE_SIZE} onClick={() => setPage(page + 1)}>Next</Button>
              </div>
            )}
          </>
        )}
      </Loaded>
    </Panel>
  );
}
