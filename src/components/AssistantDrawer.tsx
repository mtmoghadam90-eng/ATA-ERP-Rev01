import { useId, useRef, useState, type ReactNode } from 'react';
import { Bot, X } from 'lucide-react';

/** Keep drafts mounted across closes, scoped to the lifetime of this form or session. */
export default function AssistantDrawer({ title, children, compact = false, disabled = false }: {
  title: string;
  children: (close: () => void) => ReactNode;
  compact?: boolean;
  disabled?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [started, setStarted] = useState(false);
  const id = useId();
  const close = () => dialog.current?.close();
  return <>
    <button type="button" title={title} aria-label={title} aria-haspopup="dialog" aria-controls={id}
      disabled={disabled} onClick={() => { setStarted(true); dialog.current?.showModal(); }}
      className="flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-50 p-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50">
      <Bot size={compact ? 17 : 20} aria-hidden />
      <span className={compact ? 'hidden sm:inline' : 'hidden xl:inline'}>{title}</span>
    </button>
    <dialog ref={dialog} id={id} dir="rtl" role="dialog" aria-label={title}
      onClick={e => { if (e.target === e.currentTarget) close(); }}
      className={`assistant-drawer mr-auto ml-0 my-0 h-dvh max-h-dvh w-full overflow-hidden border-0 bg-white p-0 text-slate-800 shadow-xl backdrop:bg-slate-950/40 ${compact ? 'max-w-lg' : 'max-w-5xl'}`}>
      <div className="flex h-full flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b border-slate-200 px-4 py-3">
          <Bot className="text-indigo-600" size={20}/>
          <h2 className="text-sm font-bold">{title}</h2>
          <button type="button" aria-label="بستن" onClick={close} className="mr-auto rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={18}/></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{started && children(close)}</div>
      </div>
    </dialog>
  </>;
}
