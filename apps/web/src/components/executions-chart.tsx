import { ChartColumn } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis } from 'recharts';
import { formatNumber } from '@/lib/labels';
import type { SeriesPoint, TimeUnit } from '@/lib/types';
import { CHART_MARGIN, ChartFrame, ChartTooltip, GRID, timeAxis, valueAxis } from './chart';
import { Message } from './states';

const SERIES = [
  { key: 'completed', label: 'Completed', color: 'var(--success)' },
  { key: 'failed', label: 'Failed or timed out', color: 'var(--danger)' },
] as const;
const format = (value: number | null) => formatNumber(value ?? 0);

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
  unit: TimeUnit;
  timezone: string;
}

export function ExecutionsChart({ series, ...axis }: ExecutionsChartProps) {
  if (series.every(({ completed, failed }) => completed + failed === 0)) {
    return <Message icon={ChartColumn} title="No attempts finished in this period" />;
  }
  const data = series.map(({ at, completed, failed }) => ({ at, completed, failed }));
  return (
    <ChartFrame series={SERIES} data={data} format={format} label="finished attempts" {...axis}>
      <BarChart data={data} margin={CHART_MARGIN} maxBarSize={24}>
        <CartesianGrid {...GRID} />
        <XAxis {...timeAxis(axis)} />
        <YAxis {...valueAxis(formatNumber)} allowDecimals={false} />
        <Tooltip cursor={{ fill: 'var(--muted)', opacity: 0.6 }} isAnimationActive={false} content={(props) => <ChartTooltip {...props} {...axis} series={SERIES} format={format} />} />
        <Bar dataKey="completed" stackId="attempts" fill="var(--success)" isAnimationActive={false} shape={<Segment position="bottom" />} />
        <Bar dataKey="failed" stackId="attempts" fill="var(--danger)" isAnimationActive={false} shape={<Segment position="top" />} />
      </BarChart>
    </ChartFrame>
  );
}
