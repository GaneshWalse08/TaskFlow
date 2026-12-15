import './lib/zod-setup';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { Toaster } from 'sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SESSION_KEY } from '@/hooks/use-session';
import { ApiError } from '@/lib/api';
import { router } from './router';
import './index.css';

const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (err) => {
      // The session ended, so every page should lead to sign-in.
      if (err instanceof ApiError && err.status === 401) void queryClient.invalidateQueries({ queryKey: SESSION_KEY });
    },
  }),
  defaultOptions: {
    queries: {
      // Repeating a request the server refused would give the same answer.
      retry: (failures, err) => failures < 2 && !(err instanceof ApiError && err.status >= 400 && err.status < 500),
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} />
        <Toaster theme="dark" position="bottom-right" richColors closeButton visibleToasts={3} />
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>,
);
