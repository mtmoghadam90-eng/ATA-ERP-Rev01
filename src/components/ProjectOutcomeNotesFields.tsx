import { PROJECT_OUTCOME_NOTE_LIMIT, type ProjectOutcomeNotes } from "../utils/projectOutcomeNotes";

const fields = [
  { key: "lossNotes", label: "توضیحات علت باخت پروژه" },
  { key: "cancellationNotes", label: "توضیحات علت لغو پروژه" },
] as const;

export default function ProjectOutcomeNotesFields({ value, showLoss, showCancellation, onChange }: {
  value: ProjectOutcomeNotes;
  showLoss: boolean;
  showCancellation: boolean;
  onChange: (field: keyof ProjectOutcomeNotes, text: string) => void;
}) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {fields.filter(({ key }) => key === "lossNotes" ? showLoss : showCancellation).map(({ key, label }) => (
        <label key={key} className="block space-y-1.5 text-xs font-semibold text-slate-600">
          <span>{label} <span className="font-normal text-slate-500">(اختیاری)</span></span>
          <textarea
            name={key}
            value={value[key] ?? ""}
            onChange={(event) => onChange(key, event.target.value)}
            maxLength={PROJECT_OUTCOME_NOTE_LIMIT}
            rows={3}
            className="block w-full resize-y rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
          />
        </label>
      ))}
    </div>
  );
}
