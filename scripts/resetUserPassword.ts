import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import bcrypt from "bcryptjs";
import { disconnectDb, getDb } from "../src/server/db";
import { newPasswordRefusal } from "../src/server/passwordSecurity";

async function main(): Promise<void> {
  const username = process.argv[2]?.trim();
  if (!username || username === "--help") {
    console.log("Usage: npm run user:reset-password -- <username>");
    process.exitCode = username ? 0 : 1;
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("Run this command from an interactive terminal on the ERP server.");
  }

  const db = getDb();
  const account = await db.user.findUnique({
    where: { username },
    select: { id: true, username: true, isActive: true, passwordHash: true },
  });
  if (!account?.isActive || account.username.toLowerCase() !== username.toLowerCase()) {
    throw new Error("An active account with that username was not found.");
  }

  // Readline keeps normal editing and terminal handling, with echo suppressed.
  const input = createInterface({
    input: process.stdin,
    output: new Writable({ write(_chunk, _encoding, done) { done(); } }),
    terminal: true,
  });
  let password: string;
  try {
    process.stdout.write(`New password for ${account.username} (input hidden): `);
    password = await input.question("");
    if (newPasswordRefusal(password, 12)) {
      throw new Error("Use a unique password of at least 12 characters and at most 72 UTF-8 bytes.");
    }
    process.stdout.write("\nRepeat the new password: ");
    if (password !== await input.question("")) throw new Error("The passwords did not match.");
  } finally {
    input.close();
    process.stdout.write("\n");
  }

  const passwordHash = await bcrypt.hash(password, 10);
  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: account.id, passwordHash: account.passwordHash, isActive: true },
      data: { passwordHash, sessionEpoch: { increment: 1 } },
    });
    await tx.apiToken.updateMany({
      where: { isActive: true, OR: [{ userId: account.id }, { createdByUserId: account.id }] },
      data: { isActive: false },
    });
  });
  console.log("Password reset. Existing sessions and API tokens for this account were revoked.");
}

main().catch((err) => {
  // Prisma errors can include query arguments. Keep credential material out of terminal logs.
  const code = (err as { code?: string }).code;
  console.error(code ? `Password reset failed (${code}).` : (err as Error).message);
  process.exitCode = 1;
}).finally(() => disconnectDb());
