import { Panel } from '@/components/panel';
import { formatNumber, PRIORITY_LABELS } from '@/lib/labels';
import type { QueueInfo, QueueState } from '@/lib/types';

export const QUEUE_LABELS: Record<string, string> = { 'jobs-priority': 'Priority queue', 'jobs-standard': 'Standard queue' };
export const QUEUE_STATE_LABELS: Record<QueueState, string> = {
  waiting: 'Waiting', active: 'Active', delayed: 'Delayed', completed: 'Completed', failed: 'Failed',
};
const DOTS: Record<QueueState, string> = {
  waiting: 'bg-warning', active: 'bg-info', delayed: 'bg-warning', completed: 'bg-success', failed: 'bg-danger',
};

export function QueueCard({ queue }: { queue: QueueInfo }) {
  return (
    <Panel title={QUEUE_LABELS[queue.name] ?? queue.name} description={`Takes ${queue.priorities.map((priority) => PRIORITY_LABELS[priority]).join(' and ')} jobs, in that order`}>
      <dl className="grid grid-cols-3 gap-x-4 gap-y-5 sm:grid-cols-5">
        {(['waiting', 'active', 'delayed', 'completed', 'failed'] as const).map((state) => (
          <div key={state}>
            <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className={`size-1.5 rounded-full ${DOTS[state]}`} aria-hidden />
              {QUEUE_STATE_LABELS[state]}
            </dt>
            <dd className="mt-1 text-xl font-semibold">{formatNumber(queue.counts[state])}</dd>
          </div>
        ))}
      </dl>
      <dl className="mt-5 grid grid-cols-2 gap-4 border-t pt-4 sm:grid-cols-4">
        {queue.priorities.map((priority) => (
          <div key={priority}>
            <dt className="text-xs text-muted-foreground">{PRIORITY_LABELS[priority]} waiting</dt>
            <dd className="mt-0.5">{formatNumber(queue.waitingByPriority[priority] ?? 0)}</dd>
          </div>
        ))}
        <div>
          <dt className="text-xs text-muted-foreground">Last minute</dt>
          <dd className="mt-0.5">{formatNumber(queue.throughput.lastMinute)} done</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Last hour</dt>
          <dd className="mt-0.5">{formatNumber(queue.throughput.lastHour)} done</dd>
        </div>
      </dl>
    </Panel>
  );
}
