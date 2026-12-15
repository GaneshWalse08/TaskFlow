import type { JobStatus } from '@taskflow/shared';
import { Archive, Ban, Eye, MoreHorizontal, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Confirm } from '@/components/confirm';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useAction } from '@/hooks/use-api';
import { request } from '@/lib/api';

interface ActionableJob {
  id: string;
  name: string;
  status: JobStatus;
  archivedAt: string | null;
}

const REFRESH = ['jobs', 'analytics', 'queues', 'schedules'];

/** What the API will accept for a job in this state. */
const allowed = ({ status, archivedAt }: ActionableJob) => ({
  cancel: ['CREATED', 'SCHEDULED', 'QUEUED', 'RETRYING'].includes(status),
  retry: !archivedAt && ['FAILED', 'TIMED_OUT'].includes(status),
  archive: !archivedAt && ['COMPLETED', 'FAILED', 'TIMED_OUT', 'CANCELLED'].includes(status),
});

function useJobActions(job: ActionableJob) {
  const [confirming, setConfirming] = useState<'cancel' | 'archive' | null>(null);
  const cancel = useAction(() => request(`/jobs/${job.id}/cancel`, { method: 'POST' }), { success: 'Job cancelled', refresh: REFRESH });
  const retry = useAction(() => request(`/jobs/${job.id}/retry`, { method: 'POST' }), { success: 'Job queued again', refresh: REFRESH });
  const archive = useAction(() => request(`/jobs/${job.id}`, { method: 'DELETE' }), { success: 'Job archived', refresh: REFRESH });
  const onOpenChange = (open: boolean) => {
    if (!open) setConfirming(null);
  };
  return {
    can: allowed(job),
    busy: cancel.isPending || retry.isPending || archive.isPending,
    retry: () => retry.mutate(),
    askCancel: () => setConfirming('cancel'),
    askArchive: () => setConfirming('archive'),
    dialogs: (
      <>
        <Confirm open={confirming === 'cancel'} onOpenChange={onOpenChange} title="Cancel this job?" action="Cancel job" onConfirm={() => cancel.mutate()}>
          “{job.name}” will not run. A cancelled job cannot be restarted.
        </Confirm>
        <Confirm open={confirming === 'archive'} onOpenChange={onOpenChange} title="Archive this job?" action="Archive job" onConfirm={() => archive.mutate()}>
          “{job.name}” will leave your job list and cannot be brought back or retried. You can still open it through the Archived filter.
        </Confirm>
      </>
    ),
  };
}

export function JobButtons({ job }: { job: ActionableJob }) {
  const { can, busy, retry, askCancel, askArchive, dialogs } = useJobActions(job);
  return (
    <>
      {can.retry && (
        <Button size="sm" disabled={busy} onClick={retry}>
          <RotateCcw /> Run again
        </Button>
      )}
      {can.cancel && (
        <Button size="sm" variant="outline" disabled={busy} onClick={askCancel}>
          <Ban /> Cancel
        </Button>
      )}
      {can.archive && (
        <Button size="sm" variant="outline" disabled={busy} onClick={askArchive}>
          <Archive /> Archive
        </Button>
      )}
      {dialogs}
    </>
  );
}

export function JobMenu({ job }: { job: ActionableJob }) {
  const { can, busy, retry, askCancel, askArchive, dialogs } = useJobActions(job);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${job.name}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link to={`/jobs/${job.id}`}>
              <Eye /> View
            </Link>
          </DropdownMenuItem>
          {can.retry && (
            <DropdownMenuItem disabled={busy} onSelect={retry}>
              <RotateCcw /> Run again
            </DropdownMenuItem>
          )}
          {can.cancel && (
            <DropdownMenuItem disabled={busy} onSelect={askCancel}>
              <Ban /> Cancel
            </DropdownMenuItem>
          )}
          {can.archive && (
            <DropdownMenuItem disabled={busy} onSelect={askArchive}>
              <Archive /> Archive
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialogs}
    </>
  );
}
