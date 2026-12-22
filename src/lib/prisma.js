let prismaInstance = null;
let prismaInitError = null;

try {
  const { PrismaClient } = require('@prisma/client');
  const globalForPrisma = globalThis;

  prismaInstance =
    globalForPrisma.prisma ||
    new PrismaClient({
      log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
    });

  if (process.env.NODE_ENV !== 'production') {
    globalForPrisma.prisma = prismaInstance;
  }
} catch (err) {
  prismaInitError = err?.message || 'Failed to initialize PrismaClient';
  console.error('[Prisma] Initialization failed:', prismaInitError);
  prismaInstance = null;
}

export const isDatabaseConfigured = () => Boolean(process.env.DATABASE_URL && prismaInstance);
export const getPrismaInitError = () => prismaInitError;
export const prisma = prismaInstance;
export default prismaInstance;
