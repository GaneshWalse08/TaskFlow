import { Prisma } from '@taskflow/database';
import bcrypt from 'bcrypt';
import { audit } from '../../utils/audit.js';
import { badRequest, conflict, unauthorized } from '../../utils/errors.js';

export function createAuthService({ config, prisma }) {
  // Compared against when an email is unknown, so response time does not reveal
  // which addresses have accounts.
  const decoyHash = bcrypt.hash('no-such-user', config.BCRYPT_ROUNDS);

  return {
    async register({ name, email, password }) {
      const passwordHash = await bcrypt.hash(password, config.BCRYPT_ROUNDS);
      try {
        return await prisma.$transaction(async (tx) => {
          const user = await tx.user.create({ data: { name, email, passwordHash } });
          await audit(tx, { userId: user.id, action: 'user.registered', resourceType: 'user', resourceId: user.id });
          return user;
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw conflict('EMAIL_TAKEN', 'An account with this email already exists');
        }
        throw err;
      }
    },

    async login({ email, password }) {
      const user = await prisma.user.findUnique({ where: { email } });
      const matches = await bcrypt.compare(password, user?.passwordHash ?? (await decoyHash));
      if (!user || !matches) throw unauthorized('Incorrect email or password');
      return user;
    },

    updateProfile(userId, input) {
      return prisma.user.update({ where: { id: userId }, data: input });
    },

    /** Also ends every existing session, by raising tokenVersion. */
    async changePassword(user, currentPassword, newPassword) {
      if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
        throw badRequest('Some fields are invalid', [{ path: 'currentPassword', message: 'Incorrect password' }]);
      }
      const passwordHash = await bcrypt.hash(newPassword, config.BCRYPT_ROUNDS);
      return prisma.$transaction(async (tx) => {
        await audit(tx, { userId: user.id, action: 'user.password_changed', resourceType: 'user', resourceId: user.id });
        return tx.user.update({
          where: { id: user.id },
          data: { passwordHash, tokenVersion: { increment: 1 } },
        });
      });
    },
  };
}

/** Lists fields explicitly, so a column added later is never exposed by accident. */
export function toPublicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    timezone: user.timezone,
    defaultMaxAttempts: user.defaultMaxAttempts,
    defaultBackoffType: user.defaultBackoffType,
    defaultBackoffDelayMs: user.defaultBackoffDelayMs,
    defaultTimeoutSeconds: user.defaultTimeoutSeconds,
    notifyOnFailure: user.notifyOnFailure,
    notifyOnSuccess: user.notifyOnSuccess,
    createdAt: user.createdAt,
  };
}
