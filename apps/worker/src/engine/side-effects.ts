import type { Prisma, PrismaClient } from '@taskflow/database';

export type SideEffectState =
  /** Never attempted. */
  | { state: 'new' }
  /** An earlier attempt started it and did not record a result, so it may have happened. */
  | { state: 'unknown' }
  | { state: 'completed'; result: Prisma.JsonValue };

/**
 * A durable record of actions on other systems. The record is written before the
 * action, because after a crash the question is whether it was ever started.
 *
 * This cannot make an action happen exactly once. It separates "safe to do" from
 * "may already be done", so each handler can choose what to do about the latter.
 */
export class SideEffects {
  readonly #prisma: PrismaClient;
  readonly #jobId: string;

  constructor(prisma: PrismaClient, jobId: string) {
    this.#prisma = prisma;
    this.#jobId = jobId;
  }

  async begin(key: string): Promise<SideEffectState> {
    const { count } = await this.#prisma.sideEffect.createMany({ data: { key, jobId: this.#jobId }, skipDuplicates: true });
    if (count === 1) return { state: 'new' };
    const existing = await this.#prisma.sideEffect.findUniqueOrThrow({ where: { key } });
    return existing.status === 'COMPLETED' ? { state: 'completed', result: existing.result } : { state: 'unknown' };
  }

  async complete(key: string, result: Prisma.InputJsonObject): Promise<void> {
    await this.#prisma.sideEffect.update({ where: { key }, data: { status: 'COMPLETED', result, completedAt: new Date() } });
  }

  /** Call only when the action certainly did not happen, so a later attempt may perform it. */
  async forget(key: string): Promise<void> {
    await this.#prisma.sideEffect.deleteMany({ where: { key, status: 'STARTED' } });
  }
}
