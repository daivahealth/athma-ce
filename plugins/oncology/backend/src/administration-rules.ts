import { ChemoOrderRuleError } from './chemo-order-rules';
import type { TreatmentItem } from './treatment-schedule';

// What must be on record before an order can be verified (drug preparation) and
// before a treatment day can be closed (what was actually given). Pure functions.

export interface OrderedDrug { drug: string; sequence: number; calculatedDose?: number | null; calculatedUnit?: string }

export const orderedDrugs = (items: TreatmentItem[]): OrderedDrug[] =>
  items.filter((i) => i.kind === 'chemo').map((i) => ({
    drug: i.drug ?? i.label, sequence: i.sequence,
    ...(i.calculatedDose !== undefined ? { calculatedDose: i.calculatedDose } : {}),
    ...(i.calculatedUnit !== undefined ? { calculatedUnit: i.calculatedUnit } : {}),
  }));

const text = (v: unknown) => String(v ?? '').trim();
const time = (v: unknown) => {
  const t = text(v) ? Date.parse(text(v)) : NaN;
  return Number.isNaN(t) ? null : t;
};
const norm = (s: unknown) => text(s).toLowerCase();

/**
 * Rows matched to the ordered drugs. `sequence` identifies the line when a drug
 * is given twice on one day (e.g. fluorouracil bolus and infusion).
 */
function matchRows(drugs: OrderedDrug[], rows: unknown): { drug: OrderedDrug; row: Record<string, any> | undefined }[] {
  const pool = (Array.isArray(rows) ? rows : []).filter((r): r is Record<string, any> => !!r && typeof r === 'object');
  return drugs.map((drug) => {
    let idx = pool.findIndex((r) => r.sequence === drug.sequence && norm(r.drug) === norm(drug.drug));
    if (idx < 0) idx = pool.findIndex((r) => r.sequence == null && norm(r.drug) === norm(drug.drug));
    return { drug, row: idx < 0 ? undefined : pool.splice(idx, 1)[0] };
  });
}

/** Every ordered drug needs who prepared it, when, its lot number and an expiry date that has not passed. */
export function assertPreparationComplete(drugs: OrderedDrug[], preparation: unknown, today: string): void {
  const problems: string[] = [];
  for (const { drug, row } of matchRows(drugs, preparation)) {
    const missing = [
      !text(row?.preparedBy) && 'prepared by',
      time(row?.preparedAt) === null && 'preparation time',
      !text(row?.lotNumber) && 'lot number',
      !/^\d{4}-\d{2}-\d{2}/.test(text(row?.expiryDate)) && 'expiry date',
    ].filter(Boolean);
    if (missing.length) problems.push(`${drug.drug}: ${missing.join(', ')} missing`);
    else if (text(row!.expiryDate).slice(0, 10) < today) problems.push(`${drug.drug}: expired on ${text(row!.expiryDate).slice(0, 10)}`);
  }
  if (problems.length) throw new ChemoOrderRuleError(`Drug preparation incomplete — ${problems.join('; ')}`);
}

/** Every ordered drug must have been given in full, or stopped with a reason. */
export function assertAdministrationComplete(drugs: OrderedDrug[], administration: unknown): void {
  const problems: string[] = [];
  for (const { drug, row } of matchRows(drugs, administration)) {
    const started = time(row?.startedAt);
    const completed = time(row?.completedAt);
    const stopped = time(row?.stoppedAt);
    const stoppedEarly = !!text(row?.stoppedAt) || !!text(row?.stopReason);
    if (stoppedEarly) {
      if (!text(row?.stopReason)) problems.push(`${drug.drug}: reason for stopping missing`);
      if (stopped === null) problems.push(`${drug.drug}: stop time missing`);
      else if (started !== null && stopped < started) problems.push(`${drug.drug}: stopped before it started`);
      if (started !== null && !(Number(row?.actualDose) >= 0 && text(row?.actualDose))) problems.push(`${drug.drug}: dose actually given missing`);
      continue;
    }
    if (started === null) { problems.push(`${drug.drug}: not started`); continue; }
    if (completed === null) { problems.push(`${drug.drug}: not completed`); continue; }
    if (completed < started) problems.push(`${drug.drug}: completed before it started`);
    if (!(Number(row?.actualDose) > 0)) problems.push(`${drug.drug}: dose actually given missing`);
  }
  if (problems.length) throw new ChemoOrderRuleError(`The treatment day cannot be completed — ${problems.join('; ')}`);
}
