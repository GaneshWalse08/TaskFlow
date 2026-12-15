import type { Prisma } from '@taskflow/database';

interface AuditEntry {
  userId: string;
  action: string;
  resourceType: 'user' | 'job' | 'schedule' | 'artifact' | 'error';
  resourceId: string;
  metadata?: Prisma.InputJsonObject;
}

/** Pass the transaction client, so an action and its audit record commit together. */
export async function audit(tx: Prisma.TransactionClient, entry: AuditEntry): Promise<void> {
  await tx.auditLog.create({ data: entry });
}
