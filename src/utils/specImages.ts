export const SPEC_IMAGE_FOLDER = "proforma-spec-images";
export const SPEC_IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif,image/avif,image/tiff";

const pathPattern = `/uploads/${SPEC_IMAGE_FOLDER}/[a-f0-9-]{36}\\.(?:png|jpg)`;
const imagePath = new RegExp(`^${pathPattern}$`);
const imageLine = new RegExp(`^[\u200e\u200f]*\\[\\[تصویر (${pathPattern})\\]\\]$`);

export function specImageLine(url: string): string {
  if (!imagePath.test(url)) throw new Error("آدرس تصویر بارگذاری‌شده معتبر نیست.");
  return `[[تصویر ${url}]]`;
}

export function specImageUrl(line: string): string | undefined {
  return imageLine.exec(line.trim())?.[1];
}

export function specImageUrls(text: string | null | undefined): string[] {
  return (text ?? "").split(/\r?\n/).flatMap((line) => {
    const url = specImageUrl(line);
    return url ? [url] : [];
  });
}

export function specsWithoutImages(text: string | null | undefined): string | null {
  if (!text) return null;
  return text.split("\n").filter((line) => !specImageUrl(line)).join("\n") || null;
}
