/**
 * A durable record of actions on other systems. The record is written before the
 * action, because after a crash the question is whether it was ever started.
 *
 * This cannot make an action happen exactly once. It separates "safe to do" from
 * "may already be done", so each handler can choose what to do about the latter.
 */
export class SideEffects {
  #prisma;
  #jobId;

  constructor(prisma, jobId) {
    this.#prisma = prisma;
    this.#jobId = jobId;
  }

  async begin(key) {
    const { count } = await this.#prisma.sideEffect.createMany({ data: { key, jobId: this.#jobId }, skipDuplicates: true });
    if (count === 1) return { state: 'new' };
    const existing = await this.#prisma.sideEffect.findUniqueOrThrow({ where: { key } });
    return existing.status === 'COMPLETED' ? { state: 'completed', result: existing.result } : { state: 'unknown' };
  }

  async complete(key, result) {
    await this.#prisma.sideEffect.update({ where: { key }, data: { status: 'COMPLETED', result, completedAt: new Date() } });
  }

  /** Call only when the action certainly did not happen, so a later attempt may perform it. */
  async forget(key) {
    await this.#prisma.sideEffect.deleteMany({ where: { key, status: 'STARTED' } });
  }
}
