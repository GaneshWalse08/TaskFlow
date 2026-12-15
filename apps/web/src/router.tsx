import { CircleAlert } from 'lucide-react';
import { lazy } from 'react';
import { createBrowserRouter, Link, Navigate, Outlet, useLocation } from 'react-router';
import { Layout } from '@/components/layout';
import { LiveProvider } from '@/components/live-provider';
import { ErrorMessage, Loading, Message } from '@/components/states';
import { Button } from '@/components/ui/button';
import { useSession, UserContext } from '@/hooks/use-session';
import { CreateJobPage } from '@/pages/create-job';
import { ErrorsPage } from '@/pages/errors';
import { HistoryPage } from '@/pages/history';
import { JobPage } from '@/pages/job';
import { JobsPage } from '@/pages/jobs';
import { QueuesPage } from '@/pages/queues';
import { EditSchedulePage } from '@/pages/schedule-edit';
import { SchedulePage } from '@/pages/schedule';
import { SchedulesPage } from '@/pages/schedules';
import { SettingsPage } from '@/pages/settings';
import { SignInPage } from '@/pages/sign-in';
import { WorkersPage } from '@/pages/workers';

// These load the charting library, which nothing else needs.
const OverviewPage = lazy(() => import('@/pages/overview'));
const AnalyticsPage = lazy(() => import('@/pages/analytics'));

function RequireUser() {
  const session = useSession();
  const location = useLocation();
  if (session.data) {
    return (
      <UserContext.Provider value={session.data}>
        <LiveProvider>
          <Outlet />
        </LiveProvider>
      </UserContext.Provider>
    );
  }
  if (session.isError) return <ErrorMessage error={session.error} onRetry={() => void session.refetch()} />;
  if (session.isPending) return <Loading />;
  return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
}

/** Sends people who are already signed in back to where they were going. */
function SignedOutOnly() {
  const session = useSession();
  const from = (useLocation().state as { from?: string } | null)?.from;
  if (session.isPending) return <Loading />;
  return session.data ? <Navigate to={from ?? '/'} replace /> : <Outlet />;
}

const NotFound = () => (
  <Message
    title="Page not found"
    detail="The address may be wrong, or the item may have been deleted."
    action={
      <Button asChild variant="outline">
        <Link to="/">Go to overview</Link>
      </Button>
    }
  />
);

const Crashed = () => (
  <Message
    icon={CircleAlert}
    title="This page stopped working"
    detail="Your jobs are not affected."
    action={<Button onClick={() => window.location.reload()}>Reload</Button>}
  />
);

export const router = createBrowserRouter([
  {
    errorElement: <Crashed />,
    children: [
      {
        element: <SignedOutOnly />,
        children: [
          { path: '/login', element: <SignInPage key="login" mode="login" /> },
          { path: '/register', element: <SignInPage key="register" mode="register" /> },
        ],
      },
      {
        element: <RequireUser />,
        children: [
          {
            element: <Layout />,
            children: [
              {
                // Keeps the menu usable if one page fails.
                errorElement: <Crashed />,
                children: [
                  { path: '/', element: <OverviewPage /> },
                  { path: '/jobs', element: <JobsPage /> },
                  { path: '/jobs/new', element: <CreateJobPage /> },
                  { path: '/jobs/:id', element: <JobPage /> },
                  { path: '/schedules', element: <SchedulesPage /> },
                  { path: '/schedules/:id', element: <SchedulePage /> },
                  { path: '/schedules/:id/edit', element: <EditSchedulePage /> },
                  { path: '/workers', element: <WorkersPage /> },
                  { path: '/queues', element: <QueuesPage /> },
                  { path: '/history', element: <HistoryPage /> },
                  { path: '/analytics', element: <AnalyticsPage /> },
                  { path: '/errors', element: <ErrorsPage /> },
                  { path: '/settings', element: <SettingsPage /> },
                  { path: '*', element: <NotFound /> },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
]);
