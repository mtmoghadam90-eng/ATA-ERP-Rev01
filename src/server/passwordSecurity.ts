import bcrypt from "bcryptjs";

// Recognize the retired shared credential in existing databases so it can be blocked.
const LEGACY_DEFAULT_PASSWORD = "123";
export const UNSET_PASSWORD_HASH = "password-not-configured";
const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

export function isRetiredPassword(password: string): boolean {
  return password === LEGACY_DEFAULT_PASSWORD;
}

export function newPasswordRefusal(password: string, minimum = 6): string | null {
  if (isRetiredPassword(password)) return "برای این حساب یک رمز عبور اختصاصی انتخاب کنید.";
  if (password.length < minimum || !password.trim()) {
    return `رمز عبور باید حداقل ${minimum} کاراکتر باشد.`;
  }
  if (Buffer.byteLength(password, "utf8") > 72) {
    return "رمز عبور باید حداکثر ۷۲ بایت باشد.";
  }
  return null;
}

// A fresh user row is read on each request. Cache the classification by hash,
// so the bcrypt check is shared without caching a user's current credentials.
const usableHashes = new Map<string, Promise<boolean>>();
const MAX_CACHED_HASHES = 512;

export function hasUsablePasswordHash(hash: string): Promise<boolean> {
  if (!BCRYPT_HASH.test(hash)) return Promise.resolve(false);
  const known = usableHashes.get(hash);
  if (known) return known;
  const usable = bcrypt.compare(LEGACY_DEFAULT_PASSWORD, hash).then((matches) => !matches, () => false);
  usableHashes.set(hash, usable);
  if (usableHashes.size > MAX_CACHED_HASHES) usableHashes.delete(usableHashes.keys().next().value!);
  return usable;
}
