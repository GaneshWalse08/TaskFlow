import { Router } from 'express';

export function systemRoutes({ config }) {
  const router = Router();
  router.get('/system', (_req, res) => {
    res.json({ data: { environment: config.ENVIRONMENT_NAME } });
  });
  return router;
}
