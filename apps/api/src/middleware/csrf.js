import { forbidden } from '../utils/errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function isAllowedOrigin(origin, host, allowed) {
  if (origin === undefined || allowed.includes(origin)) return true;
  return URL.canParse(origin) && new URL(origin).host === host;
}

/**
 * Second layer behind the SameSite=Strict cookie. Browsers always send Origin on
 * cross-origin writes, so a write from an unknown site is refused. Clients that
 * are not browsers send no Origin and carry no ambient cookies.
 */
export function rejectForeignOrigins(allowed) {
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    if (!isAllowedOrigin(req.headers.origin, req.headers.host, allowed)) throw forbidden('Requests from this origin are not allowed');
    next();
  };
}
