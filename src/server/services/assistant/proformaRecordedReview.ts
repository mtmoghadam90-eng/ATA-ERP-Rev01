import { comparableCode, referencedLine } from "../../../utils/agentHandoff";
import { toLatinDigits } from "../../../utils/numberInput";
import { unrecordedDifferences } from "../../../utils/proformaAdvisorPatch";
import { categoryKey } from "../../../utils/productCategories";

type RequestLine = {
  requestKey: string;
  lineNo: number;
  name: string;
  quantity: string;
  tagNumber?: string | null;
  requirement?: { specs: string };
};

type QuoteLine = {
  name?: string;
  requestKey?: string;
  tag?: string;
  quantity?: number;
  specs?: string;
};

export function asksForRequestComparison(question: string) {
  return /تطابق|تطبیق|انطباق|مطابقت|مقایسه|هم[‌ ]?خوان|مغایرت|فرق دارد/.test(question)
    && /ردیف|سطر|پیش[‌ ]?فاکتور|درخواست|مشخصات/.test(question);
}

const tagKey = (value: string | null | undefined) => comparableCode(toLatinDigits(value ?? "")).replace(/\s+/g, " ");
const inline = (value: string) => value.replace(/[\r\n]/g, " ").slice(0, 100)
  .replace(/[\\`*_{}\[\]<>|]/g, "\\$&");

/** Compare recorded quantities and fields of unambiguously linked lines. */
export function recordedRequestReview(
  question: string, form: string | undefined, requested: readonly RequestLine[], moreRequests: boolean,
) {
  let rows: QuoteLine[] = [];
  try {
    const data = JSON.parse(form ?? "{}");
    if (Array.isArray(data?.rows)) rows = data.rows.filter((row: unknown): row is QuoteLine => !!row && typeof row === "object");
  } catch {
    // A compact snapshot may have been shortened at the request size limit.
  }
  const ordinal = referencedLine(question);
  const linked = rows.map((row, index) => {
    const requestKey = typeof row.requestKey === "string" ? row.requestKey : "";
    const tag = typeof row.tag === "string" ? tagKey(row.tag) : "";
    const name = typeof row.name === "string" ? categoryKey(row.name) : "";
    const byName = !moreRequests && !requestKey && !tag && !!name;
    const matches = requestKey ? requested.filter(line => line.requestKey === requestKey)
      : tag && !moreRequests ? requested.filter(line => tagKey(line.tagNumber) === tag)
      : byName ? requested.filter(line => categoryKey(line.name) === name) : [];
    return { row, number: index + 1, byName, need: matches.length === 1 ? matches[0] : undefined };
  });
  const visible = linked.filter(entry => ordinal === undefined || entry.number === ordinal);
  const lines = visible.slice(0, 12).map(({ row, number, need, byName }) => {
    if (!need) return `- ردیف ${number} · قلم متناظر در اطلاعات بررسی‌شده مشخص نشد.`;
    const checks: string[] = [];
    const quantity = Number(need.quantity);
    if (linked.filter(entry => entry.need?.requestKey === need.requestKey).length !== 1) {
      checks.push("این قلم در چند ردیف آمده و تعداد باید مجموعاً بررسی شود");
    } else if (Number.isFinite(quantity) && quantity > 0 && typeof row.quantity === "number" && row.quantity > 0) {
      checks.push(row.quantity === quantity ? `تعداد مطابق است (${quantity})` : `تعداد درخواست ${quantity} و تعداد پیش‌فاکتور ${row.quantity} است`);
    }
    const actualSpecs = typeof row.specs === "string" ? row.specs : "";
    for (const diff of unrecordedDifferences(need.requirement?.specs ?? "", actualSpecs, []).slice(0, 2)) {
      if (diff.requested && diff.offered) checks.push(`«${inline(diff.requested)}» در درخواست و «${inline(diff.offered)}» در پیش‌فاکتور`);
    }
    if (!checks.length) checks.push("مقدار قابل مقایسه در فیلدهای ثبت‌شده پیدا نشد");
    const reference = byName ? `قلم هم‌نام ${need.lineNo} درخواست (نیازمند تأیید)` : `قلم ${need.lineNo} درخواست`;
    return `- ردیف ${number} ↔ ${reference} · ${checks.join("، ")}.`;
  });
  return [
    "### بررسی اولیه از داده‌های ثبت‌شده",
    "مدل پاسخ را کامل نکرد. برای تأیید تطابق کامل، مشخصات فنی و مدارک مربوط هنوز باید بررسی شوند.",
    ...(lines.length ? [lines.join("\n")] : ["ردیف قابل مقایسه‌ای از فرم در دسترس نبود."]),
    ...(moreRequests || visible.length > 12 ? ["این بررسی اولیه فقط بخشی از ردیف‌ها را پوشش می‌دهد."] : []),
  ].join("\n\n");
}
