// Sets a person's platform role (O4), the seed-script route for Koora staff:
//   DATABASE_URL=... pnpm --filter @koora/db platform-role someone@koorahr.me SUPPORT
// The person must have signed in once. Roles: NONE, SUPPORT, SUPER_ADMIN.

import { PrismaClient, type PlatformRole } from '@prisma/client';

const ROLES: PlatformRole[] = ['NONE', 'SUPPORT', 'SUPER_ADMIN'];

async function main() {
  const [email, role] = process.argv.slice(2);
  if (!email || !role || !ROLES.includes(role as PlatformRole)) {
    console.error(`Usage: setPlatformRole.ts <email> <${ROLES.join('|')}>`);
    process.exit(1);
  }
  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findFirst({ where: { email: { equals: email.trim(), mode: 'insensitive' } } });
    if (!user) {
      console.error('No Koora user with that email. They need to sign in once first.');
      process.exit(1);
    }
    await prisma.user.update({ where: { id: user.id }, data: { platformRole: role as PlatformRole } });
    console.log(`Platform role set to ${role} (was ${user.platformRole}).`);
  } finally {
    await prisma.$disconnect();
  }
}

void main();
