import { useEffect, useRef, useState } from 'react';
import {
  AlignLeft, AlignRight, Bold, ChevronDown, ChevronLeft, Highlighter, ImagePlus, Italic, Palette, Table, Underline,
} from 'lucide-react';
import {
  LTR_ISOLATE, RICH_COLOURS, RICH_MARKS, TABLE_SKELETON, insertBlock, renderRichText,
  lineDirectionPrefixLength, setLineDirection, tableFromPastedText, toggleMark, type LineDirection,
} from '../utils/richText';
import { SPEC_IMAGE_ACCEPT, specImageLine } from '../utils/specImages';

/**
 * A plain textarea with a small formatting toolbar and a live preview.
 *
 * Not a WYSIWYG editor, on purpose. The field it edits is read line by line by
 * the product configurator and is interpolated into the printed document, so
 * what is stored has to stay plain text — the toolbar writes markers and
 * `renderRichText` turns them into HTML at the one place that prints them. The
 * preview is there because a marker somebody cannot see the effect of is a
 * marker they will not trust.
 */

const ICONS = {
  bold: Bold,
  underline: Underline,
  italic: Italic,
  highlight: Highlighter,
} as const;

interface Props {
  value: string;
  onChange: (next: string) => void;
  /**
   * The **minimum** height, in lines. The box never draws shorter than this,
   * and grows past it to fit what is in it — see `maxRows`.
   */
  rows?: number;
  /**
   * The ceiling the growth stops at, after which the box scrolls like any
   * other textarea.
   *
   * There has to be one: a specification pasted out of a datasheet can run to
   * two hundred lines, and a box that matched it would push every control
   * below it off the screen with no way back but scrolling past the paste.
   */
  maxRows?: number;
  placeholder?: string;
  className?: string;
  /** LTR by default: these are Latin specifications. */
  dir?: 'rtl' | 'ltr';
  /**
   * Passed through to the textarea, so a field the settings screen has marked
   * required is still enforced by the browser — wrapping a control in a
   * component is exactly how that quietly stops happening.
   */
  required?: boolean;
  lineDirections?: boolean;
  uploadSpecImages?: (files: File[]) => Promise<{ urls: string[]; errors: string[] }>;
  /**
   * Whether the print preview folds, and starts folded.
   *
   * Off by default, which is a line's specification: two or three rows, where
   * the preview sits under the box and is read at a glance. The proforma's own
   * «شرایط و توضیحات» is the opposite — twelve rows of validity, delivery,
   * payment and guarantee — so the preview repeated the whole block and
   * doubled the height of the one control people scroll past most, which is
   * how it was reported.
   *
   * It starts **folded** rather than open, because the box above it is already
   * showing the same words: the preview answers «what will the markers look
   * like when this prints», which is a question somebody asks once after
   * formatting something, not on every edit.
   */
  collapsiblePreview?: boolean;
}

