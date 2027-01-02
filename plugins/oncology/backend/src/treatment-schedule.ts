import { calculateDose, roundDose, type PatientMeasures } from './dosing';
import type { ProtocolPhase, ProtocolPhaseDrug } from './protocol-phases';
import { OncologyRuleError } from './status-rules';

export { calculateDose, mostellerBsa, resolveBsa, type PatientMeasures } from './dosing';

// Patient treatment schedule generation (pure functions — no DB access).
// A treatment plan snapshots the protocol; every treatment day carries the
// items to prepare and give that day, with doses calculated for the patient.

export interface ProtocolSnapshot {
  id: string;
  code: string;
  name: string;
  phases: ProtocolPhase[];
  premedications: string[];
  supportiveCare: string[];
  hydration: { fluid: string; ratePerHour: number; durationHours: number; timing: 'pre' | 'concurrent' | 'post' }[];
  labPrerequisites: { test: string; parameter: string; minValue?: number | null; unit: string; timing: string }[];
  emetogenicRisk?: string | null;
}

/** Snapshot of a protocol row (as returned by normalizeProtocolRow). */
export const snapshotOf = (protocol: Record<string, any>): ProtocolSnapshot => ({
  id: protocol.id, code: protocol.code, name: protocol.name, phases: protocol.phases,
  premedications: protocol.premedications ?? [], supportiveCare: protocol.supportive_care ?? [],
  hydration: protocol.hydration ?? [], labPrerequisites: protocol.lab_prerequisites ?? [],
  emetogenicRisk: protocol.emetogenic_risk ?? null,
});

export type TreatmentItemKind = 'lab' | 'premed' | 'hydration' | 'chemo' | 'supportive';

export interface TreatmentItem {
  kind: TreatmentItemKind;
  sequence: number;
  label: string;
  detail?: string;
  timing?: 'before' | 'pre' | 'concurrent' | 'post';
  // chemo only
  drug?: string;
  protocolDose?: number;
  protocolUnit?: string;
  doseFormula?: string;
  doseLevel?: number;
  levelDose?: number; // dose after dose level, in protocol units
  calculatedDose?: number | null; // patient dose per administration
  calculatedUnit?: string;
  calculation?: string; // how calculatedDose was worked out
  dosesPerDay?: number; // more than one dose on the day (2 = twice daily)
  dailyDose?: number | null; // calculatedDose × dosesPerDay
  adjustmentPercent?: number; // manual reduction on the order, % of the calculated dose
  adjustmentReason?: string;
  route?: string;
  infusionDurationMin?: number;
  diluent?: string;
  capped?: boolean;
  note?: string;
  warning?: string;
}

export interface PlannedCycle {
  cycleNumber: number;
  phaseIndex: number;
  phaseName: string;
  phaseCycle: number;
  plannedStartDate: string; // YYYY-MM-DD
  cycleDurationDays: number;
}

export interface PlannedDay {
  cycleNumber: number;
  cycleDay: number;
  scheduledDate: string; // YYYY-MM-DD
  items: TreatmentItem[];
}

// ── Dates (UTC, date-only) ─────────────────────────────────────────────────

export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// ── Dosing ─────────────────────────────────────────────────────────────────

/**
 * Dose for a dose level: the drug's predefined level dose. A drug with no dose
 * levels at all is not dose-reduced (e.g. trastuzumab); one that defines other
 * levels but not this one keeps the full dose with a warning.
 */
export function doseForLevel(line: Pick<ProtocolPhaseDrug, 'doseLevels'>, baseDose: number, level: number) {
  if (!level || !line.doseLevels?.length) return { dose: baseDose };
  const defined = line.doseLevels?.find((l) => l.level === level);
  if (defined) return { dose: defined.dose };
  return { dose: baseDose, warning: `No dose level ${level} defined — full dose used` };
}

// ── Schedule ───────────────────────────────────────────────────────────────

/** `maxCycles` limits the schedule to the cycles the care plan asks for. */
export function planCycles(phases: ProtocolPhase[], startDate: string, maxCycles = Infinity): PlannedCycle[] {
  const cycles: PlannedCycle[] = [];
  let n = 1;
  let start = startDate;
  phases.forEach((ph, phaseIndex) => {
    for (let pc = 1; pc <= ph.cycles && n <= maxCycles; pc++) {
      cycles.push({
        cycleNumber: n++, phaseIndex, phaseName: ph.name, phaseCycle: pc,
        plannedStartDate: start, cycleDurationDays: ph.cycleDurationDays,
      });
      start = addDays(start, ph.cycleDurationDays);
    }
  });
  return cycles;
}

/** Resolved drug lines (overrides applied, omitted removed) given on a cycle day. */
function drugsOnDay(phase: ProtocolPhase, phaseCycle: number, cycleDay: number) {
  return phase.drugs.flatMap((line) => {
    let dose = line.dose; let unit = line.unit; let days = line.days; let omit = false; let note: string | undefined;
    let infusionDurationMin = line.infusionDurationMin;
    for (const o of line.overrides ?? []) {
      if (!o.cycles.includes(phaseCycle)) continue;
      if (o.dose != null) dose = o.dose;
      if (o.unit) unit = o.unit;
      if (o.days?.length) days = o.days;
      if (o.infusionDurationMin != null) infusionDurationMin = o.infusionDurationMin;
      if (o.omit != null) omit = o.omit;
      if (o.note) note = o.note;
    }
    if (omit || !days.includes(cycleDay)) return [];
    return [{ line, dose, unit, note, infusionDurationMin }];
  });
}

