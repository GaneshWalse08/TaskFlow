import type { LookupAddress } from 'node:dns';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PrismaClient } from '@taskflow/database';
import { httpHandler } from '../../apps/worker/src/handlers/http.ts';
import { createHandlers } from '../../apps/worker/src/handlers/index.ts';

/** Resolves every hostname to this machine. */
export const loopbackLookup = ((_host: string, _options: object, done: (err: null, all: LookupAddress[]) => void) =>
  done(null, [{ address: '127.0.0.1', family: 4 }])) as never;

/** Standard handlers, except that HTTP jobs may reach a server on this machine. */
export const handlersWithLocalHttp = (prisma: PrismaClient) => ({
  ...createHandlers(prisma),
  HTTP_REQUEST: httpHandler({ lookup: loopbackLookup, isAllowedAddress: () => true }),
});

export async function startHttpServer(respond: (req: IncomingMessage, res: ServerResponse) => void) {
  const requests: { method?: string; idempotencyKey?: string }[] = [];
  const server = createServer((req, res) => {
    requests.push({ method: req.method, idempotencyKey: req.headers['idempotency-key'] as string | undefined });
    respond(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://target.example:${(server.address() as AddressInfo).port}/`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}
