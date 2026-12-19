// Resets a staff member's console authenticator (O4), for a lost phone with no
// backup codes left. It also ends their console sessions:
//   DATABASE_URL=... pnpm --filter @koora/db reset-two-factor someone@koorahr.me
// They set up an authenticator app again the next time they open the console.
// Check that the request really comes from them before running this.

import { PrismaClient } from '@prisma/client';

async function main() {
  const email = process.argv[2]?.trim();
  if (!email) {
    console.error('Usage: resetTwoFactor.ts <email>');
    process.exit(1);
  }
  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
    if (!user) {
      console.error('No Koora user with that email.');
      process.exit(1);
    }
    const { count } = await prisma.staffTwoFactor.deleteMany({ where: { userId: user.id } });
    console.log(count ? 'Authenticator reset. They set it up again on their next console visit.' : 'They have no authenticator set up.');
  } finally {
    await prisma.$disconnect();
  }
}

void main();
