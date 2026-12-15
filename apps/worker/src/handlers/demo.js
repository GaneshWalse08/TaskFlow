import { setTimeout as sleep } from 'node:timers/promises';
import { JobError, PermanentError } from '../engine/errors.js';

/** Takes a set time and can fail on request, to demonstrate timeouts, retries and recovery. */
export const demoHandler = {
  async execute({ durationMs, failAttempts, failPermanently }, ctx) {
    await ctx.log(`Working for ${durationMs} ms`);
    await sleep(durationMs, undefined, { signal: ctx.signal });
    if (failPermanently) throw new PermanentError('DEMO_PERMANENT_FAILURE', 'This job was configured to fail permanently');
    if (ctx.failedAttempts < failAttempts) {
      throw new JobError('DEMO_FAILURE', `Planned failure ${ctx.failedAttempts + 1} of ${failAttempts}`);
    }
    return { output: { durationMs, failuresBeforeSuccess: ctx.failedAttempts } };
  },
};
