import { Pause, Pencil, Play, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Confirm } from '@/components/confirm';
import { Button } from '@/components/ui/button';
import { useAction } from '@/hooks/use-api';
import { request } from '@/lib/api';
import type { Schedule } from '@/lib/types';

/** Buttons for one schedule. In a table they show only icons. */
export function ScheduleButtons({ schedule, compact = false }: { schedule: Schedule; compact?: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const navigate = useNavigate();
  const path = `/schedules/${schedule.id}`;
  const refresh = ['schedules'];
  const pause = useAction(() => request(`${path}/pause`, { method: 'POST' }), { success: 'Schedule paused', refresh });
  const resume = useAction(() => request(`${path}/resume`, { method: 'POST' }), { success: 'Schedule resumed', refresh });
  const remove = useAction(
    async () => {
      await request(path, { method: 'DELETE' });
      await navigate('/schedules');
    },
    { success: 'Schedule deleted', refresh: ['schedules', 'jobs'] },
  );
  const busy = pause.isPending || resume.isPending || remove.isPending;
  const style = compact ? ({ variant: 'ghost', size: 'icon', className: 'size-8' } as const) : ({ variant: 'outline', size: 'sm' } as const);
  const label = (text: string) => (compact ? <span className="sr-only">{`${text} ${schedule.name}`}</span> : text);
  return (
    <span className={compact ? 'inline-flex justify-end' : 'contents'}>
      {schedule.isActive ? (
        <Button {...style} disabled={busy} onClick={() => pause.mutate()} title="Pause">
          <Pause /> {label('Pause')}
        </Button>
      ) : (
        <Button {...style} disabled={busy} onClick={() => resume.mutate()} title="Resume">
          <Play /> {label('Resume')}
        </Button>
      )}
      <Button {...style} asChild title="Edit">
        <Link to={`${path}/edit`}>
          <Pencil /> {label('Edit')}
        </Link>
      </Button>
      <Button {...style} disabled={busy} onClick={() => setConfirming(true)} title="Delete">
        <Trash2 /> {label('Delete')}
      </Button>
      <Confirm open={confirming} onOpenChange={setConfirming} title="Delete this schedule?" action="Delete schedule" onConfirm={() => remove.mutate()}>
        “{schedule.name}” will stop for good. Jobs it already created stay in your history.
      </Confirm>
    </span>
  );
}
