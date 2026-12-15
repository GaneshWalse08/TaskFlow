// Usage: npm run make-admin -- user@example.com
import { createPrismaClient } from '@taskflow/database';
import { loadDotEnv } from '@taskflow/shared/node';

loadDotEnv();
const email = process.argv[2]?.trim().toLowerCase();
if (!email || !process.env.DATABASE_URL) {
  console.error('Usage: npm run make-admin -- user@example.com (DATABASE_URL must be set)');
  process.exit(1);
}

const prisma = createPrismaClient(process.env.DATABASE_URL);
const { count } = await prisma.user.updateMany({ where: { email }, data: { role: 'ADMIN' } });
await prisma.$disconnect();
if (count === 0) {
  console.error('No user has that email address.');
  process.exit(1);
}
console.log('User is now an admin.');
