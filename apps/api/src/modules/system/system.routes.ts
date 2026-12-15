import { Router } from 'express';
import type { AppContext } from '../../context.ts';

export function systemRoutes({ config }: AppContext): Router {
  const router = Router();
  router.get('/system', (_req, res) => {
    res.json({ data: { environment: config.ENVIRONMENT_NAME } });
  });
  return router;
}
