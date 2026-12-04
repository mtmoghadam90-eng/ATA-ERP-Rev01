export interface DurationReportSummary {
  measured: string;
  unit: string;
  range: { from: string | null; to: string | null; basis: string };
  projectCode: string | null;
  scannedRecords: number;
  truncated: boolean;
  averageDays: number | null;
  medianDays: number | null;
  sampleCount: number;
  missingStartCount: number;
  missingEndCount: number;
  invalidDatesCount: number;
  registrationFallbackCount: number;
  adjustment: {
    method: 'explicit' | 'iqr';
    maxDays: number | null;
    excludedCount: number;
    sampleCount: number;
    averageDays: number | null;
  } | null;
  notes: string[];
}

export interface AssistantDurationReport extends DurationReportSummary {
  id: string;
  projects: boolean;
  showRows?: boolean;
}

export interface DurationReportRow {
  reference: string;
  name?: string;
  from: string | null;
  to: string | null;
  days: number | null;
  state: 'included' | 'excluded' | 'missing_start' | 'missing_end' | 'invalid_dates';
  usedRegistrationDate: boolean;
}

export type DurationReportView = 'all' | 'included' | 'excluded' | 'incomplete';

export interface DurationReportPage {
  rows: DurationReportRow[];
  total: number;
  page: number;
  pageSize: number;
}
