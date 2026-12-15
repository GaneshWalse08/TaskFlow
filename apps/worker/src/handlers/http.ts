import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIPv6, type LookupFunction } from 'node:net';
import type { HttpPayload } from '@taskflow/validation';
import { JobError, PermanentError } from '../engine/errors.ts';
import type { JobHandler, JobResult } from '../engine/types.ts';

const MAX_RESPONSE_BYTES = 1_048_576;
const PREVIEW_CHARS = 2000;
/** Statuses that usually clear up by themselves. */
const TEMPORARY_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);
const SAFE_METHODS = new Set(['GET', 'HEAD']);

const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
const publicIPv6 = new BlockList();
publicIPv6.addSubnet('2000::', 3, 'ipv6');
// Inside the public range, but these can lead back to IPv4 addresses or are reserved.
for (const [network, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

export function isPublicAddress(address: string): boolean {
  if (isIPv6(address)) return publicIPv6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
  return !blocked.check(address, 'ipv4');
}

interface HttpHandlerOptions {
  isAllowedAddress?: (address: string) => boolean;
  lookup?: typeof dnsLookup;
}

/**
 * Checks addresses as part of connecting, so the address checked is the address
 * used. Checking beforehand would let the hostname change in between.
 */
function guardedLookup({ isAllowedAddress = isPublicAddress, lookup = dnsLookup }: HttpHandlerOptions): LookupFunction {
  return (hostname, options, callback) => {
    lookup(hostname, { ...options, all: true }, (err, addresses: LookupAddress[]) => {
      if (err) return callback(err, '');
      const first = addresses[0];
      if (!first || !addresses.every(({ address }) => isAllowedAddress(address))) {
        return callback(new PermanentError('ADDRESS_NOT_ALLOWED', 'The URL points to a private or reserved address'), '');
      }
      if (options.all) callback(null, addresses);
      else callback(null, first.address, first.family);
    });
  };
}

interface Exchange {
  status: number;
  headers: IncomingMessage['headers'];
  body: Buffer;
  truncated: boolean;
}

/** `sent` tells whether the server may have received the request when it failed. */
class RequestFailure extends Error {
  readonly sent: boolean;
  constructor(sent: boolean, options: ErrorOptions) {
    super('Request failed', options);
    this.sent = sent;
  }
}

function exchange(payload: HttpPayload, idempotencyKey: string, lookup: LookupFunction, signal: AbortSignal): Promise<Exchange> {
  return new Promise((resolve, reject) => {
    const url = new URL(payload.url);
    let sent = false;
    const fail = (cause: unknown) => reject(new RequestFailure(sent, { cause }));
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
      method: payload.method,
      headers: {
        'User-Agent': 'TaskFlow/1.0',
        ...payload.headers,
        ...(payload.body === undefined ? {} : { 'Content-Length': Buffer.byteLength(payload.body) }),
        ...(SAFE_METHODS.has(payload.method) ? {} : { 'Idempotency-Key': idempotencyKey }),
      },
      lookup,
      signal,
      // A fresh connection each time, so every request goes through the address check.
      agent: false,
    });
    req.on('socket', (socket) => {
      socket.once(url.protocol === 'https:' ? 'secureConnect' : 'connect', () => {
        sent = true;
      });
    });
    req.on('error', fail);
    req.on('response', (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      const finish = (truncated: boolean) =>
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks), truncated });
      res.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) {
          finish(true);
          res.destroy();
        }
      });
      res.on('end', () => finish(false));
      res.on('error', fail);
    });
    req.end(payload.body);
  });
}

function describe({ status, headers, body, truncated }: Exchange): JobResult['output'] {
  const text = body.subarray(0, PREVIEW_CHARS * 4).toString('utf8').slice(0, PREVIEW_CHARS);
  return {
    statusCode: status,
    contentType: headers['content-type'] ?? null,
    bytesReceived: body.length,
    truncated,
    // PostgreSQL cannot store NUL characters or broken surrogates.
    bodyPreview: text.replaceAll('\0', '').toWellFormed(),
  };
}

/**
 * GET and HEAD are repeated freely. Other methods may change something, so once
 * such a request might have reached the server it is not repeated automatically
 * unless the user opted in with `retryUnsafe`.
 */
export function httpHandler(options: HttpHandlerOptions = {}): JobHandler<HttpPayload> {
  const lookup = guardedLookup(options);
  return {
    async execute(payload, ctx) {
      const mayRepeat = SAFE_METHODS.has(payload.method) || payload.retryUnsafe;
      // Per run: starting a manual retry is the user's decision to send it again.
      const key = `${ctx.jobId}:${ctx.runNumber}:http`;
      if (!mayRepeat) {
        const previous = await ctx.sideEffects.begin(key);
        if (previous.state === 'completed') return { output: previous.result as JobResult['output'] };
        if (previous.state === 'unknown') {
          throw new PermanentError(
            'OUTCOME_UNKNOWN',
            `An earlier attempt may have completed this ${payload.method} request, so it was not repeated. Check the target, then retry manually if needed.`,
          );
        }
      }

      let response: Exchange;
      try {
        // Receivers that support the header can also recognise repeats across runs.
        response = await exchange(payload, ctx.jobId, lookup, ctx.signal);
      } catch (err) {
        const { sent, cause } = err as RequestFailure;
        if (!mayRepeat && !sent) await ctx.sideEffects.forget(key);
        if (cause instanceof PermanentError) throw cause;
        const reason = (cause as NodeJS.ErrnoException)?.code ?? 'connection error';
        if (sent && !mayRepeat) {
          throw new PermanentError('OUTCOME_UNKNOWN', `The connection failed (${reason}) after the ${payload.method} request was sent`);
        }
        throw new JobError('REQUEST_FAILED', `The request failed: ${reason}`);
      }

      await ctx.log(`${payload.method} returned ${response.status}`);
      if (response.status >= 200 && response.status < 300) {
        const output = describe(response);
        if (!mayRepeat) await ctx.sideEffects.complete(key, output);
        return { output };
      }
      const message = `The server responded with status ${response.status}`;
      if (response.status >= 300 && response.status < 400) {
        throw new PermanentError('REDIRECT_NOT_FOLLOWED', `${message}. Redirects are not followed; use the final URL.`);
      }
      if (mayRepeat && TEMPORARY_STATUSES.has(response.status)) throw new JobError('HTTP_ERROR', message);
      throw new PermanentError('HTTP_ERROR', message);
    },
  };
}