/** Cycle days that have at least one drug. */
export function treatmentDaysOfCycle(phase: ProtocolPhase, phaseCycle: number): number[] {
  const set = new Set<number>();
  for (let d = 1; d <= phase.cycleDurationDays; d++) {
    if (drugsOnDay(phase, phaseCycle, d).length) set.add(d);
  }
  return [...set].sort((a, b) => a - b);
}

/** Fields for drugs given more than once a day; nothing for once-daily drugs. */
const dailyDoseOf = (dose: number | null | undefined, dosesPerDay?: number) =>
  (dosesPerDay && dosesPerDay > 1
    ? { dosesPerDay, dailyDose: dose == null ? null : Math.round(dose * dosesPerDay * 100) / 100 }
    : {});

export function buildDayItems(
  snapshot: ProtocolSnapshot, cycle: Pick<PlannedCycle, 'phaseIndex' | 'phaseCycle'>, cycleDay: number,
  measures: PatientMeasures, doseLevel = 0,
): TreatmentItem[] {
  const phase = snapshot.phases[cycle.phaseIndex];
  const items: TreatmentItem[] = [];
  let seq = 1;
  const firstDayOfCycle = treatmentDaysOfCycle(phase, cycle.phaseCycle)[0] === cycleDay;

  if (firstDayOfCycle) {
    for (const lab of snapshot.labPrerequisites ?? []) {
      items.push({
        kind: 'lab', sequence: seq++, timing: 'before',
        label: `${lab.test}${lab.parameter ? ` — ${lab.parameter}` : ''}`,
        detail: [lab.minValue != null ? `≥ ${lab.minValue} ${lab.unit}`.trim() : null, lab.timing].filter(Boolean).join(' · '),
      });
    }
  }
  for (const pm of snapshot.premedications ?? []) {
    items.push({ kind: 'premed', sequence: seq++, timing: 'pre', label: pm });
  }
  for (const h of (snapshot.hydration ?? []).filter((x) => x.timing === 'pre')) {
    items.push({ kind: 'hydration', sequence: seq++, timing: 'pre', label: h.fluid, detail: `${h.ratePerHour} mL/h × ${h.durationHours} h` });
  }
  for (const { line, dose, unit, note, infusionDurationMin } of drugsOnDay(phase, cycle.phaseCycle, cycleDay)) {
    const lvl = doseForLevel(line, dose, doseLevel);
    const calc = calculateDose(lvl.dose, unit, measures, line.maxDose);
    // Protocols saved before units were checked can contradict themselves; never guess which half is right
    if (calc.formula && line.doseFormula && line.doseFormula !== calc.formula) {
      calc.dose = null;
      calc.calculation = undefined;
      calc.capped = undefined;
      calc.warning = `Protocol lists ${unit} but the ${line.doseFormula} formula — correct the protocol`;
    }
    items.push({
      kind: 'chemo', sequence: seq++, label: line.drug,
      drug: line.drug, protocolDose: dose, protocolUnit: unit, doseFormula: calc.formula ?? line.doseFormula,
      doseLevel, levelDose: lvl.dose, calculatedDose: calc.dose, calculatedUnit: calc.unit,
      calculation: calc.calculation, ...dailyDoseOf(calc.dose, line.dosesPerDay),
      route: line.route, infusionDurationMin, diluent: line.diluent,
      capped: calc.capped, note, warning: [lvl.warning, calc.warning].filter(Boolean).join('; ') || undefined,
    });
  }
  for (const h of (snapshot.hydration ?? []).filter((x) => x.timing !== 'pre')) {
    items.push({ kind: 'hydration', sequence: seq++, timing: h.timing, label: h.fluid, detail: `${h.ratePerHour} mL/h × ${h.durationHours} h` });
  }
  if (firstDayOfCycle) {
    for (const sc of snapshot.supportiveCare ?? []) {
      items.push({ kind: 'supportive', sequence: seq++, timing: 'post', label: sc });
    }
  }
  return items;
}

export function generateSchedule(snapshot: ProtocolSnapshot, startDate: string, measures: PatientMeasures, maxCycles?: number) {
  const cycles = planCycles(snapshot.phases, startDate, maxCycles);
  const days: PlannedDay[] = cycles.flatMap((c) =>
    treatmentDaysOfCycle(snapshot.phases[c.phaseIndex], c.phaseCycle).map((cycleDay) => ({
      cycleNumber: c.cycleNumber,
      cycleDay,
      scheduledDate: addDays(c.plannedStartDate, cycleDay - 1),
      items: buildDayItems(snapshot, c, cycleDay, measures),
    })),
  );
  return { cycles, days };
}

