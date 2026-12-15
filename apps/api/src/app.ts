import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { AppContext } from './context.ts';
import { authenticate } from './middleware/authenticate.ts';
import { rejectForeignOrigins } from './middleware/csrf.ts';
import { errorHandler, notFoundHandler } from './middleware/error-handler.ts';
import { rateLimit } from './middleware/rate-limit.ts';
import { analyticsRoutes } from './modules/analytics/analytics.routes.ts';
import { authRoutes } from './modules/auth/auth.routes.ts';
import { docsRoutes } from './modules/docs/docs.routes.ts';
import { errorRoutes } from './modules/errors/errors.routes.ts';
import { executionRoutes } from './modules/executions/executions.routes.ts';
import { fileRoutes } from './modules/files/files.routes.ts';
import { healthRoutes } from './modules/health/health.routes.ts';
import { jobRoutes } from './modules/jobs/jobs.routes.ts';
import { queueRoutes } from './modules/queues/queues.routes.ts';
import { scheduleRoutes } from './modules/schedules/schedules.routes.ts';
import { systemRoutes } from './modules/system/system.routes.ts';
import { workerRoutes } from './modules/workers/workers.routes.ts';

/** Builds the HTTP app without opening a port, so tests can drive it directly. */
export function createApp(ctx: AppContext): Express {
  const { config, logger } = ctx;
  const app = express();
  app.set('trust proxy', config.TRUST_PROXY_HOPS);

  app.use(
    pinoHttp({
      logger,
      genReqId: (_req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      // Also stored on jobs and passed to workers, so one search finds every log line about a job.
      customProps: (req) => ({ traceId: req.id }),
      // Query strings and headers are left out because they can hold user data.
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({ id: req.id, method: req.method, path: req.url.split('?')[0] }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
      autoLogging: { ignore: (req) => req.url?.startsWith('/health') ?? false },
    }),
  );
  app.use(
    helmet({
      // HTTPS is the reverse proxy's job. Forcing it here breaks plain-HTTP local use.
      contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } },
      strictTransportSecurity: config.COOKIE_SECURE,
    }),
  );
  app.use(cors({ origin: config.WEB_ORIGINS, credentials: true }));

  app.use('/health', healthRoutes(ctx));

  app.use('/api', rateLimit(ctx, { name: 'api', limit: config.RATE_LIMIT_API_PER_MINUTE, windowMs: 60_000 }));
  app.use('/api', rejectForeignOrigins(config.WEB_ORIGINS));
  app.use('/api', docsRoutes());
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/auth', authRoutes(ctx));
  // Everything below requires a signed-in user, including routes added later.
  app.use(
    '/api',
    authenticate(ctx),
    systemRoutes(ctx),
    jobRoutes(ctx),
    scheduleRoutes(ctx),
    executionRoutes(ctx),
    fileRoutes(ctx),
    queueRoutes(ctx),
    workerRoutes(ctx),
    analyticsRoutes(ctx),
    errorRoutes(ctx),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
