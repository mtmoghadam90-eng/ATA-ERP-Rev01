export const PROJECT_OUTCOME_NOTE_LIMIT = 2000;

export interface ProjectOutcomeNotes {
  lossNotes?: string | null;
  cancellationNotes?: string | null;
}

export function projectOutcomeNotesData(input: ProjectOutcomeNotes): ProjectOutcomeNotes {
  const normalize = (value: string | null) => typeof value === "string"
    ? value.trim().slice(0, PROJECT_OUTCOME_NOTE_LIMIT) || null
    : null;
  return {
    ...(input.lossNotes !== undefined ? { lossNotes: normalize(input.lossNotes) } : {}),
    ...(input.cancellationNotes !== undefined ? { cancellationNotes: normalize(input.cancellationNotes) } : {}),
  };
}
