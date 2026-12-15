import type { User, UserRole } from '@taskflow/database';
import type { Request, RequestHandler } from 'express';
import type { AppContext } from '../context.ts';
import { SESSION_COOKIE, verifySession } from '../modules/auth/session.ts';
import { forbidden, unauthorized } from '../utils/errors.ts';

declare module 'express-serve-static-core' {
  interface Request {
    user?: User;
  }
}

/**
 * Loads the user on every request. The extra query means password changes, role
 * changes and deleted accounts take effect immediately.
 */
export function authenticate({ config, prisma }: AppContext): RequestHandler {
  return async (req, _res, next) => {
    const session = verifySession(req.cookies?.[SESSION_COOKIE], config);
    const user = session && (await prisma.user.findUnique({ where: { id: session.userId } }));
    if (!user || user.tokenVersion !== session.tokenVersion) throw unauthorized();
    req.user = user;
    next();
  };
}

export function requireRole(role: UserRole): RequestHandler {
  return (req, _res, next) => {
    if (currentUser(req).role !== role) throw forbidden();
    next();
  };
}

/** The signed-in user. Use only behind `authenticate`. */
export function currentUser(req: Request): User {
  if (!req.user) throw unauthorized();
  return req.user;
}
