import type { PrismaClient } from '@taskflow/database';
import type { EmailPayload } from '@taskflow/validation';
import type { JobHandler } from '../engine/types.ts';

/** The contract of a real email provider that supports idempotency keys. */
export interface EmailProvider {
  send(message: EmailPayload, idempotencyKey: string): Promise<{ messageId: string }>;
}

/** Records emails instead of sending them. Repeating a key returns the first message. */
export function simulatedEmailProvider(prisma: PrismaClient): EmailProvider {
  return {
    async send({ to, subject, body }, idempotencyKey) {
      await prisma.simulatedEmail.createMany({
        data: { idempotencyKey, recipient: to, subject, body },
        skipDuplicates: true,
      });
      const { id } = await prisma.simulatedEmail.findUniqueOrThrow({ where: { idempotencyKey }, select: { id: true } });
      return { messageId: id };
    },
  };
}

/**
 * Sends at most one email per job, even if the worker dies between the send and
 * recording it. When the outcome of an earlier attempt is unknown, repeating the
 * call is safe because the provider recognises the key.
 */
export function emailHandler(provider: EmailProvider): JobHandler<EmailPayload> {
  return {
    async execute(payload, ctx) {
      // One key per job, not per run: a manual retry must not send a second copy.
      const key = `${ctx.jobId}:email`;
      const previous = await ctx.sideEffects.begin(key);
      if (previous.state === 'completed') {
        await ctx.log('An earlier attempt already sent this email; not sending again');
        return { output: { ...(previous.result as { messageId: string }), alreadySent: true } };
      }
      if (previous.state === 'unknown') {
        await ctx.log('An earlier attempt may have sent this email; repeating with the same idempotency key');
      }
      ctx.signal.throwIfAborted();
      const result = await provider.send(payload, key);
      await ctx.sideEffects.complete(key, result);
      await ctx.log(`Simulated email recorded as ${result.messageId}`);
      return { output: { ...result, alreadySent: false } };
    },
  };
}