export default function RichTextField({
  value, onChange, rows = 2, maxRows = 40, placeholder, className = '',
  dir = 'ltr', required = false, collapsiblePreview = false, lineDirections = false,
  uploadSpecImages,
}: Props) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadPending = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [imageErrors, setImageErrors] = useState<string[]>([]);
  const text = lineDirections ? (value ?? '').replace(/\r\n?/g, '\n') : value ?? '';
  /*
   * Null until somebody presses it, so the *prop* decides until then.
   *
   * `useState(!collapsiblePreview)` reads its argument on the first render
   * only, so a field that became collapsible afterwards would keep whatever it
   * was mounted as — which is the «seeded from a prop» trap wearing the other
   * hat. Holding the press itself and falling back to the prop means the
   * default follows the field and a press always wins.
   */
  const [previewToggled, setPreviewToggled] = useState<boolean | null>(null);
  const [colourOpen, setColourOpen] = useState(false);
  const previewOpen = previewToggled ?? !collapsiblePreview;

  /*
   * The box is as tall as what is in it.
   *
   * `rows` alone is a fixed window: a thirteen-feature specification typed
   * into a two-row box is twelve features the writer cannot see while
   * checking the thirteenth, and the same is true of a document's terms. So
   * `rows` becomes the floor and this grows past it, up to `maxRows`.
   *
   * Measured rather than computed from a line count, because the two callers
   * set different padding and line-height through `className` and a rule that
   * assumed one would be wrong on the other. Height is set to `auto` first so
   * `scrollHeight` reports the content rather than the height already applied
   * — without that the box only ever grows and never shrinks back when text
   * is deleted.
   */
  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const style = window.getComputedStyle(el);
    const border = (parseFloat(style.borderTopWidth) || 0)
      + (parseFloat(style.borderBottomWidth) || 0);

    el.style.height = 'auto';
    /*
     * jsdom reports 0 for every layout figure, so this would set the box to
     * the borders alone and collapse it — `test:ui` renders this component.
     * A measurement of zero means «this environment does not lay out», and
     * the right answer there is to leave the `rows` attribute doing its job.
     */
    if (el.scrollHeight <= 0) {
      el.style.height = '';
      return;
    }

    // `scrollHeight` counts padding and not the border, while `height` under
    // Tailwind's border-box counts both — so the border is added back, or the
    // box is two pixels short and scrolls by exactly that.
    const wanted = el.scrollHeight + border;

    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5 || 16;
    const padding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    const cap = lineHeight * maxRows + padding + border;

    const height = Math.min(wanted, cap);
    el.style.height = `${height}px`;
    // Only once it is capped: a scrollbar on a box that fits its content is a
    // phantom, and on Windows it reserves width and reflows the text under it.
    el.style.overflowY = wanted > cap ? 'auto' : 'hidden';
  }, [value, maxRows, rows]);

  /*
   * After React has written the new value, or the browser puts the caret at the
   * end. Shared by every control that writes into the box.
   *
   * `requestAnimationFrame` is not a global everywhere this renders — the jsdom
   * harness has it on `window` and not on `globalThis` — and a toolbar that
   * throws is worse than one that restores the caret a tick later.
   */
  const restoreCaret = (el: HTMLTextAreaElement, from: number, to: number) => {
    const afterPaint = typeof requestAnimationFrame === "function"
      ? requestAnimationFrame
      : (fn: () => void) => setTimeout(fn, 0);
    afterPaint(() => {
      el.focus();
      el.setSelectionRange(from, to);
    });
  };

  // Leave a line's direction mark outside inline formatting, including when
  // the selection starts before the mark (for example after Select All).
  const inlineSelection = (el: HTMLTextAreaElement) => {
    const offset = lineDirections ? lineDirectionPrefixLength(text.slice(el.selectionStart)) : 0;
    const start = el.selectionStart + offset;
    return { start, end: Math.max(start, el.selectionEnd) };
  };

  /**
   * A colour is a form, not a pair, so it cannot go through `toggleMark`.
   *
   * With nothing selected it writes the brackets and puts the caret inside
   * them — the same thing the symmetric marks do, so the control behaves the
   * way the four beside it already taught somebody it would.
   */
  const applyColour = (name: string) => {
    const el = ref.current;
    if (!el) return;
    const { start, end } = inlineSelection(el);
    const selected = text.slice(start, end);
    const open = `{{${name}:`;
    const next = `${text.slice(0, start)}${open}${selected}}}${text.slice(end)}`;
    onChange(next);
    setColourOpen(false);
    restoreCaret(el, start + open.length, start + open.length + selected.length);
  };

  /** The skeleton, on lines of its own — see `insertBlock`. */
  const applyTable = () => {
    const el = ref.current;
    if (!el) return;
    const next = insertBlock(text, el.selectionStart, el.selectionEnd, TABLE_SKELETON);
    onChange(next.text);
    restoreCaret(el, next.selectionStart, next.selectionEnd);
  };

  const addSpecImages = async (files: File[]) => {
    const area = ref.current;
    if (!uploadSpecImages || !area || uploadPending.current || !files.length) return;
    const { value: original, selectionStart, selectionEnd } = area;
    uploadPending.current = true;
    setUploading(true);
    setImageErrors([]);
    try {
      const { urls, errors } = await uploadSpecImages(files);
      if (ref.current !== area) return;
      setImageErrors(errors);
      if (!urls.length) return;
      const unchanged = area.value === original;
      const start = unchanged ? selectionStart : area.selectionStart;
      const end = unchanged ? selectionEnd : start;
      const next = insertBlock(area.value, start, end, urls.map(specImageLine).join("\n"));
      onChange(next.text);
      restoreCaret(area, next.selectionStart, next.selectionEnd);
    } catch (err) {
      if (ref.current === area) setImageErrors([err instanceof Error ? err.message : "بارگذاری تصویر انجام نشد."]);
    } finally {
      uploadPending.current = false;
      if (ref.current === area) setUploading(false);
    }
  };

  /**
   * A table copied out of Excel, Word or a datasheet.
   *
   * The clipboard's `text/plain` is tab-separated, which renders here as one
   * run-on line — so the paste is intercepted **only when the text really is a
   * table** (`tableFromPastedText` answers null otherwise) and rewritten as the
   * pipe rows this field understands. Every other paste is left to the browser
   * untouched, which is what makes this safe to have on every paste rather than
   * behind a second button nobody would find.
   */
  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const el = ref.current;
    if (!el) return;
    if (uploadSpecImages && e.clipboardData) {
      const files = Array.from(e.clipboardData.files ?? []).filter((file) => file.type.startsWith('image/'));
      const images = files.length ? files : Array.from(e.clipboardData.items ?? [])
        .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
        .flatMap((item) => {
          const file = item.getAsFile();
          return file ? [file] : [];
        });
      if (images.length) {
        e.preventDefault();
        void addSpecImages(images);
        return;
      }
    }
    const asTable = tableFromPastedText(e.clipboardData?.getData('text/plain'));
    if (!asTable) return;
    e.preventDefault();
    const next = insertBlock(text, el.selectionStart, el.selectionEnd, asTable);
    onChange(next.text);
    restoreCaret(el, next.selectionEnd, next.selectionEnd);
  };

  const apply = (token: string, close?: string) => {
    const el = ref.current;
    if (!el) return;
    const { start, end } = inlineSelection(el);
    if (close && text.slice(start, end).includes("\n")) return;
    const next = toggleMark(text, start, end, token, close);
    onChange(next.text);
    restoreCaret(el, next.selectionStart, next.selectionEnd);
  };

  const alignLines = (direction: LineDirection) => {
    const el = ref.current;
    if (!el) return;
    const next = setLineDirection(text, el.selectionStart, el.selectionEnd, direction);
    onChange(next.text);
    restoreCaret(el, next.selectionStart, next.selectionEnd);
  };

  const selectImageLine = (e: React.MouseEvent<HTMLDivElement>) => {
    const button = (e.target as Element).closest<HTMLButtonElement>('button[data-spec-image-line]');
    const area = ref.current;
    if (!button || !area) return;
    const lines = area.value.split('\n');
    const line = Number(button.dataset.specImageLine);
    if (lines[line] === undefined) return;
    const start = line ? lines.slice(0, line).join('\n').length + 1 : 0;
    area.setSelectionRange(start, start + lines[line].length);
    area.focus({ preventScroll: true });
  };

  const preview = renderRichText(text, { lineDirections, specImages: uploadSpecImages ? 'selectable' : undefined });
  // `table` belongs here: a specification that is *only* a pasted table
  // would otherwise draw no preview at all, which reads as the paste having
  // done nothing.
  const formatted = /<(strong|em|span|table|img)\b/.test(preview)
    || (lineDirections && /[\u200e\u200f\u2066]/.test(text));

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-1">
        {RICH_MARKS.map((mark) => {
          const Icon = ICONS[mark.key];
          return (
            <button
              key={mark.key}
              type="button"
              title={mark.label}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => apply(mark.token)}
              className="p-1 rounded border border-slate-200 bg-white text-slate-500 hover:text-sky-600 hover:border-sky-300 transition"
            >
              <Icon size={12} />
            </button>
          );
        })}
        {/*
          A colour is a form and not a pair, so it is one button that opens the
          five it may write rather than five buttons in a row that is already
          four long. The swatches are the allowlist itself — a colour that is
          not in `RICH_COLOURS` prints as the brackets somebody typed, so
          offering one the renderer does not know would be a control that draws
          text nobody meant.
        */}
        <div className="relative">
          <button
            type="button"
            title="رنگ متن"
            id="rich-colour-open"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setColourOpen((open) => !open)}
            className="p-1 rounded border border-slate-200 bg-white text-slate-500 hover:text-sky-600 hover:border-sky-300 transition"
          >
            <Palette size={12} />
          </button>
          {colourOpen && (
            <div className="absolute z-20 top-full mt-1 right-0 flex gap-1 bg-white border border-slate-200 rounded-lg p-1 shadow-sm">
              {Object.entries(RICH_COLOURS).map(([name, hex]) => (
                <button
                  key={name}
                  type="button"
                  title={name}
                  data-rich-colour={name}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => applyColour(name)}
                  className="w-5 h-5 rounded border border-slate-200"
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          title="جدول"
          id="rich-table"
          onMouseDown={(e) => e.preventDefault()}
          onClick={applyTable}
          className="p-1 rounded border border-slate-200 bg-white text-slate-500 hover:text-sky-600 hover:border-sky-300 transition"
        >
          <Table size={12} />
        </button>
        {uploadSpecImages && (
          <>
            <input
              ref={fileInput}
              type="file"
              accept={SPEC_IMAGE_ACCEPT}
              multiple
              hidden
              onChange={(e) => {
                const files = Array.from(e.currentTarget.files ?? []);
                e.currentTarget.value = '';
                void addSpecImages(files);
              }}
            />
            <button
              type="button"
              title="افزودن تصویر به مشخصات فنی"
              disabled={uploading}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => fileInput.current?.click()}
              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-1 text-[10px] text-slate-600 hover:border-sky-300 hover:text-sky-700 disabled:opacity-50"
            >
              <ImagePlus size={12} />
              {uploading ? 'در حال بارگذاری تصویر…' : 'افزودن تصویر'}
            </button>
          </>
        )}
        {lineDirections && (
          <div className="flex items-center gap-1" role="group" aria-label="جهت سطر">
            {([
              { direction: 'rtl', label: 'راست‌چین سطر', Icon: AlignRight },
              { direction: 'ltr', label: 'چپ‌چین سطر', Icon: AlignLeft },
              { direction: 'auto', label: 'جهت خودکار سطر', Icon: null },
            ] as const).map(({ direction, label, Icon }) => (
              <button
                key={direction}
                type="button"
                title={label}
                aria-label={label}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => alignLines(direction)}
                className="p-1 rounded border border-slate-200 bg-white text-slate-500 hover:text-sky-600 hover:border-sky-300 transition"
              >
                {Icon ? <Icon size={12} /> : <span className="block text-[9px] leading-3">خودکار</span>}
              </button>
            ))}
            <button
              type="button"
              title="چپ‌به‌راست کردن عبارت انتخاب‌شده (مثل کد یا بازهٔ عددی)"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => apply(...LTR_ISOLATE)}
              className="p-1 rounded border border-slate-200 bg-white text-slate-500 hover:text-sky-600 hover:border-sky-300 transition"
            >
              <span dir="ltr" className="block text-[9px] leading-3">ABC →</span>
            </button>
          </div>
        )}
        <span className="text-[9px] text-slate-400 mr-1">
          {uploadSpecImages ? 'تصویر یا جدول اکسل را هم می‌توانید اینجا بچسبانید' : 'جدول را می‌توانید از اکسل کپی و اینجا پیست کنید'}
        </span>
      </div>
      {imageErrors.length > 0 && <p role="alert" className="text-xs text-red-700">{imageErrors.join('، ')}</p>}

      <textarea
        ref={ref}
        rows={rows}
        value={text}
        dir={lineDirections ? dir : undefined}
        style={lineDirections ? { unicodeBidi: 'plaintext', textAlign: 'start' } : undefined}
        onChange={(e) => onChange(e.target.value)}
        onPaste={handlePaste}
        placeholder={placeholder}
        required={required}
        className={className}
      />

      {/* Only once there is something to show: an empty box below every line
          would double the height of the grid for nothing. */}
      {formatted && (
        <div className="rounded-lg border border-slate-150 bg-slate-50/70 px-3 py-1.5">
          {collapsiblePreview ? (
            /*
              The heading *is* the control, rather than a chevron beside it: a
              strip that says «پیش‌نمایش چاپ» and does nothing when pressed is
              the commonest way a disclosure goes unnoticed. `type="button"`
              because this sits inside the proforma form and a bare <button>
              submits it.
            */
            <button
              type="button"
              onClick={() => setPreviewToggled(!previewOpen)}
              id="rich-preview-toggle"
              aria-expanded={previewOpen}
              className="w-full flex items-center gap-1 text-[9px] font-bold text-slate-400 hover:text-sky-600 transition"
            >
              {previewOpen ? <ChevronDown size={11} /> : <ChevronLeft size={11} />}
              پیش‌نمایش چاپ
            </button>
          ) : (
            <div className="text-[9px] font-bold text-slate-400 mb-0.5">پیش‌نمایش چاپ</div>
          )}
          {previewOpen && (
            <div
              className="text-xs text-slate-700 leading-relaxed"
              data-rich-preview
              onClick={uploadSpecImages ? selectImageLine : undefined}
              style={{ whiteSpace: 'pre-line', direction: dir, textAlign: dir === 'ltr' ? 'left' : 'right' }}
              dangerouslySetInnerHTML={{ __html: preview }}
            />
          )}
          {uploadSpecImages && /<img\b/.test(preview) && (
            <p className="mt-1 text-[10px] text-slate-500">تصویر را در پیش‌نمایش انتخاب کنید و جهت آن را از نوار ابزار تنظیم کنید.</p>
          )}
        </div>
      )}
    </div>
  );
}
