// Radiation fraction dates and dose checks (pure functions, no imports).
// This file exists twice and must stay identical (a frontend test compares them):
//   plugins/oncology/backend/src/fraction-schedule.ts
//   frontend/src/plugins/oncology/lib/fraction-schedule.ts

export const FRACTION_PATTERNS = [
  { value: 'weekdays', label: 'Monday to Friday' },
  { value: 'twice_daily', label: 'Twice daily, Monday to Friday' },
  { value: 'alternate_days', label: 'Alternate days' },
  { value: 'every_n_days', label: 'Every N days' },
  { value: 'selected_weekdays', label: 'Selected weekdays' },
] as const;
export type FractionPattern = (typeof FRACTION_PATTERNS)[number]['value'];

export interface SchedulePattern {
  pattern: FractionPattern;
  /** every_n_days: days between fractions. */
  everyNDays?: number;
  /** selected_weekdays: 0 = Sunday … 6 = Saturday. */
  weekdays?: number[];
  /** twice_daily: least hours between the two fractions of a day. */
  minGapHours?: number;
  /** Dates (YYYY-MM-DD) with no treatment. */
  holidays?: string[];
}

export interface PlannedFraction { fractionNumber: number; date: string; session: 1 | 2; dose: number; cumulativeDose: number }

export const DEFAULT_PATTERN: SchedulePattern = { pattern: 'weekdays', holidays: [] };
export const DEFAULT_MIN_GAP_HOURS = 6;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDate = (v: unknown): v is string =>
  typeof v === 'string' && DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

export function shiftDate(iso: string, days: number): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const isWeekend = (iso: string) => weekday(iso) === 0 || weekday(iso) === 6;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Validates a client-supplied pattern; blank input means Monday to Friday. */
export function parsePattern(input: unknown): { value: SchedulePattern; errors: string[] } {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const errors: string[] = [];
  const pattern = (raw.pattern ?? 'weekdays') as FractionPattern;
  if (!FRACTION_PATTERNS.some((p) => p.value === pattern)) errors.push('Unknown treatment pattern');
  const holidays = [...new Set((Array.isArray(raw.holidays) ? raw.holidays : []).map(String))].sort();
  const badHoliday = holidays.find((h) => !isIsoDate(h));
  if (badHoliday) errors.push(`Holiday "${badHoliday}" is not a date`);
  const value: SchedulePattern = { pattern, holidays };
  if (pattern === 'every_n_days') {
    value.everyNDays = Number(raw.everyNDays);
    if (!Number.isInteger(value.everyNDays) || value.everyNDays < 1 || value.everyNDays > 30) errors.push('Days between fractions must be from 1 to 30');
  }
  if (pattern === 'selected_weekdays') {
    value.weekdays = [...new Set((Array.isArray(raw.weekdays) ? raw.weekdays : []).map(Number))]
      .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b);
    if (!value.weekdays.length) errors.push('Choose at least one weekday');
  }
  if (pattern === 'twice_daily') {
    value.minGapHours = raw.minGapHours == null || raw.minGapHours === '' ? DEFAULT_MIN_GAP_HOURS : Number(raw.minGapHours);
    if (!(value.minGapHours >= 4 && value.minGapHours <= 12)) errors.push('Gap between the two daily fractions must be from 4 to 12 hours');
  }
  return { value, errors };
}

export const sessionsPerDay = (p: SchedulePattern) => (p.pattern === 'twice_daily' ? 2 : 1);

/** Whether the pattern allows treatment on a date at all (interval patterns skip only weekends and holidays). */
export function isTreatmentDate(iso: string, p: SchedulePattern): boolean {
  if (p.holidays?.includes(iso)) return false;
  if (p.pattern === 'selected_weekdays') return (p.weekdays ?? []).includes(weekday(iso));
  return !isWeekend(iso);
}

/**
 * The next `count` treatment dates from `start`. Interval patterns count from the
 * previous fraction; when that lands on a weekend or holiday the fraction moves
 * to the next working day.
 */
export function treatmentDates(start: string, count: number, p: SchedulePattern): string[] {
  const dates: string[] = [];
  const step = p.pattern === 'alternate_days' ? 2 : p.pattern === 'every_n_days' ? (p.everyNDays ?? 1) : 1;
  let d = start;
  // Guard: a pattern whose every date is a holiday would never end
  for (let i = 0; i < 4000 && dates.length < count; i++) {
    if (isTreatmentDate(d, p)) { dates.push(d); d = shiftDate(d, step); } else d = shiftDate(d, 1);
  }
  return dates;
}

export function planFractions(opts: {
  startDate: string; count: number; dosePerFraction: number; pattern: SchedulePattern;
  firstNumber?: number; dosePlannedBefore?: number;
}): PlannedFraction[] {
  const { startDate, count, dosePerFraction, pattern, firstNumber = 1, dosePlannedBefore = 0 } = opts;
  const perDay = sessionsPerDay(pattern);
  const dates = treatmentDates(startDate, Math.ceil(count / perDay), pattern);
  return Array.from({ length: Math.min(count, dates.length * perDay) }, (_, i) => ({
    fractionNumber: firstNumber + i,
    date: dates[Math.floor(i / perDay)]!,
    session: ((i % perDay) + 1) as 1 | 2,
    dose: dosePerFraction,
    cumulativeDose: round2(dosePlannedBefore + dosePerFraction * (i + 1)),
  }));
}

export const plannedEndDate = (startDate: string, count: number, pattern: SchedulePattern): string | undefined =>
  planFractions({ startDate, count, dosePerFraction: 0, pattern }).at(-1)?.date;

/** Rounding allowance: dose per fraction is often written to two decimals (e.g. 2.67 Gy × 15 = 40.05). */
export const doseTolerance = (fractions: number) => Math.max(0.01, 0.005 * fractions) + 1e-9;

/** Why count × dose does not add up to the prescribed total; undefined when it does. */
export function doseMismatch(total: number, perFraction: number, fractions: number): string | undefined {
  const sum = perFraction * fractions;
  if (Math.abs(sum - total) <= doseTolerance(fractions)) return undefined;
  return `${fractions} × ${perFraction} Gy = ${round2(sum)} Gy, but the prescribed total is ${total} Gy`;
}

/** Techniques that make sense for a modality. A modality not listed here is not restricted. */
export const TECHNIQUES_BY_MODALITY: Record<string, string[]> = {
  PHOTON: ['3DCRT', 'IMRT', 'VMAT', 'SBRT', 'SRS'],
  ELECTRON: ['ELECTRON'],
  PROTON: ['3DCRT', 'IMRT', 'SBRT', 'SRS'],
  BRACHY: ['HDR', 'LDR'],
};

export const techniqueFits = (modality: string, technique: string) =>
  !TECHNIQUES_BY_MODALITY[modality] || TECHNIQUES_BY_MODALITY[modality]!.includes(technique);