export interface DoseAdjustment {
  drug: string;
  adjustmentPercent: number; // % of the full dose to give
  reason: string;
  /** 'dose_level' rows record a cycle dose level already applied to the items. */
  source?: 'dose_level' | undefined;
}

/** Order dose adjustments (percent of protocol dose) for chemo items below full dose. */
export function doseAdjustmentsFor(items: TreatmentItem[]): DoseAdjustment[] {
  return items
    .filter((i) => i.kind === 'chemo' && i.doseLevel && i.protocolDose && i.levelDose !== i.protocolDose)
    .map((i) => ({
      drug: i.drug!,
      adjustmentPercent: Math.round(((i.levelDose ?? 0) / (i.protocolDose ?? 1)) * 100),
      reason: `Dose level ${i.doseLevel}`,
      source: 'dose_level' as const,
    }));
}

// ── Chemo orders ───────────────────────────────────────────────────────────

/** Position of an absolute cycle number in the protocol, or undefined when it is past the last cycle. */
export function locateCycle(phases: ProtocolPhase[], cycleNumber: number): Pick<PlannedCycle, 'phaseIndex' | 'phaseCycle'> | undefined {
  let start = 1;
  for (let phaseIndex = 0; phaseIndex < phases.length; phaseIndex++) {
    const { cycles } = phases[phaseIndex]!;
    if (cycleNumber >= start && cycleNumber < start + cycles) return { phaseIndex, phaseCycle: cycleNumber - start + 1 };
    start += cycles;
  }
  return undefined;
}

/**
 * What one order gives: only the items due on that cycle and day, dosed for the
 * patient. Throws when the protocol gives nothing then.
 */
export function buildOrderItems(
  snapshot: ProtocolSnapshot, cycleNumber: number, dayNumber: number, measures: PatientMeasures, doseLevel = 0,
): TreatmentItem[] {
  const cycle = locateCycle(snapshot.phases, cycleNumber);
  if (!cycle) {
    const total = snapshot.phases.reduce((s, ph) => s + ph.cycles, 0);
    throw new OncologyRuleError(`${snapshot.name} has ${total} cycle${total === 1 ? '' : 's'}; cycle ${cycleNumber} does not exist`);
  }
  const phase = snapshot.phases[cycle.phaseIndex]!;
  const due = treatmentDaysOfCycle(phase, cycle.phaseCycle);
  if (!due.includes(dayNumber)) {
    throw new OncologyRuleError(`${snapshot.name} gives no drugs on cycle ${cycleNumber} day ${dayNumber}; treatment days are ${due.join(', ') || 'none'}`);
  }
  return buildDayItems(snapshot, cycle, dayNumber, measures, doseLevel);
}

/** Checks client-supplied adjustments: a known drug, 1–100 %, with a reason. Dose-level rows are derived, so dropped here. */
export function parseDoseAdjustments(input: unknown, items: TreatmentItem[]): DoseAdjustment[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new OncologyRuleError('doseAdjustments must be a list');
  const drugs = new Set(items.filter((i) => i.kind === 'chemo').map((i) => i.drug!.toLowerCase()));
  const seen = new Set<string>();
  return input
    .filter((a) => a && a.source !== 'dose_level')
    .map((a) => {
      const drug = String(a.drug ?? '').trim();
      const percent = Number(a.adjustmentPercent);
      const reason = String(a.reason ?? '').trim();
      if (!drugs.has(drug.toLowerCase())) throw new OncologyRuleError(`Dose adjustment: "${drug || 'blank'}" is not given on this day`);
      if (seen.has(drug.toLowerCase())) throw new OncologyRuleError(`Dose adjustment: ${drug} is listed twice`);
      if (!(percent >= 1 && percent <= 100)) throw new OncologyRuleError(`Dose adjustment for ${drug} must be from 1 to 100 %`);
      if (!reason) throw new OncologyRuleError(`Dose adjustment for ${drug} needs a reason`);
      seen.add(drug.toLowerCase());
      return { drug, adjustmentPercent: percent, reason };
    });
}

/** Applies manual adjustments to the calculated (already capped) dose. */
export function applyDoseAdjustments(items: TreatmentItem[], adjustments: DoseAdjustment[]): TreatmentItem[] {
  return items.map((item) => {
    const adj = item.kind === 'chemo' && adjustments.find((a) => a.drug.toLowerCase() === item.drug!.toLowerCase());
    if (!adj || item.calculatedDose == null || adj.adjustmentPercent === 100) return item;
    const dose = roundDose((item.calculatedDose * adj.adjustmentPercent) / 100);
    return {
      ...item, calculatedDose: dose, ...dailyDoseOf(dose, item.dosesPerDay),
      adjustmentPercent: adj.adjustmentPercent, adjustmentReason: adj.reason,
      calculation: `${item.calculation ?? ''} × ${adj.adjustmentPercent}% = ${dose} ${item.calculatedUnit ?? ''}`.trim(),
    };
  });
}

/** Chemo items without a dose, with why. */
export const undosedItems = (items: TreatmentItem[]): string[] =>
  items.filter((i) => i.kind === 'chemo' && i.calculatedDose == null).map((i) => `${i.drug}: ${i.warning ?? 'no dose'}`);
