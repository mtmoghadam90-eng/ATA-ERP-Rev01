import { unrecordedDifferences } from "../utils/proformaAdvisorPatch";
import type { DeviationEntry } from "../utils/deviations";
import { offerMatches, referencedLine, comparableCode, type ProjectHandoff, type LineEvidence, type SupplierOffer } from "../utils/agentHandoff";
import { getTodayShamsi } from "../dateUtils";
import { DocumentPreview } from "./DocumentPreview";
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle, Bot, Loader2, Package, Paperclip, PlusCircle, Send, Sparkles, X,
} from 'lucide-react';
import { ApiError } from '../api/client';
import { AdvisorAnswer, SuggestedItem, assistantApi } from '../api/assistant';
import type { AssistantDocumentMemory } from '../utils/assistantDocumentMemory';
import AssistantMarkdown from './AssistantMarkdown';
import { advisorLibraryAttachmentProblem, assistantAttachmentProblem, MAX_ADVISOR_ATTACHMENTS, MAX_ASSISTANT_ATTACHMENT_BATCH_BYTES } from '../utils/assistantAttachments';
import { formatMoney } from '../numUtils';
import { toLatinDigits } from '../utils/numberInput';
import { advisorPriceBeforeTax } from '../utils/proformaAdvisorPricing';

/**
 * The product adviser, over the proforma form.
 *
 * A customer's enquiry goes in — as text, and as the PDFs, photographs and
 * spreadsheets they sent — and suggested items come back.
 *
 * **Each card is a preview of the printed line**, deliberately: the same
 * two-column shape, the same «Label: Value» specification, the same image. So
 * «افزودن به ردیف» is not a leap of faith — what is on the card is what lands
 * on the document. The user is left with the price and the quantity, which are
 * the two things a machine has no business deciding.
 *
 * Nothing here writes to the catalogue. A suggestion becomes a line in the
 * form's own state, unsaved, and a wrong one is removed by deleting the row.
 */

interface Turn {
  role: 'user' | 'assistant';
  content: string;
  items?: SuggestedItem[];
  attachments?: { name: string; read: boolean; problem?: string }[];
  failed?: boolean;
  margin?: number;
  targetKey?: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  /** Adds one suggestion to the proforma as a new line. */
  onAdd: (item: SuggestedItem, target?: string) => Promise<void>;
  onRecordDifference: (key: string, difference: DeviationEntry) => void;
  preview: () => Promise<string | null>;
  offerCost: (key: string, offer: SupplierOffer, extra: number, apply: boolean) => number | null;
  canPrice: boolean;
  undoRow: (key?: string) => boolean;
  /** What the document is priced in, so the card can say so. */
  currency: string;
  discountPercent: number;
  projectId?: string;
  quoteId?: string;
  draftId?: string;
  rows: readonly { key: string; requestKey?: string; decision?: LineEvidence; deviations: DeviationEntry[]; label: string; tag?: string; quantity?: number; specs?: string; hasQuantity: boolean; hasSpecs: boolean; hasPrice: boolean; hasDelivery: boolean; hasPayment: boolean; code?: string; verifiedUnitCost?: number }[];
  onApplySpecs: (key: string, item: SuggestedItem) => void;
  onApplyPrice: (key: string, margin: number) => void;
  onUndo?: () => void;
}

