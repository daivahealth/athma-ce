import type { AdministrationDetail, DrugPreparationDetail, TreatmentItem } from '@/plugins/oncology/types';

// Rows for the drug-preparation and administration forms. The server checks the
// same things (plugins/oncology/backend/src/administration-rules.ts).

export const chemoItems = (items: TreatmentItem[] | undefined) => (items ?? []).filter((i) => i.kind === 'chemo');

const sameDrug = (a?: string, b?: string) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();

/** One row per ordered drug, keeping whatever was already recorded for it. */
export function administrationRows(items: TreatmentItem[] | undefined, saved: AdministrationDetail[] | undefined): AdministrationDetail[] {
  const pool = [...(saved ?? [])];
  return chemoItems(items).map((item) => {
    const drug = item.drug ?? item.label;
    let idx = pool.findIndex((r) => r.sequence === item.sequence && sameDrug(r.drug, drug));
    // Records saved before rows carried a sequence
    if (idx < 0) idx = pool.findIndex((r) => r.sequence == null && sameDrug(r.drug, drug));
    const row = idx < 0 ? undefined : pool.splice(idx, 1)[0];
    return { plannedDose: item.calculatedDose ?? null, doseUnit: item.calculatedUnit ?? null, ...row, drug, sequence: item.sequence };
  });
}

export type DrugState = 'pending' | 'infusing' | 'paused' | 'completed' | 'stopped';

export function drugState(d: AdministrationDetail): DrugState {
  if (d.stoppedAt) return 'stopped';
  if (d.completedAt) return 'completed';
  if (!d.startedAt) return 'pending';
  const last = d.pauses?.at(-1);
  return last && !last.resumedAt ? 'paused' : 'infusing';
}

/** What is still missing before the day can be completed. */
export function administrationGaps(rows: AdministrationDetail[]): string[] {
  return rows.flatMap((d) => {
    const state = drugState(d);
    if (state === 'pending') return [`${d.drug} has not been started`];
    if (state === 'infusing' || state === 'paused') return [`${d.drug} has not been completed or stopped`];
    if (state === 'stopped' && !d.stopReason?.trim()) return [`${d.drug}: reason for stopping`];
    const given = d.actualDose;
    // A stopped drug may have given nothing, but that has to be stated
    const needsDose = state === 'completed' ? !(Number(given) > 0) : !!d.startedAt && (given == null || !(Number(given) >= 0));
    return needsDose ? [`${d.drug}: dose actually given`] : [];
  });
}

export const preparationComplete = (rows: DrugPreparationDetail[], today: string) =>
  rows.every((r) => r.preparedBy.trim() && r.preparedAt && r.lotNumber?.trim() && r.expiryDate && r.expiryDate >= today);
