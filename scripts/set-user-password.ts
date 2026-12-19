/**
 * Set a user's password by email. Used to bootstrap the super-admin password
 * after migrating away from magic-link auth, and to rotate it since.
 *
 * Usage:
 *   DATABASE_URL=... NEW_PASSWORD='<chosen>' npx tsx scripts/set-user-password.ts \
 *     --email roy.cheung@doaisystems.co.uk
 *
 * --password <chosen> still works, but prefer NEW_PASSWORD: an argument is
 * visible in shell history and in the process list to anyone else on the box,
 * and this script's usual subject is the one account that can read every
 * organisation.
 */

import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { hashPassword, validatePassword } from "../src/lib/password";

function parseArgs(): { email?: string; password?: string } {
  const args: { email?: string; password?: string } = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--email") args.email = argv[++i];
    else if (argv[i] === "--password") args.password = argv[++i];
  }
  return args;
}

async function main() {
  const { email, password: argPassword } = parseArgs();
  const password = process.env.NEW_PASSWORD?.trim() || argPassword;

  if (!email || !password) {
    console.error(
      "Usage: --email <email> [--password <password>]  (or set NEW_PASSWORD)"
    );
    process.exit(1);
  }
  // The same rule the account-settings form applies, read from the same place
  // so the two cannot drift apart.
  const problem = validatePassword(password);
  if (problem) {
    console.error(problem);
    process.exit(1);
  }

  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
  const prisma = new PrismaClient({ adapter });

  try {
    const normalized = email.toLowerCase().trim();
    const user = await prisma.user.findUnique({
      where: { email: normalized },
    });

    if (!user) {
      console.error(`No user found with email ${normalized}`);
      process.exit(1);
    }

    const hash = await hashPassword(password);
    await prisma.user.update({
      where: { email: normalized },
      data: { passwordHash: hash },
    });

    console.log(`✅ Password set for ${normalized} (role: ${user.role})`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Failed:", err);
  process.exit(1);
});
