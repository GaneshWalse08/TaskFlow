/** Pass the transaction client, so an action and its audit record commit together. */
export async function audit(tx, entry) {
  await tx.auditLog.create({ data: entry });
}
