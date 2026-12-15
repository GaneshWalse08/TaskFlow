import { changePasswordSchema, loginSchema, registerSchema, updateProfileSchema } from '@taskflow/validation';
import { Router } from 'express';
import type { AppContext } from '../../context.ts';
import { authenticate, currentUser } from '../../middleware/authenticate.ts';
import { rateLimit } from '../../middleware/rate-limit.ts';
import { validate } from '../../utils/validate.ts';
import { createAuthService, toPublicUser } from './auth.service.ts';
import { endSession, startSession } from './session.ts';

export function authRoutes(ctx: AppContext): Router {
  const { config } = ctx;
  const service = createAuthService(ctx);
  const router = Router();
  const requireUser = authenticate(ctx);
  // Shared by every route that accepts a password, to slow down guessing.
  const passwordLimit = rateLimit(ctx, {
    name: 'auth',
    limit: config.RATE_LIMIT_AUTH_PER_15_MIN,
    windowMs: 15 * 60_000,
  });

  router.post('/register', passwordLimit, async (req, res) => {
    const user = await service.register(validate(registerSchema, req.body));
    startSession(res, user, config);
    res.status(201).json({ data: toPublicUser(user) });
  });

  router.post('/login', passwordLimit, async (req, res) => {
    const user = await service.login(validate(loginSchema, req.body));
    startSession(res, user, config);
    res.json({ data: toPublicUser(user) });
  });

  router.post('/logout', (_req, res) => {
    endSession(res, config);
    res.status(204).end();
  });

  router.get('/me', requireUser, (req, res) => {
    res.json({ data: toPublicUser(currentUser(req)) });
  });

  router.patch('/me', requireUser, async (req, res) => {
    const user = await service.updateProfile(currentUser(req).id, validate(updateProfileSchema, req.body));
    res.json({ data: toPublicUser(user) });
  });

  router.post('/change-password', passwordLimit, requireUser, async (req, res) => {
    const { currentPassword, newPassword } = validate(changePasswordSchema, req.body);
    const user = await service.changePassword(currentUser(req), currentPassword, newPassword);
    // Other sessions end; this one continues with a fresh token.
    startSession(res, user, config);
    res.json({ data: toPublicUser(user) });
    // Live connections were authorised by the old token. This page reconnects with its new one.
    ctx.events.publish({ kind: 'sessions-ended', userId: user.id });
  });

  return router;
}
