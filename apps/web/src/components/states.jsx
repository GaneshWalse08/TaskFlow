import { CircleAlert, Inbox, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage } from '@/lib/api';

export function Loading({ rows = 4 }) {
  return (
    <div className="space-y-3 px-5 py-5" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-5 w-full" />
      ))}
    </div>
  );
}

export function Message({ icon: Icon = Inbox, title, detail, action }) {
  return (
    <div className="flex flex-col items-center px-5 py-10 text-center">
      <Icon className="size-6 text-muted-foreground" aria-hidden />
      <p className="mt-3 font-medium">{title}</p>
      {detail && <p className="mt-1 max-w-sm text-muted-foreground">{detail}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorMessage({ error, onRetry }) {
  return (
    <div role="alert">
      <Message
        icon={CircleAlert}
        title="This could not be loaded"
        detail={errorMessage(error)}
        action={
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RotateCw /> Try again
          </Button>
        }
      />
    </div>
  );
}

/**
 * Shows loading, error or content for a query. If a refresh fails while older
 * data is on screen, the data stays and a line above it says so.
 */
export function Loaded({ query, rows, children }) {
  if (query.data === undefined) {
    return query.isError ? <ErrorMessage error={query.error} onRetry={() => void query.refetch()} /> : <Loading rows={rows} />;
  }
  return (
    <>
      {query.isError && (
        <p role="alert" className="mx-5 mb-3 rounded-md bg-warning/12 px-3 py-2 text-xs text-warning-text">
          Showing older data. {errorMessage(query.error)}
        </p>
      )}
      {children(query.data)}
    </>
  );
}
