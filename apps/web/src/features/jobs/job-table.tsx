import { Repeat } from 'lucide-react';
import { Link } from 'react-router';
import { RelativeTime } from '@/components/relative-time';
import { PriorityLabel, StatusBadge } from '@/components/status';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { jobTypeLabel } from '@/lib/labels';
import type { JobSummary } from '@/lib/types';
import { JobMenu } from './job-actions';

export function JobTable({ jobs }: { jobs: JobSummary[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pl-5">Name</TableHead>
          <TableHead>Type</TableHead>
          <TableHead>Priority</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Scheduled</TableHead>
          <TableHead>Attempts</TableHead>
          <TableHead>Created</TableHead>
          <TableHead className="pr-5">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {jobs.map((job) => (
          <TableRow key={job.id}>
            <TableCell className="max-w-64 pl-5">
              <span className="flex items-center gap-2">
                <Link to={`/jobs/${job.id}`} className="truncate font-medium hover:underline" title={job.name}>
                  {job.name}
                </Link>
                {job.scheduleId && (
                  <Link to={`/schedules/${job.scheduleId}`} title="Created by a schedule" aria-label={`Schedule of ${job.name}`}>
                    <Repeat className="size-3.5 text-muted-foreground" aria-hidden />
                  </Link>
                )}
              </span>
            </TableCell>
            <TableCell className="text-muted-foreground">{jobTypeLabel(job.type)}</TableCell>
            <TableCell>
              <PriorityLabel priority={job.priority} />
            </TableCell>
            <TableCell>
              <StatusBadge status={job.status} />
            </TableCell>
            <TableCell>
              <RelativeTime value={job.scheduledAt ?? job.scheduledFor} />
            </TableCell>
            <TableCell className="tabular-nums">
              {job.attempts} / {job.maxAttempts}
            </TableCell>
            <TableCell>
              <RelativeTime value={job.createdAt} />
            </TableCell>
            <TableCell className="pr-5 text-right">
              <JobMenu job={job} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
