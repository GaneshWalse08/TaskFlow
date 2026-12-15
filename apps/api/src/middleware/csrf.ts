import type { RequestHandler } from 'express';
import { forbidden } from '../utils/errors.ts';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Second layer behind the SameSite=Strict cookie. Browsers always send Origin on
 * cross-origin writes, so a write from an unknown site is refused. Clients that
 * are not browsers send no Origin and carry no ambient cookies.
 */
export function rejectForeignOrigins(allowed: readonly string[]): RequestHandler {
  return (req, _res, next) => {
    const origin = req.headers.origin;
    if (SAFE_METHODS.has(req.method) || origin === undefined || allowed.includes(origin)) return next();
    const sameHost = URL.canParse(origin) && new URL(origin).host === req.headers.host;
    if (!sameHost) throw forbidden('Requests from this origin are not allowed');
    next();
  };
}
