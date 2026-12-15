/** Case-insensitive substring match. Prisma passes % and _ to LIKE, so they are escaped to match literally. */
export const contains = (text: string) => ({ contains: text.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const });
