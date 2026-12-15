import { useId, useState } from "react";
import { Paperclip, Trash2 } from "lucide-react";
import { uploadFile } from "../imageUtils";
import { formatFileSize } from "../utils/attachments";
import {
  MAX_PURCHASE_ORDER_DOCUMENTS, PURCHASE_ORDER_DOCUMENT_FOLDER, PURCHASE_ORDER_DOCUMENT_LABELS,
  type PurchaseOrderDocument,
} from "../utils/purchaseOrderDocuments";

interface Props {
  documents: PurchaseOrderDocument[];
  onChange?: (documents: PurchaseOrderDocument[]) => void;
  onUploading?: (uploading: boolean) => void;
  disabled?: boolean;
}

export default function PurchaseOrderDocuments({ documents, onChange, onUploading, disabled }: Props) {
  const suggestions = useId();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const busy = disabled || uploading;

  const add = async (files: File[]) => {
    if (!onChange || !files.length || busy) return;
    if (files.length + documents.length > MAX_PURCHASE_ORDER_DOCUMENTS) {
      setError(`حداکثر ${MAX_PURCHASE_ORDER_DOCUMENTS.toLocaleString("fa-IR")} مدرک در هر سفارش.`);
      return;
    }
    setError("");
    setUploading(true);
    onUploading?.(true);
    const added: PurchaseOrderDocument[] = [];
    const failed: string[] = [];
    try {
      for (const file of files) {
        try {
          const url = await uploadFile(file, PURCHASE_ORDER_DOCUMENT_FOLDER);
          added.push({ url, name: file.name, size: formatFileSize(file.size), description: "" });
        } catch (err) {
          failed.push(`${file.name} — ${err instanceof Error ? err.message : "بارگذاری ناموفق بود."}`);
        }
      }
      if (added.length) onChange([...documents, ...added]);
      if (failed.length) setError(failed.join("\n"));
    } finally {
      setUploading(false);
      onUploading?.(false);
    }
  };

  if (!onChange && !documents.length) return null;
  return (
    <section className="space-y-3 border-t border-slate-100 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-bold text-slate-800">مدارک حمل و سفارش</h4>
        {onChange && (
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-700">
            <Paperclip size={14} /> {uploading ? "در حال بارگذاری…" : "افزودن مدارک"}
            <input type="file" multiple aria-label="افزودن مدارک سفارش" className="sr-only" disabled={busy}
              onChange={event => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = "";
                void add(files);
              }} />
          </label>
        )}
      </div>
      {error && <p role="alert" className="whitespace-pre-line text-xs text-red-600">{error}</p>}
      {onChange && <datalist id={suggestions}>
        {PURCHASE_ORDER_DOCUMENT_LABELS.map(label => <option key={label} value={label} />)}
      </datalist>}
      {documents.map((doc, index) => (
        <div key={doc.url} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 p-2 text-xs">
          <a href={doc.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 break-all font-medium text-sky-700">
            {doc.name}
          </a>
          {doc.size && <span className="text-slate-500">{doc.size}</span>}
          {onChange ? <>
            <input required aria-label={`نوع مدرک ${doc.name}`} placeholder="نوع مدرک" list={suggestions} maxLength={500}
              value={doc.description} disabled={busy} className="min-w-36 rounded-lg border border-slate-200 p-2"
              onChange={event => onChange(documents.map((item, i) => i === index ? { ...item, description: event.target.value } : item))} />
            <button type="button" aria-label={`برداشتن ${doc.name}`} disabled={busy} className="p-2 text-red-600"
              onClick={() => onChange(documents.filter(item => item.url !== doc.url))}><Trash2 size={15} /></button>
          </> : <span className="rounded bg-slate-100 px-2 py-1 text-slate-700">{doc.description}</span>}
        </div>
      ))}
    </section>
  );
}
