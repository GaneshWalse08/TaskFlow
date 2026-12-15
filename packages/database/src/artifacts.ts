import type { ArtifactKind, Prisma } from './generated/client.ts';

export class StorageQuotaError extends Error {
  constructor() {
    super('Storage limit reached. Delete some files first.');
    this.name = 'StorageQuotaError';
  }
}

interface NewArtifact {
  userId: string;
  kind: ArtifactKind;
  fileName: string;
  contentType: string;
  data: Uint8Array;
  executionId?: string;
}

/** Stores a file within the user's storage limit, or throws StorageQuotaError. */
export async function storeArtifact(tx: Prisma.TransactionClient, file: NewArtifact, maxBytesPerUser: number) {
  // Locking the user row makes concurrent writes queue up, so they cannot all
  // pass the quota check together.
  await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${file.userId}::uuid FOR NO KEY UPDATE`;
  const used = await tx.jobArtifact.aggregate({ where: { userId: file.userId }, _sum: { sizeBytes: true } });
  if ((used._sum.sizeBytes ?? 0) + file.data.length > maxBytesPerUser) throw new StorageQuotaError();
  return tx.jobArtifact.create({
    data: { ...file, data: new Uint8Array(file.data), sizeBytes: file.data.length },
    omit: { data: true },
  });
}
