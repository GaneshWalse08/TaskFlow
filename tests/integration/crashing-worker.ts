// A real worker process for crash tests. With CRASH_AFTER_EMAIL set, it dies at the
// worst moment: after the provider accepted the email, before that is recorded.
import { createLogger } from '@taskflow/shared/node';
import { loadWorkerConfig } from '../../apps/worker/src/config/env.ts';
import { emailHandler, simulatedEmailProvider } from '../../apps/worker/src/handlers/email.ts';
import { WorkerRuntime } from '../../apps/worker/src/runtime.ts';
import { handlersWithLocalHttp } from './fixtures.ts';

const runtime = new WorkerRuntime(loadWorkerConfig(), createLogger({ service: 'worker' }), {
  handlers: (prisma) => {
    const handlers = handlersWithLocalHttp(prisma);
    if (!process.env.CRASH_AFTER_EMAIL) return handlers;
    const provider = simulatedEmailProvider(prisma);
    return {
      ...handlers,
      EMAIL_SIMULATION: emailHandler({
        async send(message, key) {
          await provider.send(message, key);
          process.kill(process.pid, 'SIGKILL');
          return new Promise(() => undefined);
        },
      }),
    };
  },
});
await runtime.start();