const MATCH_LABEL: Record<SuggestedItem['match'], { text: string; className: string }> = {
  exact: { text: 'موجود در انبار', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  close: { text: 'کالا هست، این پیکربندی نه', className: 'bg-amber-50 text-amber-700 border-amber-200' },
  new: { text: 'در انبار تعریف نشده', className: 'bg-slate-100 text-slate-600 border-slate-200' },
};

export default function ProductAdvisorModal({ open, onClose, onAdd, currency, discountPercent, projectId, quoteId, draftId, rows, onRecordDifference, onApplySpecs, onApplyPrice, onUndo, preview, undoRow, offerCost, canPrice }: Props) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [targetRow, setTargetRow] = useState("");
  const [project, setProject] = useState<ProjectHandoff>();
  const [sourceError, setSourceError] = useState("");
  const [extra, setExtra] = useState("");
  const [html, setHtml] = useState("");
  const openPreview = async () => {
    try {
      const document = await preview();
      if (document) setHtml(document);
      else window.alert("پیش‌نمایش در دسترس نیست.");
    } catch { window.alert("ساخت پیش‌نمایش ناموفق بود."); }
  };
  const [margin, setMargin] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [documentMemory, setDocumentMemory] = useState<AssistantDocumentMemory>();
  const [savedDocuments, setSavedDocuments] = useState<string[]>([]);
  const scoped = !!(projectId || quoteId || draftId);
  const [loading, setLoading] = useState(scoped);
  const [sessionError, setSessionError] = useState("");
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<{ index: number; total: number }>();
  const [added, setAdded] = useState<Set<string>>(new Set());
  const pending = useRef(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
  }, [turns, busy]);

  useEffect(() => {
    if (!open || !scoped) return;
    let active = true;
    setLoading(true);
    setSourceError("");
    setProject(undefined);
    if (projectId) void assistantApi.handoff(projectId).then(data => { if (active) setProject(data); })
      .catch(() => { if (active) setSourceError("منابع پروژه و استعلام بارگذاری نشد."); });
    setSessionError("");
    void assistantApi.advisorSession({ projectId, quoteId, draftId }).then(session => {
      if (!active) return;
      setTurns(session.turns);
      const lastKey = [...session.turns].reverse().find(t => t.targetKey)?.targetKey;
      if (lastKey) setTargetRow(lastKey);
      setSavedDocuments(session.documents);
    }).catch((err: unknown) => {
      if (active) setSessionError(err instanceof ApiError ? err.message : "گفتگوی ذخیره‌شده باز نشد.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, scoped, projectId, quoteId, draftId, reload]);

  const attach = (list: FileList | null) => {
    const selected = Array.from(list ?? []);
    const problem = selected.map(scoped ? advisorLibraryAttachmentProblem : assistantAttachmentProblem).find(Boolean);
    const batch = [...files, ...selected];
    if (problem || (!scoped && batch.length > MAX_ADVISOR_ATTACHMENTS)) {
      window.alert(problem || 'در هر پیام حداکثر ۱۰ فایل پیوست کنید.');
      return;
    }
    if (!scoped && batch.reduce((total, file) => total + file.size, 0) > MAX_ASSISTANT_ATTACHMENT_BATCH_BYTES) {
      window.alert('حجم مجموع فایل‌ها نباید بیشتر از ۳۶ مگابایت باشد.');
      return;
    }
    setFiles(batch);
  };

  const send = useCallback(async (text: string) => {
    const question = text.trim();
    if ((!question && files.length === 0) || pending.current || busy || loading || sessionError) return;
    const reference = referencedLine(question);
    const index = reference !== undefined ? reference - 1 : rows.findIndex(row => row.key === targetRow);
    if (reference !== undefined && !rows[index]) { window.alert("شمارهٔ ردیف در پیش‌فاکتور وجود ندارد."); return; }
    if (reference !== undefined) { setTargetRow(rows[index].key); setExtra(""); }
    if (!files.length && /برگردان|برگردون|واگرد|لغو تغییر|\bundo\b/i.test(question) && /تغییر|ردیف|سطر|واگرد|\bundo\b/i.test(question)) {
      const restored = undoRow(reference !== undefined ? rows[index].key : undefined);
      setTurns(old => [...old, { role: "user", content: question }, { role: "assistant", content: restored ? "تغییر روی فرم برگشت." : "تغییر قابل برگشتی برای این ردیف پیدا نشد." }]);
      setDraft("");
      return;
    }
    if (!files.length && /پیش[‌ ]?نمایش/.test(question) && question.length < 55 && !/قیمت|مغایرت|محاسبه|تغییر/.test(question)) {
      setDraft("");
      await openPreview();
      return;
    }
    pending.current = true;

    const asked = question || 'درخواست مشتری در فایل‌های پیوست است.';
    const selected = rows[index];
    const specLimit = Math.max(280, Math.min(4000, Math.floor(12000 / Math.max(1, rows.length))));
    const form = JSON.stringify({
      selected: selected ? { line: index + 1, requestKey: selected.requestKey, code: selected.code, tag: selected.tag,
        specs: selected.specs?.slice(0, 5000), quantity: selected.quantity, decision: selected.decision,
        deviations: selected.deviations, costAvailable: !!selected.verifiedUnitCost,
        request: project?.needs.find(n => n.key === selected.requestKey),
        supplierOffers: canPrice ? project?.offers.filter(o => offerMatches(selected, o, quoteId)).slice(0, 8) : undefined,
      } : undefined,
      currency, discountPercent,
      rows: rows.map((r,i) => ({ line: i + 1, name: r.label.slice(0,120), tag: r.tag?.slice(0,100), code: r.code, quantity: r.quantity,
        specs: r.specs?.slice(0, specLimit), specsShortened: (r.specs?.length ?? 0) > specLimit,
        requestKey: r.requestKey, hasDelivery: r.hasDelivery, hasPrice: r.hasPrice, hasPayment: r.hasPayment })),
    });
    const history: Turn[] = [...turns, { role: 'user', content: asked }];
    setTurns(history);
    setDraft('');
    const sending = files;
    setBusy(true);

    const fileNotices: NonNullable<AdvisorAnswer["attachments"]> = [];
    try {
      if (scoped) {
        let savedUploadCount = 0;
        for (const [index, file] of sending.entries()) {
          setUploading({ index: index + 1, total: sending.length });
          try {
            const saved = await assistantApi.addAdvisorFile(file, { projectId, quoteId, draftId });
            savedUploadCount++;
            fileNotices.push(saved.document);
            setSavedDocuments(saved.documents);
            setFiles(current => current.filter(entry => entry !== file));
          } catch (error) {
            fileNotices.push({ name: file.name, read: false,
              problem: error instanceof ApiError ? error.message : "فایل ذخیره نشد. برای بارگذاری دوباره در فهرست پیوست‌ها باقی مانده است." });
          }
        }
        setUploading(undefined);
        if (!question && sending.length && savedUploadCount === 0) {
          setTurns(prev => [...prev, { role: "assistant", content: "بارگذاری پیوست‌ها انجام نشد.", attachments: fileNotices, failed: true }]);
          return;
        }
      }
      const answer: AdvisorAnswer = await assistantApi.advise(
        history.filter(t => !t.failed).map(t => ({ role: t.role, content: t.content })),
        scoped ? [] : sending, { documentId: documentMemory?.id, projectId, quoteId, draftId, form, targetKey: selected?.key },
      );
      if (answer.margin !== undefined) setMargin(String(answer.margin));
      if (answer.documentMemory) setDocumentMemory(answer.documentMemory);
      if (answer.savedDocuments) setSavedDocuments(answer.savedDocuments);
      if (!scoped && (answer.ok || answer.documentMemory || answer.savedNewFiles)) setFiles([]);
      const attachmentStatus = [...fileNotices, ...(answer.attachments ?? []).filter(file => !fileNotices.some(saved => saved.name === file.name && saved.problem === file.problem))];
      setTurns((prev) => [...prev, answer.ok
        ? {
            role: 'assistant',
            content: answer.reply ?? '',
            items: answer.items,
            margin: answer.margin,
            targetKey: answer.targetKey ?? selected?.key,
            attachments: attachmentStatus,
          }
        : {
            role: 'assistant',
            content: answer.error ?? 'پاسخی دریافت نشد.',
            attachments: attachmentStatus,
            failed: true,
          }]);
    } catch (err) {
      setTurns((prev) => [...prev, {
        role: 'assistant',
        content: err instanceof ApiError ? err.message : 'ارتباط با دستیار برقرار نشد.',
        failed: true,
        attachments: fileNotices,
      }]);
    } finally {
      pending.current = false;
      setUploading(undefined);
      setBusy(false);
    }
  }, [busy, files, turns, documentMemory, scoped, projectId, quoteId, draftId, loading, sessionError, rows, targetRow, project, currency, discountPercent, canPrice, undoRow, preview]);

  const newConversation = async () => {
    if (scoped) {
      if (!window.confirm("با شروع گفتگوی جدید، پیام‌ها و فایل‌های این گفتگو پاک می‌شوند. ادامه می‌دهید؟")) return;
      setBusy(true);
      try { await assistantApi.advisorSession({ projectId, quoteId, draftId }, true); }
      catch (err) { setSessionError(err instanceof ApiError ? err.message : "شروع گفتگوی تازه انجام نشد."); return; }
      finally { setBusy(false); }
      setSavedDocuments([]);
      setSessionError("");
    }
    setTurns([]);
    setDraft('');
    setFiles([]);
    setDocumentMemory(undefined);
    setAdded(new Set());
  };

  if (!open) return null;

  const selectedRow = rows.find(row => row.key === targetRow);
  const today = getTodayShamsi();
  const offers = selectedRow && canPrice ? project?.offers.filter(o => offerMatches(selectedRow, o, quoteId)) ?? [] : [];
  const differences = (row: Props["rows"][number]) => unrecordedDifferences(
    project?.needs.find(n => n.key === row.requestKey)?.requirement?.specs ?? "", row.specs ?? "", row.deviations);
  const missingFor = (row: Props["rows"][number]) => {
    const need = project?.needs.find(item => item.key === row.requestKey);
    const matching = project?.offers.filter(o => offerMatches(row, o, quoteId)) ?? [];
    const expired = matching.some(o => o.validUntil && o.validUntil < today);
    return [
      need && need.quantity !== row.quantity && "تعداد متفاوت با درخواست",
      need?.tagNumber?.trim() && !row.tag?.trim() && "تگِ ثبت‌شده در درخواست پروژه وارد نشده است",
      ...(need?.requirement?.issues ?? []), ...(row.decision?.issues ?? []),
      differences(row).length > 0 && "تفاوت مشخصات ثبت‌نشده",
      expired && "آفر منقضی",
      row.decision?.orderCode && !row.decision.sources.some(s => s.field === "orderCode") && "مرجع کد سفارش",
    ];
  };
  const checklist = rows.map((row, index) => ({
    index, missing: [
      ...missingFor(row),
      !row.hasQuantity && "تعداد",
      !row.hasSpecs && "مشخصات فنی", !row.hasPrice && "قیمت", !row.hasDelivery && "زمان تحویل",
      !row.hasPayment && "شرایط پرداخت",
    ].filter(Boolean).join("، "),
  })).filter(row => row.missing);
  const keyOf = (turnIndex: number, itemIndex: number) => `${turnIndex}:${itemIndex}`;

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4" dir="rtl">
      <div className="bg-white rounded-2xl w-full max-w-4xl h-[88vh] shadow-xl border border-slate-100 flex flex-col overflow-hidden">

        {html && <div className="absolute inset-2 z-50 overflow-auto rounded-xl bg-white p-3">
          <button type="button" className="mb-2 rounded border p-2 text-sm" onClick={() => setHtml("")}>بازگشت به گفتگو</button>
          <DocumentPreview html={html}/>
        </div>}
        <div className="flex justify-between items-center p-4 border-b border-slate-150 bg-gradient-to-l from-indigo-50/60 to-white">
          <div className="flex items-center gap-2">
            <span className="p-1.5 rounded-xl bg-indigo-100 text-indigo-600"><Bot size={16} /></span>
            <div>
              <h3 className="font-bold text-slate-800 text-sm">راهنمای هوش مصنوعی انتخاب کالا</h3>
              <p className="text-[10px] text-slate-500 mt-0.5">
                درخواست مشتری و فایل‌هایش را بفرستید تا اقلام مناسب پیشنهاد شود
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {turns.length > 0 && <button type="button" disabled={busy} onClick={newConversation} className="rounded-lg border border-slate-200 px-2 py-1 text-xs text-indigo-700 disabled:opacity-50">گفتگوی جدید</button>}
            <button type="button" disabled={busy} onClick={onClose} aria-label="بستن" className="text-slate-400 hover:text-slate-600">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {turns.length === 0 && (
            <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-150 rounded-xl p-4 leading-6">
              <p className="flex items-center gap-1.5 font-bold text-slate-700 mb-1.5">
                <Sparkles size={13} className="text-indigo-400" />
                چطور کار می‌کند
              </p>
              <p>
                درخواست مشتری را بنویسید — یا فایلش را پیوست کنید (PDF، تصویر، اکسل) — و
                بگویید چه می‌خواهد. کالاهای انبار بر اساس <span className="font-bold">مقادیر ویژگی‌ها</span>{' '}
                جستجو می‌شوند، نه فقط نام، پس SKU درست پیدا می‌شود.
              </p>
              <p className="mt-1.5">
                کنار هر پیشنهاد دکمه‌ی «افزودن به ردیف» هست. مشخصات فنی، SKU و تصویر در ردیف
                می‌نشیند و شما فقط قیمت و تعداد را می‌زنید.
              </p>
            </div>
          )}

          {turns.map((turn, turnIndex) => {
            const priceRow = turn.margin !== undefined ? rows.find(row => row.key === turn.targetKey) : undefined;
            const price = turn.margin !== undefined ? advisorPriceBeforeTax(priceRow?.verifiedUnitCost, turn.margin, currency === "ریال", discountPercent) : null;
            return (
            <div key={turnIndex} className="space-y-2">
              <div className={turn.role === 'user' ? 'flex justify-start' : 'flex justify-end'}>
                <div className={`min-w-0 max-w-full sm:max-w-[85%] rounded-2xl px-3 py-2 text-xs leading-6 ${
                  turn.role === 'user'
                    ? 'bg-slate-100 text-slate-800'
                    : turn.failed
                      ? 'bg-rose-50 text-rose-700 border border-rose-100'
                      : 'bg-indigo-50/70 text-slate-800 border border-indigo-100'
                }`}>
                  {turn.role === 'assistant' && !turn.failed
                    ? <AssistantMarkdown text={turn.content} />
                    : <p className="whitespace-pre-wrap break-words" dir="auto">{turn.content}</p>}
                </div>
              </div>

              {/* What was actually read out of each file — a file silently
                  ignored is worse than one that was never attached. */}
              {turn.attachments?.filter((a) => !a.read || a.problem).map((a, index) => (
                <p key={`${a.name}:${index}`} className="text-[10px] text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-2.5 py-1.5 leading-5">
                  <AlertTriangle size={11} className="inline ml-1" />
                  <span className="font-bold">{a.name}</span>: {a.problem}
                </p>
              ))}

              {turn.margin !== undefined && (price === null ? (
                <p className="text-xs text-amber-800">برای محاسبه، ردیف و بهای واحد آن را بررسی کنید.</p>
              ) : (
                <div className="flex flex-wrap items-center gap-2 rounded-lg bg-sky-50 p-2 text-xs">
                  <span>حاشیه {formatMoney(turn.margin)}٪ · قیمت واحد پیش از تخفیف و مالیات {formatMoney(price)} {currency}</span>
                  <button type="button" disabled={busy} className="rounded-lg border px-2 py-1" onClick={() => onApplyPrice(priceRow!.key, turn.margin!)}>اعمال قیمت به ردیف</button>
                </div>
              ))}
              {turn.items?.map((item, itemIndex) => {
                const cardKey = keyOf(turnIndex, itemIndex);
                const badge = MATCH_LABEL[item.match];
                const isAdded = added.has(cardKey);

                return (
                  <div key={cardKey} className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                    {/* The printed line's own two columns, in the same order. */}
                    <div className="grid grid-cols-3 bg-slate-50 border-b border-slate-150 text-[11px] font-bold text-slate-600">
                      <div className="p-2 text-center border-l border-slate-150">تصویر کالا</div>
                      <div className="col-span-2 p-2 text-center">نوع کالا و مشخصات فنی</div>
                    </div>

                    <div className="grid grid-cols-3">
                      <div className="p-3 border-l border-slate-100 flex items-start justify-center">
                        {item.imageUrl ? (
                          <img
                            src={item.imageUrl}
                            alt={item.productName}
                            className="max-h-28 object-contain rounded-lg border border-slate-100"
                          />
                        ) : (
                          <span className="text-[10px] text-slate-300 flex flex-col items-center gap-1 pt-4">
                            <Package size={22} />
                            بدون تصویر
                          </span>
                        )}
                      </div>

                      <div className="col-span-2 p-3">
                        <p className="font-bold text-slate-800 text-sm">{item.productName}</p>
                        <div className="border-t border-slate-150 my-2" />
                        <div className="space-y-0.5" dir="ltr">
                          {item.specs.map((spec, i) => (
                            <p key={i} className="text-[11px] text-slate-700 leading-5 text-left">
                              {spec.label}: {spec.value}
                            </p>
                          ))}
                          {item.notes.map((note, i) => (
                            <p key={`n${i}`} className="text-[11px] text-slate-500 leading-5 text-left">
                              {note.startsWith('*') ? note : `* ${note}`}
                            </p>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="px-3 py-2 border-t border-slate-150 bg-slate-50/60 flex flex-wrap items-center gap-2">
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${badge.className}`}>
                        {badge.text}
                      </span>
                      {item.sku && (
                        <span className="text-[10px] font-mono text-slate-600 bg-white border border-slate-200 rounded px-1.5 py-0.5" dir="ltr">
                          {item.sku}
                        </span>
                      )}
                      {item.match === 'exact' && item.stockLevel !== undefined && (
                        <span className="text-[10px] text-slate-500">
                          موجودی: {formatMoney(item.stockLevel)}
                        </span>
                      )}
                      {!!item.priceRial && (
                        <span className="text-[10px] text-slate-500">
                          قیمت پایه: {formatMoney(item.priceRial)} ریال
                        </span>
                      )}

                      {(item.orderCode || !!item.sources?.length || !!item.deviations?.length || !!item.issues?.length) && (
                        <div className="w-full space-y-1 text-xs">
                          {item.orderCode && <p>کد سفارش <bdi>{item.orderCode}</bdi></p>}
                          {item.sources?.map((source, index) => <p key={index}><bdi>{source.field}</bdi> · {source.file} · {source.location}</p>)}
                          {item.deviations?.map((entry, index) => <p key={index} className="text-amber-800">درخواست {entry.requested} · پیشنهاد {entry.offered}</p>)}
                          {item.issues?.map((issue, index) => <p key={index} className="text-amber-800">{issue}</p>)}
                        </div>
                      )}
                      {turn.targetKey && rows.some(row => row.key === turn.targetKey) && (
                        <button type="button" disabled={busy} className="rounded-lg border border-indigo-200 px-2 py-1 text-xs text-indigo-700"
                          onClick={() => onApplySpecs(turn.targetKey!, item)}>انتقال به ردیف {rows.findIndex(row => row.key === turn.targetKey) + 1}</button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          if (pending.current) return;
                          pending.current = true;
                          setBusy(true);
                          try {
                            await onAdd(item, turn.targetKey);
                            setAdded(s => new Set(s).add(cardKey));
                          } catch (err) {
                            window.alert(err instanceof Error ? err.message : "دریافت اطلاعات کالا ممکن نشد.");
                          } finally { pending.current = false; setBusy(false); }
                        }}
                        className={`mr-auto px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1 ${
                          isAdded
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-sky-500 hover:bg-sky-600 text-white'
                        }`}
                      >
                        <PlusCircle size={13} />
                        {isAdded ? 'افزوده شد — دوباره؟' : 'افزودن به ردیف پیش‌فاکتور'}
                      </button>
                    </div>

                    {item.reason && (
                      <p className="px-3 pb-2 text-[10px] text-slate-500 leading-5">{item.reason}</p>
                    )}
                    {item.match !== 'exact' && (
                      <p className="px-3 pb-2 text-[10px] text-amber-700 leading-5">
                        این قلم به‌صورت متن آزاد به پیش‌فاکتور اضافه می‌شود؛ برای داشتن SKU،
                        کالا را در انبار تعریف کنید.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
            );
          })}

          {busy && (
            <div className="flex justify-end">
              <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 bg-slate-50 border border-slate-150 rounded-2xl px-3 py-2">
                <Loader2 size={12} className="animate-spin" />
                در حال بررسی درخواست و جستجوی انبار…
              </span>
            </div>
          )}
          <div ref={endRef} />
        </div>

        <div className="max-h-[45dvh] overflow-y-auto border-t border-slate-150 p-3 space-y-2">
          <button type="button" className="ml-2 rounded-lg border px-2 py-1 text-xs text-indigo-700" onClick={openPreview}>پیش‌نمایش فرم</button>
          {sourceError && <p className="text-xs text-amber-800">{sourceError}</p>}
          {onUndo && <button type="button" disabled={busy} onClick={onUndo} className="rounded-lg border px-2 py-1 text-xs text-indigo-700">برگرداندن آخرین تغییر فرم</button>}
          {!!rows.length && (
            <label className="flex flex-wrap items-center gap-2 text-xs text-slate-700">ردیف پیش‌فاکتور
              <select value={targetRow} onChange={event => { setTargetRow(event.target.value); setMargin(""); setExtra(""); }} className="max-w-full rounded border p-1">
                <option value="">بدون انتخاب ردیف</option>
                {rows.map((row, index) => <option key={row.key} value={row.key}>{index + 1}. {row.label || "بدون عنوان"}</option>)}
              </select>
            </label>
          )}
          {!!checklist.length && (
            <details className="max-h-28 overflow-y-auto text-xs text-amber-800">
              <summary>{checklist.length} ردیف نیاز به بررسی دارد</summary>
              <ul className="space-y-0.5 px-2 pt-1">{checklist.map(({ index, missing }) =>
                <li key={rows[index].key}>ردیف {index + 1} · {missing}</li>)}</ul>
            </details>
          )}
          {selectedRow && differences(selectedRow).map(entry =>
            <div key={entry.requested} className="flex flex-wrap items-center gap-2 text-xs text-amber-800">
              <span>درخواست <bdi>{entry.requested}</bdi> · پیشنهاد <bdi>{entry.offered}</bdi></span>
              <button type="button" disabled={busy} className="underline" onClick={() => onRecordDifference(selectedRow.key, entry)}>ثبت مغایرت</button>
            </div>)}
          {selectedRow && offers.length > 0 && <details open className="space-y-2 rounded-lg bg-slate-50 p-2 text-xs">
            <summary>قیمت‌های استعلام همین ردیف پس از تخفیف</summary>
            <label>هزینهٔ اضافی هر واحد ({currency}) <input className="w-28 rounded border p-1" inputMode="decimal" value={extra} onChange={e => setExtra(e.target.value)} placeholder="۰"/></label>
            {offers.map(offer => {
              const amount = Number(toLatinDigits(extra).replace("٫",".").replace(/[,٬]/g,""));
              const cost = offerCost(selectedRow.key, offer, amount, false);
              const mismatch = offer.partNumber && selectedRow.code && comparableCode(offer.partNumber) !== comparableCode(selectedRow.code);
              const expired = offer.validUntil && offer.validUntil < today;
              return <div key={offer.id} className="space-y-1 rounded-lg border bg-white p-2">
                <p>{offer.supplier} · {offer.date} · {offer.name} · {offer.partNumber} · {formatMoney(offer.price)} {offer.currency} · تحویل {offer.delivery || "نامشخص"} · اعتبار {offer.validUntil || "نامشخص"}</p>
                {expired || mismatch || !cost ? <p className="text-amber-800">{expired ? "اعتبار آفر تمام شده" : mismatch ? "کد مدل متفاوت است" : "نرخ و هزینه را بررسی کنید"}</p> :
                  <button type="button" className="font-bold text-indigo-700" onClick={() => offerCost(selectedRow.key, offer, amount, true)}>اعمال بهای واحد {formatMoney(cost)} {currency}</button>}
              </div>;
            })}
          </details>}
          {canPrice && discountPercent > 0 && <p className="text-xs">مبنای حاشیه سود، فروش پس از {formatMoney(discountPercent)}٪ تخفیف و پیش از مالیات است.</p>}
          {!!selectedRow?.verifiedUnitCost && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
              <label>حاشیه سود هدف (%) <input inputMode="decimal" value={margin} onChange={event => setMargin(event.target.value)}
                className="w-20 rounded border p-1" /></label>
              {margin.trim() && (() => {
                const value = advisorPriceBeforeTax(selectedRow.verifiedUnitCost,
                  Number(toLatinDigits(margin).replace("٫", ".")), currency === "ریال", discountPercent);
                return value === null
                  ? <span className="text-rose-700">حاشیه و تخفیف باید از صفر تا کمتر از ۱۰۰ باشند.</span>
                  : <span>قیمت واحد پیش از تخفیف و مالیات {formatMoney(value)} {currency} <button type="button" disabled={busy} className="underline" onClick={() =>
                    onApplyPrice(selectedRow.key, Number(toLatinDigits(margin).replace("٫", ".")))}>اعمال به ردیف</button></span>;
              })()}
            </div>
          )}
          {loading && <p className="text-xs text-slate-500">در حال باز کردن گفتگوی پروژه…</p>}
          {sessionError && <p role="alert" className="text-xs text-rose-700">{sessionError} <button type="button" onClick={() => setReload(value => value + 1)} className="underline">بازخوانی</button></p>}
          {uploading && <p role="status" className="text-xs text-indigo-700">در حال افزودن فایل {uploading.index} از {uploading.total}</p>}
          {!!savedDocuments.length && <details className="text-xs text-indigo-700">
            <summary>{savedDocuments.length} فایل در این گفتگو</summary>
            <ul className="max-h-24 overflow-y-auto break-words">{savedDocuments.map((name, index) =>
              <li key={index}><bdi>{name}</bdi></li>)}</ul>
          </details>}
          {documentMemory && <p className="break-words text-[11px] text-indigo-700">فایل‌های همین گفتگو <bdi>{documentMemory.files.join('، ')}</bdi></p>}
          {files.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {files.map((file, index) => (
                <span key={index} className="text-[10px] bg-slate-100 border border-slate-200 rounded-lg px-2 py-1 flex items-center gap-1">
                  <Paperclip size={10} className="text-slate-400" />
                  {file.name}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setFiles((c) => c.filter((_, n) => n !== index))}
                    className="text-slate-400 hover:text-rose-600"
                  >
                    <X size={10} />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="flex items-end gap-2">
            <label className="px-2.5 py-2 border border-slate-200 rounded-xl text-slate-500 hover:text-sky-600 hover:border-sky-300 cursor-pointer shrink-0">
              <Paperclip size={15} />
              <input
                type="file"
                multiple
                disabled={busy}
                aria-label="پیوست فایل درخواست"
                className="hidden"
                onChange={(e) => { void attach(e.target.files); e.target.value = ''; }}
              />
            </label>

            <textarea
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send(draft);
                }
              }}
              placeholder={`درخواست مشتری… (واحد پول سند: ${currency})`}
              className="flex-1 border border-slate-200 rounded-xl px-3 py-2 text-xs resize-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 outline-none"
            />

            <button
              type="button"
              disabled={busy || (!draft.trim() && files.length === 0)}
              onClick={() => void send(draft)}
              className="px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold disabled:opacity-40 flex items-center gap-1.5 shrink-0"
            >
              <Send size={13} />
              بررسی کن
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
