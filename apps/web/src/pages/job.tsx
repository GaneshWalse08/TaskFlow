import { cn } from 'cn';
import { ChevronDown, Download, Repeat } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { CodeBlock, Facts, Json, PageHeader, Panel } from '@/components/panel';
import { Elapsed, RelativeTime } from '@/components/relative-time';
import { Loaded, Message } from '@/components/states';
import { PriorityLabel, StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import { JobButtons } from '@/features/jobs/job-actions';
import { describeRetry } from '@/features/jobs/options-fields';
import { useApi } from '@/hooks/use-api';
import { useDates } from '@/hooks/use-session';
import { formatBytes, jobTypeLabel, sentence } from '@/lib/labels';
import { formatDuration } from '@/lib/time';
import type { Execution, JobDetails, LogLine } from '@/lib/types';

export function JobPage() {
  const { id } = useParams() as { id: string };
  const job = useApi<JobDetails>(`/jobs/${id}`);
  const executions = useApi<Execution[]>(`/jobs/${id}/executions`);
  return (
    <Loaded query={job}>
      {({ data }) => (
        <>
          <PageHeader
            title={data.name}
            description={
              <span className="flex flex-wrap items-center gap-2">
                <StatusBadge status={data.status} />
                {jobTypeLabel(data.type)}
                {data.archivedAt && <span>· Archived</span>}
              </span>
            }
          >
            <JobButtons job={data} />
          </PageHeader>
          <div className="grid items-start gap-5 lg:grid-cols-3">
            <div className="space-y-5 lg:col-span-2">
              <Panel title="Attempts" description="Every time a worker picked up this job. Newest first.">
                <Loaded query={executions}>{({ data: list }) => <Attempts job={data} executions={list} />}</Loaded>
              </Panel>
              <Panel title="Input">
                <Json value={data.payload} />
              </Panel>
            </div>
            <div className="space-y-5">
              <Panel title="Timeline">
                <Timeline job={data} executions={executions.data?.data ?? []} />
              </Panel>
              <Panel title="Settings">
                <Settings job={data} />
              </Panel>
            </div>
          </div>
        </>
      )}
    </Loaded>
  );
}

function Settings({ job }: { job: JobDetails }) {
  return (
    <Facts
      className="sm:grid-cols-1"
      items={[
        ['Priority', <PriorityLabel key="priority" priority={job.priority} />],
        ['Retries', describeRetry(job)],
        ['Timeout per attempt', formatDuration(job.timeoutSeconds * 1000)],
        ...(job.description ? [['Description', job.description] as [string, string]] : []),
        ...(job.scheduleId
          ? [['Created by', (
              <Link key="schedule" to={`/schedules/${job.scheduleId}`} className="inline-flex items-center gap-1.5 text-info-text hover:underline">
                <Repeat className="size-3.5" aria-hidden /> View schedule
              </Link>
            )] as [string, React.ReactNode]]
          : []),
        ['Job ID', <span key="id" className="font-mono text-xs">{job.id}</span>],
        ...(job.traceId ? [['Trace ID', <span key="trace" className="font-mono text-xs">{job.traceId}</span>] as [string, React.ReactNode]] : []),
      ]}
    />
  );
}

/** Built only from recorded times. A moment that was not recorded is not shown. */
function Timeline({ job, executions }: { job: JobDetails; executions: Execution[] }) {
  const { full } = useDates();
  const moments: { at: string; label: string; tone: string }[] = [
    { at: job.createdAt, label: 'Created', tone: 'bg-idle' },
    ...(job.queuedAt ? [{ at: job.queuedAt, label: 'Ready to run', tone: 'bg-warning' }] : []),
    ...executions.flatMap(({ attemptNumber, runNumber, startedAt, completedAt, status }) => {
      const name = `${job.runNumber > 1 ? `Run ${runNumber}, attempt` : 'Attempt'} ${attemptNumber}`;
      const end = status === 'COMPLETED' ? 'bg-success' : status === 'FAILED' || status === 'TIMED_OUT' ? 'bg-danger' : 'bg-warning';
      return [
        { at: startedAt, label: `${name} started`, tone: 'bg-info' },
        ...(completedAt ? [{ at: completedAt, label: `${name} ${sentence(status).toLowerCase()}`, tone: end }] : []),
      ];
    }),
    ...(job.status === 'CANCELLED' ? [{ at: job.updatedAt, label: 'Cancelled', tone: 'bg-idle' }] : []),
    ...(job.archivedAt ? [{ at: job.archivedAt, label: 'Archived', tone: 'bg-idle' }] : []),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return (
    <ol className="relative space-y-4 border-l pl-5">
      {moments.map(({ at, label, tone }, i) => (
        <li key={i} className="relative">
          <span className={cn('absolute top-1.5 -left-[25px] size-2.5 rounded-full ring-4 ring-card', tone)} aria-hidden />
          <p>{label}</p>
          <p className="text-xs text-muted-foreground tabular-nums">{full(at)}</p>
        </li>
      ))}
      {job.status === 'SCHEDULED' && job.scheduledAt && (
        <li className="relative text-muted-foreground">
          <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full border-2 border-warning bg-card ring-4 ring-card" aria-hidden />
          <p>
            Will run <RelativeTime value={job.scheduledAt} />
          </p>
          <p className="text-xs tabular-nums">{full(job.scheduledAt)}</p>
        </li>
      )}
    </ol>
  );
}

function Attempts({ job, executions }: { job: JobDetails; executions: Execution[] }) {
  // The newest attempt starts open. After that the user decides.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  if (executions.length === 0) {
    const waiting: Partial<Record<JobDetails['status'], string>> = {
      CREATED: 'Waiting to enter the queue.',
      QUEUED: 'Waiting for a free worker.',
      SCHEDULED: 'It will start at its scheduled time.',
      CANCELLED: 'The job was cancelled before it started.',
    };
    return <Message title="Not started" detail={waiting[job.status]} />;
  }
  return (
    <ul className="space-y-3">
      {executions.toReversed().map((execution, i) => (
        <Attempt
          key={execution.id}
          execution={execution}
          showRun={job.runNumber > 1}
          open={toggled[execution.id] ?? i === 0}
          onToggle={(open) => setToggled((current) => ({ ...current, [execution.id]: open }))}
        />
      ))}
    </ul>
  );
}

interface AttemptProps {
  execution: Execution;
  showRun: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
}

function Attempt({ execution, showRun, open, onToggle }: AttemptProps) {
  const { artifact, output, errorCode, errorMessage, status, worker } = execution;
  // The file has its own download button.
  const shownOutput = output && Object.fromEntries(Object.entries(output).filter(([key]) => key !== 'artifactId'));
  return (
    <li className="rounded-md border">
      <button type="button" aria-expanded={open} onClick={() => onToggle(!open)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-left">
        <span className="font-medium">
          {showRun && `Run ${execution.runNumber}, `}
          {showRun ? 'attempt' : 'Attempt'} {execution.attemptNumber}
        </span>
        <StatusBadge status={status} />
        <span className="text-muted-foreground tabular-nums">
          {status === 'RUNNING' ? <Elapsed since={execution.startedAt} /> : formatDuration(execution.durationMs)}
        </span>
        <ChevronDown className={cn('ml-auto size-4 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="space-y-5 border-t px-4 py-4">
          {errorCode && (
            <div className="rounded-md bg-danger/10 px-3 py-2.5">
              <p className="font-mono text-xs text-danger-text">{errorCode}</p>
              <p className="mt-1">{errorMessage}</p>
            </div>
          )}
          <Facts
            items={[
              ['Worker', worker?.name ?? 'No longer recorded'],
              ['Execution ID', <span key="id" className="font-mono text-xs">{execution.id}</span>],
              ['Started', <RelativeTime key="started" value={execution.startedAt} />],
              ...(execution.queueWaitMs === null ? [] : [['Waited in queue', formatDuration(execution.queueWaitMs)] as [string, string]]),
              ...(execution.completedAt ? [['Ended', <RelativeTime key="ended" value={execution.completedAt} />] as [string, React.ReactNode]] : []),
            ]}
          />
          {artifact && (
            <Button asChild variant="outline" size="sm">
              <a href={`/api/artifacts/${artifact.id}`} download>
                <Download /> {artifact.fileName} ({formatBytes(artifact.sizeBytes)})
              </a>
            </Button>
          )}
          {shownOutput && Object.keys(shownOutput).length > 0 && (
            <div>
              <h3 className="mb-1.5 text-xs text-muted-foreground">Output</h3>
              <Json value={shownOutput} />
            </div>
          )}
          <Logs execution={execution} />
        </div>
      )}
    </li>
  );
}

function Logs({ execution }: { execution: Execution }) {
  const logs = useApi<LogLine[]>(`/executions/${execution.id}/logs`, {}, { fixed: execution.status !== 'RUNNING' });
  const { timezone } = useDates();
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, timeStyle: 'medium' });
  return (
    <div>
      <h3 className="mb-1.5 text-xs text-muted-foreground">Logs</h3>
      <Loaded query={logs} rows={2}>
        {({ data }) =>
          data.length === 0 ? (
            <p className="text-muted-foreground">This attempt wrote no log lines.</p>
          ) : (
            <CodeBlock>{data.map(({ createdAt, message }) => `${time.format(new Date(createdAt))}  ${message}`).join('\n')}</CodeBlock>
          )
        }
      </Loaded>
    </div>
  );
}
