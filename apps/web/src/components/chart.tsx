import { ChartColumn, Table2 } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { TimeUnit } from '@/lib/types';
import { Message } from './states';

const TICK = { fill: 'var(--muted-foreground)', fontSize: 11 };
export const GRID = { vertical: false, stroke: 'var(--border)' };
export const CHART_MARGIN = { top: 8, right: 8, bottom: 0, left: 0 };

export interface ChartSeries<K extends string = string> {
  key: K;
  label: string;
  color: string;
}

interface TimeAxis {
  unit: TimeUnit;
  timezone: string;
}

/** Short labels for the axis, and full ones for tooltips and tables. */
function timeFormats({ unit, timezone }: TimeAxis) {
  const format = (options: Intl.DateTimeFormatOptions) => {
    const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, ...options });
    return (at: string) => formatter.format(new Date(at));
  };
  return unit === 'day'
    ? { tick: format({ day: 'numeric', month: 'short' }), full: format({ weekday: 'short', day: 'numeric', month: 'short' }) }
    : { tick: format({ hour: '2-digit', minute: '2-digit' }), full: format({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) };
}

export const timeAxis = (axis: TimeAxis) => ({
  dataKey: 'at', tickFormatter: timeFormats(axis).tick, tickLine: false, axisLine: { stroke: 'var(--border)' }, minTickGap: 24, tick: TICK,
});
export const valueAxis = (format: (value: number) => string) => ({
  width: 52, tickFormatter: format, tickLine: false, axisLine: false, tick: TICK,
});

type Row<K extends string> = { at: string } & Record<K, number | null>;

interface ChartFrameProps<K extends string> extends TimeAxis {
  series: readonly ChartSeries<K>[];
  data: Row<K>[];
  format: (value: number | null) => string;
  label: string;
  children: ReactElement;
}

const TIME_HEADING: Record<TimeUnit, string> = { minute: 'Minute', hour: 'Hour from', day: 'Day' };

/** The legend, and a table with the same numbers for anyone who cannot use the chart. */
export function ChartFrame<K extends string>({ series, data, format, label, children, ...axis }: ChartFrameProps<K>) {
  const [asTable, setAsTable] = useState(false);
  const { full } = timeFormats(axis);
  return (
    <div>
      <div className="mb-3 flex items-center gap-4 text-xs text-muted-foreground">
        {series.length > 1 &&
          series.map(({ key, label: name, color }) => (
            <span key={key} className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-[3px]" style={{ background: color }} aria-hidden />
              {name}
            </span>
          ))}
        <Button variant="ghost" size="sm" className="ml-auto" aria-label={`Show ${label} as a ${asTable ? 'chart' : 'table'}`} onClick={() => setAsTable(!asTable)}>
          {asTable ? <ChartColumn /> : <Table2 />} {asTable ? 'Chart' : 'Table'}
        </Button>
      </div>
      {asTable ? (
        <div className="max-h-64 overflow-y-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{TIME_HEADING[axis.unit]}</TableHead>
                {series.map(({ key, label: name }) => (
                  <TableHead key={key} className="text-right">{name}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((row) => (
                <TableRow key={row.at}>
                  <TableCell>{full(row.at)}</TableCell>
                  {series.map(({ key }) => (
                    <TableCell key={key} className="text-right tabular-nums">{format(row[key])}</TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            {children}
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

interface ChartTooltipProps<K extends string> extends Pick<TooltipContentProps, 'active' | 'payload'>, TimeAxis {
  series: readonly ChartSeries<K>[];
  format: (value: number | null) => string;
}

export function ChartTooltip<K extends string>({ active, payload, series, format, ...axis }: ChartTooltipProps<K>) {
  const row = payload?.[0]?.payload as Row<K> | undefined;
  if (!active || !row) return null;
  return (
    <div className="rounded-md border bg-popover px-3 py-2 text-xs shadow-md">
      <p className="mb-1.5 font-medium">{timeFormats(axis).full(row.at)}</p>
      {series.map(({ key, label, color }) => (
        <p key={key} className="flex items-center gap-2">
          <span className="size-2 rounded-[2px]" style={{ background: color }} aria-hidden />
          <span className="text-muted-foreground">{label}</span>
          <span className="ml-auto pl-4 font-medium tabular-nums">{format(row[key])}</span>
        </p>
      ))}
    </div>
  );
}

interface TimeLineChartProps<K extends string> extends TimeAxis {
  /** Names the chart for its table button, such as "queue backlog". */
  label: string;
  series: readonly ChartSeries<K>[];
  data: Row<K>[];
  format: (value: number | null) => string;
  /** Set for shares, where the top of the axis has a meaning. */
  max?: number;
  wholeNumbers?: boolean;
  empty: string;
}

/** Lines over time. A missing value breaks the line, so a gap in the data is visible. */
export function TimeLineChart<K extends string>({ label, series, data, format, max, wholeNumbers = false, empty, ...axis }: TimeLineChartProps<K>) {
  if (data.every((row) => series.every(({ key }) => row[key] === null))) return <Message icon={ChartColumn} title={empty} />;
  const isMissing = (key: K, i: number) => (data[i]?.[key] ?? null) === null;
  /** A point without neighbours has no line to show it, so it is drawn as a dot. */
  const isAlone = (key: K, i: number) => !isMissing(key, i) && isMissing(key, i - 1) && isMissing(key, i + 1);
  return (
    <ChartFrame series={series} data={data} format={format} label={label} {...axis}>
      <LineChart data={data} margin={CHART_MARGIN}>
        <CartesianGrid {...GRID} />
        <XAxis {...timeAxis(axis)} />
        <YAxis {...valueAxis(format)} allowDecimals={!wholeNumbers} domain={[0, max ?? 'auto']} />
        <Tooltip cursor={{ stroke: 'var(--input)' }} isAnimationActive={false} content={(props) => <ChartTooltip {...props} {...axis} series={series} format={format} />} />
        {series.map(({ key, color }) => (
          <Line
            key={key}
            dataKey={key as string}
            stroke={color}
            strokeWidth={2}
            type="linear"
            isAnimationActive={false}
            activeDot={{ r: 4, stroke: 'var(--card)', strokeWidth: 2 }}
            dot={({ cx, cy, index = -1 }: { cx?: number; cy?: number; index?: number }) =>
              isAlone(key, index) ? <circle key={index} cx={cx} cy={cy} r={4} fill={color} /> : <g key={index} />
            }
          />
        ))}
      </LineChart>
    </ChartFrame>
  );
}
