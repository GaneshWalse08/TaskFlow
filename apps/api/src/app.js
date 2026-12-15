import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { authenticate } from './middleware/authenticate.js';
import { rejectForeignOrigins } from './middleware/csrf.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { rateLimit } from './middleware/rate-limit.js';
import { analyticsRoutes } from './modules/analytics/analytics.routes.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { docsRoutes } from './modules/docs/docs.routes.js';
import { errorRoutes } from './modules/errors/errors.routes.js';
import { executionRoutes } from './modules/executions/executions.routes.js';
import { fileRoutes } from './modules/files/files.routes.js';
import { healthRoutes } from './modules/health/health.routes.js';
import { jobRoutes } from './modules/jobs/jobs.routes.js';
import { queueRoutes } from './modules/queues/queues.routes.js';
import { scheduleRoutes } from './modules/schedules/schedules.routes.js';
import { systemRoutes } from './modules/system/system.routes.js';
import { workerRoutes } from './modules/workers/workers.routes.js';

/** Builds the HTTP app without opening a port, so tests can drive it directly. */
export function createApp(ctx) {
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
        req: (req) => ({ id: req.id, method: req.method, path: req.url.split('?')[0] }),
        res: (res) => ({ statusCode: res.statusCode }),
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
