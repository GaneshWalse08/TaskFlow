import { SESSION_COOKIE, verifySession } from '../modules/auth/session.js';
import { forbidden, unauthorized } from '../utils/errors.js';

/**
 * Loads the user on every request. The extra query means password changes, role
 * changes and deleted accounts take effect immediately.
 */
export function authenticate({ config, prisma }) {
  return async (req, _res, next) => {
    const session = verifySession(req.cookies?.[SESSION_COOKIE], config);
    const user = session && (await prisma.user.findUnique({ where: { id: session.userId } }));
    if (!user || user.tokenVersion !== session.tokenVersion) throw unauthorized();
    req.user = user;
    next();
  };
}

export function requireRole(role) {
  return (req, _res, next) => {
    if (currentUser(req).role !== role) throw forbidden();
    next();
  };
}

/** The signed-in user. Use only behind `authenticate`. */
export function currentUser(req) {
  if (!req.user) throw unauthorized();
  return req.user;
}
