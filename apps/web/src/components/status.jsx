import { cn } from 'cn';
import { PRIORITY_LABELS, sentence } from '@/lib/labels';

/** Green succeeded, red failed, amber waiting, blue running, grey inactive. */
const TONES = {
  CREATED: 'warning',
  SCHEDULED: 'warning',
  QUEUED: 'warning',
  RETRYING: 'warning',
  RUNNING: 'info',
  COMPLETED: 'success',
  FAILED: 'danger',
  TIMED_OUT: 'danger',
  CANCELLED: 'idle',
  STALLED: 'warning',
  INTERRUPTED: 'warning',
  STARTING: 'info',
  IDLE: 'success',
  PROCESSING: 'info',
  STOPPING: 'warning',
  UNHEALTHY: 'warning',
  OFFLINE: 'idle',
};

const TEXT = {
  success: 'bg-success/12 text-success-text',
  danger: 'bg-danger/15 text-danger-text',
  warning: 'bg-warning/12 text-warning-text',
  info: 'bg-info/15 text-info-text',
  idle: 'bg-idle/15 text-muted-foreground',
};
const DOT = {
  success: 'bg-success',
  danger: 'bg-danger',
  warning: 'bg-warning',
  info: 'bg-info',
  idle: 'bg-idle',
};

export function StatusBadge({ status, label }) {
  const tone = TONES[status];
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', TEXT[tone])}>
      <span className={cn('size-1.5 rounded-full', DOT[tone])} aria-hidden />
      {label ?? sentence(status)}
    </span>
  );
}

export function PriorityLabel({ priority }) {
  const important = priority === 'CRITICAL' || priority === 'HIGH';
  return <span className={cn('whitespace-nowrap', important ? 'font-medium' : 'text-muted-foreground')}>{PRIORITY_LABELS[priority]}</span>;
}
