export function isAdvisorDraftId(value: unknown): value is string {
  return typeof value === "string" && /^d-[0-9a-f]{32}$/.test(value);
}

export function isAdvisorRowKey(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
}

export function newAdvisorDraftId(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return "d-" + Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}
