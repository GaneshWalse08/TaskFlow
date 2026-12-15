import { createServer } from 'node:http';
import { httpHandler } from '../../apps/worker/src/handlers/http.js';
import { createHandlers } from '../../apps/worker/src/handlers/index.js';

/** Resolves every hostname to this machine. */
export const loopbackLookup = ((_host, _options, done) =>
  done(null, [{ address: '127.0.0.1', family: 4 }]));

/** Standard handlers, except that HTTP jobs may reach a server on this machine. */
export const handlersWithLocalHttp = (prisma) => ({
  ...createHandlers(prisma),
  HTTP_REQUEST: httpHandler({ lookup: loopbackLookup, isAllowedAddress: () => true }),
});

export async function startHttpServer(respond) {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ method: req.method, idempotencyKey: req.headers['idempotency-key'] });
    respond(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://target.example:${server.address().port}/`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}
