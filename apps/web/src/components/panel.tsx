import { cn } from 'cn';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

export function PageHeader({ title, description, children }: { title: ReactNode; description?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight break-words">{title}</h1>
        {description && <div className="mt-1 text-muted-foreground">{description}</div>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

interface PanelProps {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  /** Set for content that brings its own spacing, such as tables. */
  flush?: boolean;
  children: ReactNode;
}

export function Panel({ title, description, action, className, flush = false, children }: PanelProps) {
  return (
    <section className={cn('flex min-w-0 flex-col rounded-lg border bg-card', className)}>
      {title && (
        <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3">
          <div>
            <h2 className="font-semibold">{title}</h2>
            {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
          </div>
          {action}
        </div>
      )}
      <div className={cn('min-w-0 flex-1', !flush && 'px-5 pb-5', !flush && !title && 'pt-5')}>{children}</div>
    </section>
  );
}

export function PanelLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="text-xs whitespace-nowrap text-info-text hover:underline">
      {children}
    </Link>
  );
}

interface StatTileProps {
  label: string;
  value: string | undefined;
  note?: ReactNode;
  to?: string;
  /** A coloured mark next to the label. The number itself stays neutral. */
  dot?: string;
}

export function StatTile({ label, value, note, to, dot }: StatTileProps) {
  const content = (
    <>
      <span className="flex items-center gap-2 text-xs text-muted-foreground">
        {dot && <span className={cn('size-2 rounded-full', dot)} aria-hidden />}
        {label}
      </span>
      <span className="mt-1.5 block text-2xl font-semibold tracking-tight">
        {value ?? <span className="my-1 block h-6 w-12 animate-pulse rounded bg-muted" />}
      </span>
      {note && <span className="mt-0.5 block text-xs text-muted-foreground">{note}</span>}
    </>
  );
  const style = 'block rounded-lg border bg-card px-4 py-3.5';
  return to ? (
    <Link to={to} className={cn(style, 'transition-colors hover:border-ring/60')}>
      {content}
    </Link>
  ) : (
    <div className={style}>{content}</div>
  );
}

/** Label and value pairs. */
export function Facts({ items, className }: { items: [label: string, value: ReactNode][]; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2', className)}>
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="mt-0.5 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function CodeBlock({ children }: { children: string }) {
  return (
    <pre className="max-h-96 overflow-auto rounded-md border bg-background p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
      {children}
    </pre>
  );
}

export const Json = ({ value }: { value: unknown }) => <CodeBlock>{JSON.stringify(value, null, 2)}</CodeBlock>;
