import { useEffect, useRef, useState } from 'react';
import { Megaphone, X } from 'lucide-react';
import { toShamsiStr } from '../dateUtils';
import { toPersianDigits } from '../numUtils';
import { RELEASE_NOTES } from '../releaseNotes';
import { readViewPreferences, writeViewPreferences } from '../utils/viewPreferences';

const SCREEN = 'whats-new';
const DEFAULTS = { lastSeenRelease: 0 };
const latestRelease = RELEASE_NOTES[0]?.id ?? 0;

export default function WhatsNew({ userId }: { userId: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [lastSeenRelease, setLastSeenRelease] = useState(
    () => readViewPreferences(SCREEN, userId, DEFAULTS).lastSeenRelease,
  );
  const hasUnread = latestRelease > lastSeenRelease;

  useEffect(() => {
    const syncReadState = () => {
      setLastSeenRelease(readViewPreferences(SCREEN, userId, DEFAULTS).lastSeenRelease);
    };
    window.addEventListener('storage', syncReadState);
    return () => window.removeEventListener('storage', syncReadState);
  }, [userId]);

  function showReleaseNotes() {
    dialog.current?.showModal();
    // Another tab may already have opened a newer build's release notes.
    const stored = readViewPreferences(SCREEN, userId, DEFAULTS).lastSeenRelease;
    const next = Math.max(lastSeenRelease, stored, latestRelease);
    if (next > stored) writeViewPreferences(SCREEN, userId, { lastSeenRelease: next });
    setLastSeenRelease(next);
  }

  return (
    <>
      <button
        type="button"
        className="relative p-1 text-slate-500 hover:text-sky-600 transition rounded focus-visible:ring-2 focus-visible:ring-sky-500"
        aria-haspopup="dialog"
        aria-controls="whats-new-dialog"
        aria-label={hasUnread ? 'تازه‌ها، به‌روزرسانی خوانده‌نشده' : 'تازه‌ها'}
        onClick={showReleaseNotes}
        title="تازه‌ها"
      >
        <Megaphone size={22} aria-hidden="true" />
        {hasUnread && (
          <span aria-hidden="true" className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-red-500 ring-2 ring-white dark:ring-[var(--bg-card)]" />
        )}
      </button>

      <dialog
        ref={dialog}
        id="whats-new-dialog"
        dir="rtl"
        aria-labelledby="whats-new-title"
        className="m-auto w-[calc(100%_-_2rem)] max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-xl backdrop:bg-slate-950/60"
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
      >
        <div className="flex max-h-[calc(100dvh_-_2rem)] flex-col">
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
            <h2 id="whats-new-title" className="flex items-center gap-2 font-bold">
              <Megaphone size={20} className="text-sky-600 dark:text-sky-400" aria-hidden="true" />
              تازه‌های برنامه
            </h2>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-sky-500"
              aria-label="بستن تازه‌ها"
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>

          <div className="min-h-0 divide-y divide-slate-200 overflow-y-auto overscroll-contain px-4 sm:px-5">
            {RELEASE_NOTES.map((release) => (
              <section key={release.id} className="space-y-3 py-4">
                <h3 className="text-sm font-bold text-slate-700">
                  به‌روزرسانی <time dateTime={release.date}>{toPersianDigits(toShamsiStr(release.date))}</time>
                </h3>
                <ul className="list-disc space-y-3 ps-5 marker:text-sky-500">
                  {release.changes.map((change) => (
                    <li key={change.title}>
                      <p className="text-sm font-semibold text-slate-800">{change.title}</p>
                      <p className="mt-1 text-sm leading-7 text-slate-600">{change.description}</p>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      </dialog>
    </>
  );
}
