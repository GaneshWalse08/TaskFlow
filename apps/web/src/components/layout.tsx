import { cn } from 'cn';
import {
  Bell, Bug, CalendarClock, ChartColumn, CircleUser, Cpu, History, Layers, LayoutDashboard, ListChecks, LogOut, Menu, PlusCircle, Settings, Workflow,
} from 'lucide-react';
import { Suspense, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router';
import { toast } from 'sonner';
import { Loading, Message } from '@/components/states';
import { StatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useApi } from '@/hooks/use-api';
import { useLiveStatus, type LiveStatus } from '@/hooks/use-live';
import { useNotifications } from '@/hooks/use-notifications';
import { useSessionControl, useUser } from '@/hooks/use-session';
import { errorMessage } from '@/lib/api';
import { RelativeTime } from './relative-time';

const NAVIGATION = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/jobs', label: 'Jobs', icon: ListChecks },
  { to: '/jobs/new', label: 'Create job', icon: PlusCircle },
  { to: '/schedules', label: 'Schedules', icon: CalendarClock },
  { to: '/workers', label: 'Workers', icon: Cpu },
  { to: '/queues', label: 'Queues', icon: Layers },
  { to: '/history', label: 'Execution history', icon: History },
  { to: '/analytics', label: 'Analytics', icon: ChartColumn },
  { to: '/errors', label: 'Errors', icon: Bug, adminOnly: true },
  { to: '/settings', label: 'Settings', icon: Settings },
];

function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2.5 text-base font-semibold tracking-tight">
      <span className="grid size-7 place-items-center rounded-md bg-primary">
        <Workflow className="size-4 text-primary-foreground" aria-hidden />
      </span>
      TaskFlow
    </Link>
  );
}

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const { role } = useUser();
  return (
    <nav aria-label="Main" className="space-y-0.5 px-3">
      {NAVIGATION.filter(({ adminOnly }) => !adminOnly || role === 'ADMIN').map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          // "Jobs" would otherwise also be marked on "Create job".
          end={to === '/' || to === '/jobs'}
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              'flex items-center gap-3 rounded-md px-3 py-2 transition-colors',
              isActive ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
            )
          }
        >
          <Icon className="size-4" aria-hidden />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

const LIVE: Record<LiveStatus, { label: string; dot: string; detail: string }> = {
  live: { label: 'Live', dot: 'bg-success', detail: 'Changes appear as they happen.' },
  connecting: { label: 'Connecting', dot: 'bg-warning', detail: 'Opening the live connection.' },
  polling: { label: 'Polling', dot: 'bg-warning', detail: 'The live connection is down. Pages refresh every 5 seconds until it returns.' },
};

function LiveIndicator() {
  const { label, dot, detail } = LIVE[useLiveStatus()];
  return (
    <Tooltip>
      <TooltipTrigger className="flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs text-muted-foreground">
        <span className={cn('size-2 rounded-full', dot)} aria-hidden />
        <span role="status">{label}</span>
      </TooltipTrigger>
      <TooltipContent>{detail}</TooltipContent>
    </Tooltip>
  );
}

function Environment() {
  const { data } = useApi<{ environment: string }>('/system', {}, { fixed: true });
  if (!data) return null;
  return <span className="hidden rounded-full border px-2.5 py-1 text-xs text-muted-foreground sm:block">{data.data.environment}</span>;
}

function Notifications() {
  const user = useUser();
  const { items, unread, markRead, clear } = useNotifications(user.id);
  const [open, setOpen] = useState(false);
  const changeOpen = (next: boolean) => {
    setOpen(next);
    // Marked when closing, so new items stay highlighted while being read.
    if (!next) markRead();
  };
  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={unread > 0 ? `Notifications, ${unread} new` : 'Notifications'}>
          <Bell />
          {unread > 0 && (
            <span className="absolute top-0.5 right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-semibold text-white">
              {unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between border-b px-4 py-2.5">
          <span className="font-semibold">Notifications</span>
          {items.length > 0 && (
            <Button variant="ghost" size="sm" onClick={clear}>
              Clear
            </Button>
          )}
        </div>
        {items.length === 0 ? (
          <Message icon={Bell} title="Nothing yet" detail="Jobs that finish while TaskFlow is open appear here. Choose which ones in Settings." />
        ) : (
          <ul className="max-h-80 divide-y overflow-y-auto">
            {items.map((item) => (
              <li key={`${item.jobId}${item.at}`}>
                <Link to={`/jobs/${item.jobId}`} onClick={() => changeOpen(false)} className="block px-4 py-2.5 hover:bg-accent">
                  <span className="block truncate">{item.name}</span>
                  <span className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                    <StatusBadge status={item.status} />
                    <RelativeTime value={item.at} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

function Account() {
  const user = useUser();
  const session = useSessionControl();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label="Account">
          <CircleUser />
          <span className="hidden max-w-32 truncate md:block">{user.name}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>
          <span className="block truncate">{user.name}</span>
          <span className="block truncate text-xs font-normal text-muted-foreground">{user.email}</span>
          {user.role === 'ADMIN' && <span className="text-xs font-normal text-muted-foreground">Administrator</span>}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/settings">
            <Settings /> Settings
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void session.end().catch((err: unknown) => toast.error(errorMessage(err)))}>
          <LogOut /> Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Layout() {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div className="min-h-svh lg:pl-60">
      <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2">
        Skip to content
      </a>
      <aside className="fixed inset-y-0 left-0 hidden w-60 border-r bg-card/60 lg:block">
        <div className="flex h-14 items-center px-6">
          <Logo />
        </div>
        <div className="pt-3">
          <Navigation />
        </div>
      </aside>

      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/95 px-4 sm:px-6">
        <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu">
              <Menu />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="w-64">
            <SheetTitle className="px-6 pt-4">
              <Logo />
            </SheetTitle>
            <SheetDescription className="sr-only">Pages</SheetDescription>
            <Navigation onNavigate={() => setMenuOpen(false)} />
          </SheetContent>
        </Sheet>
        <Environment />
        <LiveIndicator />
        <div className="ml-auto flex items-center gap-1">
          <Notifications />
          <Account />
        </div>
      </header>

      <main id="content" className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <Suspense fallback={<Loading />}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}
