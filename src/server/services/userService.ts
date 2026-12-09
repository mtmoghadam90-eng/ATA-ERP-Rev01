import { Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import { getDb } from "../db";
import { ListQuery, ListResult, buildResult, paginationArgs, searchClause } from "../listing";
import { AuthUser, hasPermission, sameAuthenticatedAccess } from "../auth";
import { toJsonColumn, toNullableString } from "../childSync";
import { normalizeAssistantBudget } from "../../utils/assistantBudget";
import { normalizeLimit, workLimitRefusalReason } from "../../utils/workLimits";
import { toLatinDigits } from "../../utils/numberInput";
import { effectivePermissions } from "../../utils/permissions";
import { hasUsablePasswordHash, isRetiredPassword, newPasswordRefusal } from "../passwordSecurity";

/**
 * User account data access.
 *
 * The rule that governs this whole file: a password hash never leaves the
 * server, and nothing here ever returns one. Every read goes through an explicit
 * `select` rather than returning the row, so adding a column later cannot leak
 * it by default.
 */

export const USER_SORTABLE = ["username", "fullName", "role", "isActive", "createdAt"] as const;
export const USER_FILTERABLE = ["role", "isActive"] as const;

const SEARCH_FIELDS = ["username", "fullName", "position"] as const;

/** Columns that are safe to return. Note the absence of passwordHash. */
const SAFE_SELECT = {
  id: true, username: true, fullName: true, role: true, isSystemAdmin: true,
  position: true, signatureImage: true, isActive: true, permissions: true,
  // Which honorific this account is greeted by. Here and not in the directory:
  // it decides how *this* person is addressed, and no colleague needs it.
  gender: true,
  // The picture drawn beside this person's name. In both projections — see the
  // note on DIRECTORY_SELECT for why it parts company with `mobile`.
  avatarUrl: true,
  // Where a task or a referral reaches this person when the app is shut.
  // Deliberately absent from `DIRECTORY_SELECT`: a colleague's phone number is
  // not something every account may enumerate through the assignment pickers.
  mobile: true, phoneExtension: true,
  // How much work this person may hold in «در حال انجام» at once. Null in both
  // is «no limit», which is every account written before the columns existed.
  minActiveTasks: true, maxActiveTasks: true,
  assistantDailyBudgetRial: true, assistantMonthlyBudgetRial: true,
  createdAt: true, updatedAt: true,
} satisfies Prisma.UserSelect;

/**
 * The colleague directory every user may read.
 *
 * Assigning a task or a referral needs a name and an id; it does not need
 * anyone's permission map, and a restricted user must not be able to enumerate
 * who holds which access.
 */
const DIRECTORY_SELECT = {
  // signatureImage is here because printed documents carry the creator's
  // signature; it is a document asset, not an account detail.
  //
  // `avatarUrl` is here and `mobile` is not, and that is the whole distinction
  // rather than an inconsistency: a face exists *to be recognised by
  // colleagues* — the feed drawing it beside each message is the entire
  // feature — while a phone number is not something every account may
  // enumerate through the assignment pickers. `gender` stays out for the same
  // reason as `mobile`: nobody but this account's own greeting reads it.
  id: true, fullName: true, position: true, isActive: true, signatureImage: true,
  avatarUrl: true,
} satisfies Prisma.UserSelect;

function canManage(user: AuthUser): boolean {
  return hasPermission(user, "users");
}

/** Keep the privilege check on the write as well, in case the account is promoted after the read. */
export function managedUserWhere(id: string, user: AuthUser): Prisma.UserWhereUniqueInput {
  if (user.isSystemAdmin) return { id };
  return { id, isSystemAdmin: false, role: { not: "admin" } };
}

function requestsAdminRole(input: UserInput): boolean {
  return Boolean(input.isSystemAdmin) || toNullableString(input.role, 30)?.toLowerCase() === "admin";
}

export function buildUserWhere(q: ListQuery): Record<string, unknown> {
  const and: Record<string, unknown>[] = [];

  const search = searchClause(q.search, SEARCH_FIELDS);
  if (search) and.push(search);

  for (const [field, value] of Object.entries(q.filters)) {
    // isActive arrives as a string from the query, but the column is a boolean.
    if (field === "isActive") and.push({ isActive: value === "true" });
    else and.push({ [field]: value });
  }

  return and.length === 0 ? {} : { AND: and };
}

/**
 * Lists users. Without the `users` permission this returns the directory
 * projection instead of refusing — the pickers throughout the app depend on it,
 * and a name is not a secret while a permission map is.
 */
export async function listUsers(q: ListQuery, user: AuthUser): Promise<ListResult<Record<string, unknown>>> {
  const db = getDb();
  const where = buildUserWhere(q);
  const orderBy = q.sort ? { [q.sort]: q.order } : { fullName: "asc" as const };
  const select = canManage(user) ? SAFE_SELECT : DIRECTORY_SELECT;

  const [rows, total] = await Promise.all([
    db.user.findMany({ where, orderBy, select, ...paginationArgs(q) }),
    db.user.count({ where }),
  ]);

  return buildResult(rows as unknown as Record<string, unknown>[], total, q);
}

export async function getUser(id: string, user: AuthUser) {
  const db = getDb();
  return db.user.findUnique({
    where: { id },
    select: canManage(user) ? SAFE_SELECT : DIRECTORY_SELECT,
  });
}

export interface UserInput {
  username?: string;
  fullName?: string;
  role?: string;
  isSystemAdmin?: boolean;
  position?: string | null;
  signatureImage?: string | null;
  gender?: string | null;
  avatarUrl?: string | null;
  isActive?: boolean;
  permissions?: unknown;
  /** «موبایل» — where the staff notification is sent. See `staffNotifications`. */
  mobile?: string | null;
  phoneExtension?: string | null;
  /** «حداقل / حداکثر کار همزمان». Null or 0 means no limit — see `workLimits`. */
  minActiveTasks?: number | null;
  maxActiveTasks?: number | null;
  assistantDailyBudgetRial?: number | null;
  assistantMonthlyBudgetRial?: number | null;
}

function scalarData(input: UserInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const set = (key: string, value: unknown) => { if (value !== undefined) out[key] = value; };

  if ("username" in input) set("username", toNullableString(input.username, 100));
  if ("fullName" in input) set("fullName", toNullableString(input.fullName, 200));
  if ("role" in input) set("role", toNullableString(input.role, 30) ?? "user");
  if ("isSystemAdmin" in input) set("isSystemAdmin", !!input.isSystemAdmin);
  if ("position" in input) set("position", toNullableString(input.position, 150));
  /*
   * Stored as typed. `normalizeMobile` folds `+98`, the leading zero and the
   * spaces where the message is **sent**, so the users screen still shows the
   * number somebody entered rather than a rewritten one they did not.
   */
  if ("mobile" in input) set("mobile", toNullableString(input.mobile, 20));
  if ("phoneExtension" in input) {
    const extension = toLatinDigits(String(input.phoneExtension ?? "").trim());
    if (extension && !/^\d{1,12}$/.test(extension)) throw new Error("داخلی تلفن باید بین ۱ تا ۱۲ رقم باشد.");
    set("phoneExtension", extension || null);
  }
  if ("signatureImage" in input) set("signatureImage", toNullableString(input.signatureImage, 500));
  if ("gender" in input) set("gender", toNullableString(input.gender, 10));
  if ("avatarUrl" in input) set("avatarUrl", toNullableString(input.avatarUrl, 500));
  if ("isActive" in input) set("isActive", !!input.isActive);
  if ("permissions" in input) set("permissions", toJsonColumn(input.permissions));
  /*
   * The two work-in-progress limits, normalised where they are written.
   *
   * `normalizeLimit` folds an empty box, a zero, a negative and the string a
   * JSON body arrives as into the same null — «no limit» — so the column can
   * only ever hold a real cap or nothing, and every reader is spared the
   * question. A maximum of zero would otherwise mean «may never work», which
   * is not what anybody types into an empty-looking box.
   */
  if ("minActiveTasks" in input) set("minActiveTasks", normalizeLimit(input.minActiveTasks));
  if ("maxActiveTasks" in input) set("maxActiveTasks", normalizeLimit(input.maxActiveTasks));
  for (const key of ["assistantDailyBudgetRial", "assistantMonthlyBudgetRial"] as const) {
    if (key in input) set(key, normalizeAssistantBudget(input[key]));
  }

  return out;
}

export async function createUser(
  input: UserInput,
  password: string,
  user: AuthUser,
): Promise<"forbidden" | { refusal: string } | { user: unknown }> {
  if (!canManage(user)) return "forbidden";
  if (!user.isSystemAdmin && requestsAdminRole(input)) return "forbidden";
  const refusal = newPasswordRefusal(password);
  if (refusal) return { refusal };

  const badLimits = workLimitRefusalReason({
    min: normalizeLimit(input.minActiveTasks),
    max: normalizeLimit(input.maxActiveTasks),
  });
  if (badLimits) return { refusal: badLimits };

  const created = await getDb().user.create({
    data: {
      ...scalarData(input),
      // Hashed here and nowhere else; the plaintext never reaches a column.
      passwordHash: bcrypt.hashSync(password, 10),
    } as Prisma.UserUncheckedCreateInput,
    select: SAFE_SELECT,
  });
  return { user: created };
}

/**
 * Whether two serialized permission objects say the same thing.
 *
 * Key order is not meaning. The stored string was written by whichever client
 * last saved the account, so comparing the text would report a change every
 * time the order differed — and a reported change revokes the sessions.
 *
 * **Nor is an absent key.** A module flag that is missing means *granted*, and
 * a field-level flag that is missing means *denied* — `effectivePermissions` is
 * the single reading of that, and it is the one this comparison has to use.
 * Every account written before a module existed stores that module's key
 * nowhere, and the users form now seeds itself from the effective values and
 * writes every key out explicitly on save. So opening somebody's permissions,
 * changing nothing and pressing save wrote a document that differs *textually*
 * from the stored one and not by a single grant — and the epoch bump signed
 * that person out of a session that should never have been touched. The
 * withdrawal this epoch exists for has to be a withdrawal somebody made.
 *
 * A stored key that is not a flag at all (a retired module's leftover) is read
 * by nothing and therefore decides nothing here either.
 */
export function samePermissions(next: unknown, stored: unknown): boolean {
  const read = (value: unknown): Record<string, boolean> => {
    let parsed: unknown = value;
    if (typeof value === "string") {
      try {
        parsed = JSON.parse(value);
      } catch {
        parsed = null;
      }
    }
    const flags = parsed && typeof parsed === "object"
      ? (parsed as Partial<Record<string, boolean>>)
      : null;
    return effectivePermissions(flags);
  };
  const flatten = (value: unknown): string =>
    Object.entries(read(value))
      .map(([k, v]) => `${k}=${v}`)
      .sort()
      .join("&");
  return flatten(next) === flatten(stored);
}

/**
 * Updates an account.
 *
 * Changing permissions or deactivating someone bumps `sessionEpoch`, which
 * invalidates the cookies they already hold — otherwise a revoked permission
 * would not take effect until their session happened to expire.
 *
 * The bump follows a real change in value, not the mere presence of the field
 * in the request. The edit form posts the whole record, so every save of any
 * account used to revoke its sessions — including an administrator saving their
 * own, who was then signed out and told their session had expired over a change
 * that had in fact been written.
 *
 * Returns the new epoch when it moved, so the route can hand the caller a fresh
 * cookie if the account they just edited is their own.
 */
export async function updateUser(
  id: string,
  input: UserInput,
  user: AuthUser,
): Promise<
  "forbidden" | "not-found" | "last-admin" | { refusal: string }
  | { user: unknown; epoch?: number }
> {
  if (!canManage(user)) return "forbidden";
  if (!user.isSystemAdmin && requestsAdminRole(input)) return "forbidden";
  const db = getDb();
  const where = managedUserWhere(id, user);

  const existing = await db.user.findUnique({
    where,
    select: {
      id: true, isSystemAdmin: true, isActive: true, role: true,
      permissions: true,
      minActiveTasks: true, maxActiveTasks: true,
    },
  });
  if (!existing) return "not-found";
  const data = scalarData(input);

  /*
   * The pair as it will stand, not the pair that was sent.
   *
   * A form may post one of the two, so checking the request alone would let a
   * minimum of 8 be saved beside a stored maximum of 5 — and the board would
   * then promote a card to reach the floor and refuse it for breaking the
   * ceiling, on the same press.
   */
  const badLimits = workLimitRefusalReason({
    min: "minActiveTasks" in input
      ? normalizeLimit(input.minActiveTasks) : normalizeLimit(existing.minActiveTasks),
    max: "maxActiveTasks" in input
      ? normalizeLimit(input.maxActiveTasks) : normalizeLimit(existing.maxActiveTasks),
  });
  if (badLimits) return { refusal: badLimits };

  // Removing the last administrator would leave nobody able to restore access.
  const losingAdmin =
    existing.isSystemAdmin && (data.isSystemAdmin === false || data.isActive === false);
  if (losingAdmin) {
    const remaining = await db.user.count({
      where: { isSystemAdmin: true, isActive: true, id: { not: id } },
    });
    if (remaining === 0) return "last-admin";
  }

  // Compared, not merely present — and compared by meaning, not by text. Two
  // serializations of the same permissions differ whenever the keys were
  // written in a different order, and a false difference here signs the user
  // out on a save that changed nothing.
  const revoking =
    ("permissions" in input && !samePermissions(data.permissions, existing.permissions))
    || ("isActive" in data && data.isActive !== existing.isActive)
    || ("isSystemAdmin" in data && data.isSystemAdmin !== existing.isSystemAdmin)
    || ("role" in data && data.role !== existing.role);

  if (revoking) data.sessionEpoch = { increment: 1 };

  const updated = await db.user.update({
    where,
    data: data as Prisma.UserUncheckedUpdateInput,
    select: { ...SAFE_SELECT, sessionEpoch: true },
  });
  const { sessionEpoch, ...profile } = updated;
  return { user: profile, ...(revoking ? { epoch: sessionEpoch } : {}) };
}

/**
 * Sets a password.
 *
 * System administrators can reset any password. Delegated user managers can reset
 * ordinary accounts. A user can also change their own password with their current one.
 */
export async function setPassword(
  id: string,
  newPassword: string,
  user: AuthUser,
  currentPassword?: string,
): Promise<"forbidden" | "not-found" | "wrong-password" | { epoch: number } | { refusal: string }> {
  const isSelf = user.id === id;
  if (!isSelf && !canManage(user)) return "forbidden";
  const refusal = newPasswordRefusal(newPassword);
  if (refusal) return { refusal };
  const db = getDb();
  const where = isSelf ? { id } : managedUserWhere(id, user);

  const target = await db.user.findUnique({
    where, select: { passwordHash: true },
  });
  if (!target) return "not-found";

  if (isSelf && !canManage(user)) {
    if (!currentPassword || !bcrypt.compareSync(currentPassword, target.passwordHash)) {
      return "wrong-password";
    }
  }

  const revokeTokens = !await hasUsablePasswordHash(target.passwordHash);
  const passwordHash = await bcrypt.hash(newPassword, 10);
  const updated = await db.$transaction(async (tx) => {
    const updatedUser = await tx.user.update({
      where: { ...where, passwordHash: target.passwordHash },
      data: { passwordHash, sessionEpoch: { increment: 1 } },
      select: { sessionEpoch: true },
    });
    if (revokeTokens) {
      await tx.apiToken.updateMany({
        where: { OR: [{ userId: id }, { createdByUserId: id }], isActive: true },
        data: { isActive: false },
      });
    }
    return updatedUser;
  });
  return { epoch: updated.sessionEpoch };
}

export async function countUserReferences(id: string) {
  const db = getDb();
  const [customers, projects, proformas, tasks, activities, referrals] = await Promise.all([
    db.customer.count({ where: { ownerUserId: id } }),
    db.project.count({ where: { ownerUserId: id } }),
    db.proforma.count({ where: { creatorUserId: id } }),
    db.task.count({ where: { assignedToUserId: id } }),
    db.projectActivity.count({ where: { authorUserId: id } }),
    db.projectReferral.count({ where: { assignedToUserId: id } }),
  ]);
  return {
    customers, projects, proformas, tasks, activities, referrals,
    total: customers + projects + proformas + tasks + activities + referrals,
  };
}

/**
 * Deactivates or deletes an account.
 *
 * An account that owns records is deactivated rather than removed: deleting it
 * would either break those references or, worse, silently detach the record of
 * who did the work. Deactivation ends their access immediately, which is the
 * actual requirement.
 */
export async function removeUser(
  id: string,
  user: AuthUser,
): Promise<"forbidden" | "not-found" | "last-admin" | "self" | "deactivated" | "deleted"> {
  if (!canManage(user)) return "forbidden";
  if (user.id === id) return "self";

  const db = getDb();
  const where = managedUserWhere(id, user);
  const existing = await db.user.findUnique({
    where,
    select: { id: true, isSystemAdmin: true },
  });
  if (!existing) return "not-found";

  if (existing.isSystemAdmin) {
    const remaining = await db.user.count({
      where: { isSystemAdmin: true, isActive: true, id: { not: id } },
    });
    if (remaining === 0) return "last-admin";
  }

  const refs = await countUserReferences(id);
  if (refs.total > 0) {
    await db.user.update({
      where,
      data: { isActive: false, sessionEpoch: { increment: 1 } },
    });
    return "deactivated";
  }

  await db.user.delete({ where });
  return "deleted";
}

/**
 * Authenticates a user by username and password.
 *
 * Returns the user record (without password hash) if credentials are valid,
 * or null if authentication fails.
 */
/**
 * The caller behind a session cookie.
 *
 * Every authenticated request resolves its user through this, so it is read
 * fresh each time: a permission change, a deactivation or a `sessionEpoch` bump
 * has to take effect at once rather than at next login.
 *
 * This used to read `erp_users` out of database.json while login authenticated
 * against SQL. The two only agreed because both were seeded from the same
 * constants — so any account created through the users screen could sign in and
 * then be refused by every request, and permissions edited in the UI were
 * enforced from a file nothing had updated since the migration.
 */
export async function findAuthUser(
  id: string,
): Promise<(AuthUser & { sessionEpoch: number }) | null> {
  const user = await getDb().user.findUnique({
    where: { id },
    select: {
      id: true, username: true, fullName: true, position: true, role: true,
      isSystemAdmin: true, isActive: true, permissions: true, sessionEpoch: true, passwordHash: true,
      // `/api/me` returns this object, so these have to be here as well as in
      // SAFE_SELECT: login carried them and the next page load did not, which
      // is how the sidebar's avatar came back as initials after a refresh.
      gender: true, avatarUrl: true,
    },
  });
  if (!user?.isActive || !await hasUsablePasswordHash(user.passwordHash)) return null;

  let permissions: Record<string, boolean> | undefined;
  if (user.permissions) {
    try {
      const parsed = JSON.parse(user.permissions);
      if (parsed && typeof parsed === "object") permissions = parsed;
    } catch {
      // A corrupt map must not grant access; treat it as "no overrides".
    }
  }

  /*
   * Spread the row rather than rebuilding it field by field, so the `select`
   * above is the single list — which is exactly how `authenticateUser` already
   * works, and exactly why the two behaved differently.
   *
   * The reported fault: `gender` and `avatarUrl` were added to the select and
   * NOT to the hand-written literal that used to stand here, so `/api/me`
   * answered without them on every page load. `AuthUser` declares both
   * optional, so `npm run lint` had nothing to say; the avatar showed in the
   * activity feed (which reads the directory projection) and never in the
   * sidebar (which reads `currentUser`), and the dashboard's greeting had no
   * gender to read. A literal that has to be kept in step with a select beside
   * it is a second list, and a second list drifts.
   *
   * Only three keys are not simply the column: `isActive` was the gate above
   * and is not the caller's business, `permissions` is the parsed map rather
   * than the stored JSON string, and `position` is `undefined` rather than
   * null so an absent one reads the same as an unselected one.
   */
  const { isActive: _isActive, passwordHash: _hash, permissions: _storedPermissions, position, ...columns } = user;
  return { ...columns, position: position ?? undefined, permissions };
}

export async function authenticatedAccessCurrent(actor: AuthUser): Promise<boolean> {
  return sameAuthenticatedAccess(actor, await findAuthUser(actor.id));
}

export async function authenticateUser(
  username: string,
  password: string,
): Promise<{
  user: Record<string, unknown>;
  sessionEpoch: number;
} | null> {
  if (isRetiredPassword(password)) return null;
  const db = getDb();

  // Find user by username
  // Note: SQL Server collation is case-insensitive by default
  const user = await db.user.findFirst({
    where: {
      username: username,
    },
    select: {
      ...SAFE_SELECT,
      passwordHash: true, // Need this to verify, but won't return it
      // The session token has to carry the current epoch, and SAFE_SELECT is
      // the client-facing projection, which has no reason to include it.
      sessionEpoch: true,
    },
  });

  if (!user?.isActive || !await hasUsablePasswordHash(user.passwordHash)) return null;

  // Double-check username match (case-insensitive)
  if (user.username.toLowerCase() !== username.toLowerCase()) return null;

  // Verify password
  const passwordMatch = await bcrypt.compare(password, user.passwordHash);
  if (!passwordMatch) return null;

  // Neither the hash nor the epoch belongs in the response body; the epoch is
  // returned alongside, for signing.
  const { passwordHash: _hash, sessionEpoch, ...safeUser } = user;

  return { user: safeUser, sessionEpoch };
}
