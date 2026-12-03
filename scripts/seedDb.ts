/**
 * Seeds the SQL Server database with the reference data the app cannot start
 * without: user accounts, the settings document, and exchange rates.
 *
 * Idempotent — existing accounts and reference data keep their current values.
 * It deliberately does NOT seed business data (customers,
 * projects, products): those are entered by users, and the previous JSON seeds
 * were demo rows nobody wants in a real database.
 *
 *   npx tsx scripts/seedDb.ts
 *
 * Output is English on purpose: the Windows console codepage mangles Persian.
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { getDb, disconnectDb, isDbConfigured } from "../src/server/db";
import { newPasswordRefusal, UNSET_PASSWORD_HASH } from "../src/server/passwordSecurity";
import { SEED_USERS } from "../src/useERPStore";
import { DEFAULT_SETTINGS, SEED_EXCHANGE_RATES } from "../src/seedData";

async function seedUsers(): Promise<number> {
  const db = getDb();
  const activeAdmin = await db.user.findFirst({ where: { isSystemAdmin: true, isActive: true }, select: { id: true } });
  let written = 0;

  for (const u of SEED_USERS) {
    const where = { username: u.username };
    if (await db.user.findUnique({ where, select: { id: true } })) continue;

    let passwordHash = UNSET_PASSWORD_HASH;
    if (u.isSystemAdmin && !activeAdmin) {
      const password = process.env.ERP_INITIAL_ADMIN_PASSWORD ?? "";
      if (newPasswordRefusal(password, 12)) {
        throw new Error("Set ERP_INITIAL_ADMIN_PASSWORD to a unique password of at least 12 characters and at most 72 UTF-8 bytes before seeding a new administrator.");
      }
      passwordHash = await bcrypt.hash(password, 10);
    }
    const data = {
      username: u.username,
      fullName: u.fullName,
      role: u.role || "user",
      isSystemAdmin: !!u.isSystemAdmin,
      position: u.position ?? null,
      signatureImage: u.signatureImage ?? null,
      permissions: u.permissions ? JSON.stringify(u.permissions) : null,
    };

    // Keep an existing account intact even if it is created during this run.
    await db.user.upsert({
      where,
      create: { id: u.id, ...data, passwordHash },
      update: {},
    });
    written++;
  }
  return written;
}

async function seedSettings(): Promise<boolean> {
  const db = getDb();
  const existing = await db.appSetting.findUnique({ where: { id: "singleton" } });
  if (existing) return false; // never clobber configuration a user has edited

  await db.appSetting.create({
    data: { id: "singleton", data: JSON.stringify(DEFAULT_SETTINGS) },
  });
  return true;
}

async function seedRates(): Promise<number> {
  const db = getDb();
  let written = 0;
  for (const r of SEED_EXCHANGE_RATES) {
    // Rates are refreshed from tgju.org at runtime, so only create — an upsert
    // that updated would push live rates back to these stale starting values.
    const existing = await db.exchangeRate.findUnique({ where: { currency: r.currency } });
    if (existing) continue;
    await db.exchangeRate.create({
      data: {
        id: r.id,
        currency: r.currency,
        name: r.name,
        rateToRial: r.rateToRIYAL,
        lastUpdated: new Date(r.lastUpdated),
      },
    });
    written++;
  }
  return written;
}

async function main(): Promise<void> {
  if (!isDbConfigured()) {
    console.error("DATABASE_URL is not set. Copy .env.example to .env and fill it in.");
    process.exit(1);
  }

  console.log("Seeding reference data...");
  const users = await seedUsers();
  console.log(`  users:          ${users} created`);

  const settings = await seedSettings();
  console.log(`  settings:       ${settings ? "created" : "already present, left untouched"}`);

  const rates = await seedRates();
  console.log(`  exchange rates: ${rates} created`);

  console.log("Done. Assign individual passwords in User Management before signing in to staff seed accounts.");
}

main()
  .catch((err) => {
    console.error("Seeding failed:", err?.message || err);
    process.exit(1);
  })
  .finally(() => disconnectDb());
