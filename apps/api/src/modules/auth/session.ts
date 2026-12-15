import type { CookieOptions, Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { ApiConfig } from '../../config/env.ts';

export const SESSION_COOKIE = 'taskflow_session';
const ISSUER = 'taskflow';

const claimsSchema = z.object({ sub: z.uuid(), tv: z.int(), exp: z.int() });

const cookieOptions = (config: ApiConfig): CookieOptions => ({
  httpOnly: true,
  sameSite: 'strict',
  secure: config.COOKIE_SECURE,
  path: '/',
});

export function startSession(res: Response, user: { id: string; tokenVersion: number }, config: ApiConfig): void {
  const ttlSeconds = config.SESSION_TTL_HOURS * 3600;
  const token = jwt.sign({ tv: user.tokenVersion }, config.JWT_SECRET, {
    algorithm: 'HS256',
    subject: user.id,
    issuer: ISSUER,
    expiresIn: ttlSeconds,
  });
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(config), maxAge: ttlSeconds * 1000 });
}

export function endSession(res: Response, config: ApiConfig): void {
  res.clearCookie(SESSION_COOKIE, cookieOptions(config));
}

export interface Session {
  userId: string;
  tokenVersion: number;
  expiresAt: number;
}

/** Checks the token itself. The caller must still compare tokenVersion with the user's. */
export function verifySession(token: unknown, config: ApiConfig): Session | null {
  if (typeof token !== 'string') return null;
  try {
    const claims = claimsSchema.parse(jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'], issuer: ISSUER }));
    return { userId: claims.sub, tokenVersion: claims.tv, expiresAt: claims.exp * 1000 };
  } catch {
    return null;
  }
}
