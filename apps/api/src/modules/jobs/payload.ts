import type { Prisma, PrismaClient } from '@taskflow/database';
import type { JobType } from '@taskflow/shared';
import { JOB_TYPE_REGISTRY } from '@taskflow/validation';
import { validate } from '../../utils/validate.ts';
import { assertUsableFile, IMAGE_TYPES } from '../files/files.service.ts';

/** Validates a payload for its job type, including any file it names, and fills in defaults. */
export async function checkPayload(
  prisma: PrismaClient,
  userId: string,
  type: JobType,
  payload: unknown,
): Promise<Prisma.InputJsonObject> {
  const parsed = validate(JOB_TYPE_REGISTRY[type].payloadSchema, payload, ['payload']);
  if (typeof parsed.fileId === 'string') {
    await assertUsableFile(prisma, userId, parsed.fileId, type === 'IMAGE_RESIZE' ? IMAGE_TYPES : ['text/csv']);
  }
  // Round trip drops keys set to undefined, matching what the database returns.
  return JSON.parse(JSON.stringify(parsed)) as Prisma.InputJsonObject;
}
