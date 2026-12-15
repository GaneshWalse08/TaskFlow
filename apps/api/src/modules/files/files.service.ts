import type { JobArtifact, PrismaClient } from '@taskflow/database';
import { FINISHED_STATUSES } from '@taskflow/shared';
import type { AppContext } from '../../context.ts';
import { audit } from '../../utils/audit.ts';
import { AppError, badRequest, conflict, notFound } from '../../utils/errors.ts';

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const UPLOAD_TYPES = [...IMAGE_TYPES, 'text/csv'];

/** Checks the bytes rather than trusting the Content-Type header. */
export function matchesContentType(data: Buffer, contentType: string): boolean {
  switch (contentType) {
    case 'image/png':
      return data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/jpeg':
      return data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    case 'image/webp':
      return data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP';
    case 'text/csv':
      try {
        return !new TextDecoder('utf-8', { fatal: true }).decode(data).includes('\0');
      } catch {
        return false;
      }
    default:
      return false;
  }
}

export function createFilesService({ config, prisma }: AppContext) {
  return {
    async upload(userId: string, fileName: string, contentType: string, data: Buffer) {
      if (data.length === 0) throw badRequest('The file is empty');
      if (!matchesContentType(data, contentType)) throw badRequest(`The file content is not valid ${contentType}`);

      return prisma.$transaction(async (tx) => {
        // Locking the user row makes concurrent uploads queue up, so they cannot
        // all pass the quota check together.
        await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
        const used = await tx.jobArtifact.aggregate({ where: { userId }, _sum: { sizeBytes: true } });
        if ((used._sum.sizeBytes ?? 0) + data.length > config.MAX_STORAGE_BYTES_PER_USER) {
          throw new AppError(413, 'STORAGE_QUOTA_EXCEEDED', 'Storage limit reached. Delete some files first.');
        }
        const artifact = await tx.jobArtifact.create({
          data: { userId, kind: 'INPUT', fileName, contentType, sizeBytes: data.length, data: new Uint8Array(data) },
          omit: { data: true },
        });
        await audit(tx, { userId, action: 'artifact.uploaded', resourceType: 'artifact', resourceId: artifact.id });
        return artifact;
      });
    },

    async get(userId: string, id: string): Promise<JobArtifact> {
      const artifact = await prisma.jobArtifact.findFirst({ where: { id, userId } });
      if (!artifact) throw notFound('File');
      return artifact;
    },

    async remove(userId: string, id: string): Promise<void> {
      const inUse = await prisma.job.count({
        where: { userId, status: { notIn: [...FINISHED_STATUSES] }, payload: { path: ['fileId'], equals: id } },
      });
      if (inUse > 0) throw conflict('FILE_IN_USE', 'An unfinished job uses this file');
      await prisma.$transaction(async (tx) => {
        const { count } = await tx.jobArtifact.deleteMany({ where: { id, userId } });
        if (count === 0) throw notFound('File');
        await audit(tx, { userId, action: 'artifact.deleted', resourceType: 'artifact', resourceId: id });
      });
    },
  };
}

/** Confirms that a file named in a job payload belongs to the user and has a usable type. */
export async function assertUsableFile(prisma: PrismaClient, userId: string, fileId: string, allowedTypes: string[]) {
  const file = await prisma.jobArtifact.findFirst({ where: { id: fileId, userId }, select: { contentType: true } });
  const message = !file
    ? 'File not found'
    : allowedTypes.includes(file.contentType)
      ? null
      : `This job type needs ${allowedTypes.join(', ')}`;
  if (message) throw badRequest('Some fields are invalid', [{ path: 'payload.fileId', message }]);
}
