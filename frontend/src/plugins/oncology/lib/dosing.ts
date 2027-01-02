// Dose units and patient-dose calculation (pure functions — no DB access).
//
// This file exists twice and must stay identical (a frontend test compares them):
//   plugins/oncology/backend/src/dosing.ts
//   frontend/src/plugins/oncology/lib/dosing.ts
//
// The unit alone decides how a dose is calculated, so a protocol line can never
// say "mg/m²" and be dosed as a flat amount. Stored `doseFormula` values are
// checked against the unit on save and otherwise ignored.

export type DoseFormula = 'bsa' | 'weight' | 'auc' | 'fixed';

/** How often a drug is given on a treatment day (per-dose × dosesPerDay = daily dose). */
export const DOSES_PER_DAY = [1, 2, 3, 4, 6] as const;

export interface PatientMeasures {
  heightCm?: number | null;
  weightKg?: number | null;
  bsa?: number | null;
  creatinineClearance?: number | null;
}

interface ParsedUnit { formula: DoseFormula; outUnit: string }

const MASS = '(mg|mcg|g|units|iu|miu)';
const MASS_LABEL: Record<string, string> = { mg: 'mg', mcg: 'mcg', g: 'g', units: 'units', iu: 'IU', miu: 'MIU' };

/** "mg/m²" → bsa, "units/kg" → weight, "AUC" → auc, "mg" → fixed; undefined for anything else. */
export function parseDoseUnit(unit: unknown): ParsedUnit | undefined {
  const u = String(unit ?? '').trim().toLowerCase()
    .replace(/²|\^2/g, '2').replace(/^µg|^μg/, 'mcg').replace(/^unit(?=\/|$)/, 'units').replace(/\s*\/\s*/g, '/');
  if (u === 'auc') return { formula: 'auc', outUnit: 'mg' };
  const m = u.match(new RegExp(`^${MASS}(/m2|/kg)?$`));
  if (!m) return undefined;
  return { formula: m[2] === '/m2' ? 'bsa' : m[2] === '/kg' ? 'weight' : 'fixed', outUnit: MASS_LABEL[m[1]!]! };
}

export const formulaForUnit = (unit: unknown): DoseFormula | undefined => parseDoseUnit(unit)?.formula;

/** Mosteller BSA (m²). */
export function mostellerBsa(heightCm: number, weightKg: number): number {
  return Math.round(Math.sqrt((heightCm * weightKg) / 3600) * 100) / 100;
}

export function resolveBsa(m: PatientMeasures): number | null {
  if (m.bsa && m.bsa > 0) return Number(m.bsa);
  if (m.heightCm && m.weightKg) return mostellerBsa(Number(m.heightCm), Number(m.weightKg));
  return null;
}

/** Whole numbers from 100, one decimal from 1, two decimals below 1 (so 0.25 never becomes 0.3). */
export const roundDose = (n: number) => {
  if (n >= 100) return Math.round(n);
  return n >= 1 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100;
};

export interface DoseResult {
  dose: number | null;
  unit: string;
  formula?: DoseFormula | undefined;
  /** How the dose was worked out, e.g. "75 mg/m² × 1.8 m² = 135 mg". */
  calculation?: string | undefined;
  capped?: boolean | undefined;
  warning?: string | undefined;
}

/**
 * Patient dose (per administration) from a protocol dose. AUC uses Calvert
 * (AUC × (CrCl + 25)) with CrCl capped at 125 mL/min. `maxDose` is the cap per
 * administration, in the unit the dose is given in (mg or units).
 */
export function calculateDose(dose: number, unit: string, m: PatientMeasures, maxDose?: number | null): DoseResult {
  const parsed = parseDoseUnit(unit);
  if (!parsed) return { dose: null, unit: String(unit ?? ''), warning: `Unit "${unit}" is not supported — dose cannot be calculated` };
  const { formula, outUnit } = parsed;
  const fail = (warning: string): DoseResult => ({ dose: null, unit: outUnit, formula, warning });
  if (!(dose > 0)) return fail('Protocol dose is missing');

  let value: number;
  let working: string;
  let warning: string | undefined;
  if (formula === 'bsa') {
    const bsa = resolveBsa(m);
    if (!bsa) return fail('BSA unavailable');
    value = dose * bsa;
    working = `${dose} ${unit} × ${bsa} m²`;
  } else if (formula === 'weight') {
    const weight = Number(m.weightKg);
    if (!(weight > 0)) return fail('Weight unavailable');
    value = dose * weight;
    working = `${dose} ${unit} × ${weight} kg`;
  } else if (formula === 'auc') {
    const crcl = Number(m.creatinineClearance);
    if (!(crcl > 0)) return fail('CrCl needed for Calvert (AUC) dosing');
    const used = Math.min(crcl, 125);
    value = dose * (used + 25);
    working = `AUC ${dose} × (${used} + 25)`;
    if (used < crcl) warning = `CrCl ${crcl} capped at 125 mL/min`;
  } else {
    value = dose;
    working = 'Fixed dose';
  }

  const cap = Number(maxDose) > 0 ? Number(maxDose) : undefined;
  const rounded = formula === 'fixed' ? value : roundDose(value);
  if (cap !== undefined && value > cap) {
    return {
      dose: cap, unit: outUnit, formula, capped: true, warning,
      calculation: `${working} = ${rounded} ${outUnit}, capped at ${cap} ${outUnit}`,
    };
  }
  return {
    dose: rounded, unit: outUnit, formula, warning,
    calculation: formula === 'fixed' ? `${working} ${rounded} ${outUnit}` : `${working} = ${rounded} ${outUnit}`,
  };
}
