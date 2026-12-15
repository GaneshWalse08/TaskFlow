import type { Server as HttpServer } from 'node:http';
import { subscribeToEvents, type PlatformEvent } from '@taskflow/queue';
import type { ServerToClientEvents } from '@taskflow/shared';
import cookieParser from 'cookie-parser';
import type { Request } from 'express';
import { Server } from 'socket.io';
import type { AppContext } from '../context.ts';
import { isAllowedOrigin } from '../middleware/csrf.ts';
import { SESSION_COOKIE, verifySession } from '../modules/auth/session.ts';

const QUEUE_EVENT_INTERVAL_MS = 1000;
const MAX_CONNECTIONS_PER_USER = 20;
/** The longest delay setTimeout supports. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

const userRoom = (userId: string) => `user:${userId}`;

/**
 * Forwards platform events to browsers. Pages only listen; every action goes
 * through the REST API, so nothing a browser sends here is processed.
 *
 * Each API process receives all events from Redis and forwards them to its own
 * connections. With WebSocket as the only transport, a browser stays on one
 * process, so neither sticky sessions nor a Socket.IO adapter is needed.
 */
export function startRealtime(httpServer: HttpServer, { config, prisma, redis, logger }: AppContext) {
  const io = new Server<Record<string, never>, ServerToClientEvents, Record<string, never>, { userId: string; expiresAt: number }>(httpServer, {
    transports: ['websocket'],
    serveClient: false,
    maxHttpBufferSize: 1000,
    // Browsers do not apply same-origin rules to WebSockets, so it is checked here.
    allowRequest: (req, done) => done(null, isAllowedOrigin(req.headers.origin, req.headers.host, config.WEB_ORIGINS)),
  });

  io.engine.use(cookieParser());

  let receivingEvents = false;
  let queueTimer: NodeJS.Timeout | undefined;

  io.use((socket, next) => {
    void (async () => {
      // Better refused than connected and silent: the page then falls back to polling.
      if (!receivingEvents) throw new Error('UNAVAILABLE');
      const session = verifySession((socket.request as Request).cookies?.[SESSION_COOKIE], config);
      const user = session && (await prisma.user.findUnique({ where: { id: session.userId }, select: { tokenVersion: true } }));
      if (!user || user.tokenVersion !== session.tokenVersion) throw new Error('UNAUTHORIZED');
      if ((io.sockets.adapter.rooms.get(userRoom(session.userId))?.size ?? 0) >= MAX_CONNECTIONS_PER_USER) {
        throw new Error('TOO_MANY_CONNECTIONS');
      }
      socket.data = { userId: session.userId, expiresAt: session.expiresAt };
    })().then(
      () => next(),
      (err: unknown) => {
        const known = err instanceof Error && ['UNAVAILABLE', 'UNAUTHORIZED', 'TOO_MANY_CONNECTIONS'].includes(err.message);
        if (!known) logger.error({ err }, 'Live connection could not be checked');
        next(known ? err : new Error('UNAVAILABLE'));
      },
    );
  });

  io.on('connection', (socket) => {
    void socket.join(userRoom(socket.data.userId));
    const expiry = setTimeout(() => socket.disconnect(true), Math.min(socket.data.expiresAt - Date.now(), MAX_TIMEOUT_MS));
    socket.on('disconnect', () => clearTimeout(expiry));
  });

  /** Every job change moves the queue counts, so these are combined. */
  function queuesChanged() {
    queueTimer ??= setTimeout(() => {
      queueTimer = undefined;
      io.emit('queues');
    }, QUEUE_EVENT_INTERVAL_MS);
  }

  function forward(message: PlatformEvent) {
    switch (message.kind) {
      case 'job':
        io.to(userRoom(message.userId)).emit('job', message.event);
        return queuesChanged();
      case 'schedule':
        return io.to(userRoom(message.userId)).emit('schedule', message.event);
      case 'worker':
        return io.emit('worker', message.event);
      case 'sessions-ended':
        return io.in(userRoom(message.userId)).disconnectSockets(true);
    }
  }

  const unsubscribe = subscribeToEvents(
    redis,
    logger,
    {
      onEvent: forward,
      onConnectionChange(connected) {
        receivingEvents = connected;
        // Events, possibly including a revoked session, are being missed. Pages
        // reconnect when they can, which signs them in again and reloads their data.
        if (!connected) io.disconnectSockets(true);
      },
    },
    { prefix: config.QUEUE_PREFIX },
  );

  return {
    /** Also closes the HTTP server, once requests in progress finish. */
    async stop(): Promise<void> {
      clearTimeout(queueTimer);
      unsubscribe();
      await io.close();
    },
  };
}
