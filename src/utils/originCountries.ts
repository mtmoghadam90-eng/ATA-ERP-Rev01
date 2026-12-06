import countries from "flag-icons/country.json";

export const DEFAULT_ORIGIN_COUNTRY = "CN";

const countryNames = new Intl.DisplayNames(["fa"], { type: "region", fallback: "none" });
const nameOrder = new Intl.Collator("fa");
const namesByCode = new Map(countries.filter((country) => country.iso).map((country) => {
  const code = country.code.toUpperCase();
  return [code, countryNames.of(code) ?? country.name] as const;
}));

export const ORIGIN_COUNTRIES = [...namesByCode].map(([code, name]) => ({ code, name }))
  .sort((a, b) => nameOrder.compare(a.name, b.name));

export function normalizeOriginCountry(value: unknown): string | null {
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  return namesByCode.has(code) ? code : null;
}

export function originFlag(value: unknown): { url: string; name: string } | null {
  const code = normalizeOriginCountry(value);
  if (!code) return null;
  return { url: `/country-flags/${code.toLowerCase()}.svg`, name: namesByCode.get(code)! };
}
