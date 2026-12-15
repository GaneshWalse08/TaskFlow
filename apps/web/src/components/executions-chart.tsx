import { ChartColumn, Table2 } from 'lucide-react';
import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatNumber } from '@/lib/labels';
import type { SeriesPoint } from '@/lib/types';
import { Message } from './states';

const SERIES = [
  { key: 'completed', label: 'Completed', color: 'var(--success)' },
  { key: 'failed', label: 'Failed or timed out', color: 'var(--danger)' },
] as const;

const RADIUS = 4;
const GAP = 2;

interface SegmentProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fill?: string;
  payload?: SeriesPoint;
  position: 'bottom' | 'top';
}

/** A stacked segment: only the top of the whole bar is rounded, and a thin gap separates the two. */
function Segment({ x = 0, y = 0, width = 0, height = 0, fill, payload, position }: SegmentProps) {
  if (height <= 0) return null;
  const isTop = position === 'top' || payload?.failed === 0;
  const gap = position === 'top' && payload?.completed ? Math.min(GAP, height / 2) : 0;
  const bottom = y + height - gap;
  const r = isTop ? Math.min(RADIUS, width / 2, bottom - y) : 0;
  return <path fill={fill} d={`M${x},${bottom}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${bottom}Z`} />;
}

interface ExecutionsChartProps {
  series: SeriesPoint[];
  unit: 'hour' | 'day';
  timezone: string;
}

export function ExecutionsChart({ series, unit, timezone }: ExecutionsChartProps) {
  const [asTable, setAsTable] = useState(false);
  const format = (options: Intl.DateTimeFormatOptions) => {
    const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, ...options });
    return (at: string) => formatter.format(new Date(at));
  };
  const tick = format(unit === 'hour' ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' });
  const full = format(unit === 'hour' ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } : { weekday: 'short', day: 'numeric', month: 'short' });

  if (series.every(({ completed, failed }) => completed + failed === 0)) {
    return <Message icon={ChartColumn} title="No attempts finished in this period" />;
  }
  return (
    <div>
      <div className="mb-3 flex items-center gap-4 text-xs text-muted-foreground">
        {SERIES.map(({ key, label, color }) => (
          <span key={key} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px]" style={{ background: color }} aria-hidden />
            {label}
          </span>
        ))}
        <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setAsTable(!asTable)}>
          {asTable ? <ChartColumn /> : <Table2 />} {asTable ? 'Chart' : 'Table'}
        </Button>
      </div>
      {asTable ? (
        <div className="max-h-64 overflow-y-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{unit === 'hour' ? 'Hour from' : 'Day'}</TableHead>
                {SERIES.map(({ key, label }) => (
                  <TableHead key={key} className="text-right">{label}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {series.map((point) => (
                <TableRow key={point.at}>
                  <TableCell>{full(point.at)}</TableCell>
                  {SERIES.map(({ key }) => (
                    <TableCell key={key} className="text-right tabular-nums">{formatNumber(point[key])}</TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={series} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} maxBarSize={24}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="at" tickFormatter={tick} tickLine={false} axisLine={{ stroke: 'var(--border)' }} minTickGap={24} tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }} />
              <YAxis allowDecimals={false} width={44} tickFormatter={formatNumber} tickLine={false} axisLine={false} tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }} />
              <Tooltip cursor={{ fill: 'var(--muted)', opacity: 0.6 }} isAnimationActive={false} content={(props) => <ChartTooltip {...props} format={full} />} />
              <Bar dataKey="completed" stackId="attempts" fill="var(--success)" isAnimationActive={false} shape={<Segment position="bottom" />} />
              <Bar dataKey="failed" stackId="attempts" fill="var(--danger)" isAnimationActive={false} shape={<Segment position="top" />} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

function ChartTooltip({ active, payload, format }: Pick<TooltipContentProps, 'active' | 'payload'> & { format: (at: string) => string }) {
  const point = payload?.[0]?.payload as SeriesPoint | undefined;
  if (!active || !point) return null;
  return (
    <div className="rounded-md border bg-popover px-3 py-2 text-xs shadow-md">
      <p className="mb-1.5 font-medium">{format(point.at)}</p>
      {SERIES.map(({ key, label, color }) => (
        <p key={key} className="flex items-center gap-2">
          <span className="size-2 rounded-[2px]" style={{ background: color }} aria-hidden />
          <span className="text-muted-foreground">{label}</span>
          <span className="ml-auto pl-4 font-medium tabular-nums">{formatNumber(point[key])}</span>
        </p>
      ))}
    </div>
  );
}
