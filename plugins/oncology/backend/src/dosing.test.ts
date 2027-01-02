import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateDose, formulaForUnit } from './dosing';
import { applyDoseAdjustments, buildOrderItems, doseAdjustmentsFor, generateSchedule, parseDoseAdjustments, planCycles, undosedItems, type ProtocolSnapshot } from './treatment-schedule';

const patient = { heightCm: 170, weightKg: 68.6, bsa: 1.8, creatinineClearance: 90 };

test('the unit decides the formula', () => {
  assert.equal(formulaForUnit('mg/m²'), 'bsa');
  assert.equal(formulaForUnit('mg / m^2'), 'bsa');
  assert.equal(formulaForUnit('units/kg'), 'weight');
  assert.equal(formulaForUnit('AUC'), 'auc');
  assert.equal(formulaForUnit('mg'), 'fixed');
  assert.equal(formulaForUnit('tablets'), undefined);
});

test('doses by BSA, weight, Calvert and fixed', () => {
  assert.equal(calculateDose(75, 'mg/m²', patient).dose, 135);
  assert.equal(calculateDose(6, 'mg/kg', patient).dose, 412);
  assert.equal(calculateDose(5, 'AUC', patient).dose, 575);
  assert.equal(calculateDose(200, 'mg', patient).dose, 200);
  assert.equal(calculateDose(0.25, 'mg', patient).dose, 0.25);
});

test('caps the dose and says so', () => {
  const r = calculateDose(1.4, 'mg/m²', patient, 2);
  assert.equal(r.dose, 2);
  assert.equal(r.capped, true);
  assert.match(r.calculation!, /capped at 2 mg/);
});

test('CrCl is capped at 125 for Calvert', () => {
  const r = calculateDose(5, 'AUC', { creatinineClearance: 180 });
  assert.equal(r.dose, 750);
  assert.match(r.warning!, /capped at 125/);
});

test('a missing measurement gives no dose, never the per-m² value', () => {
  const r = calculateDose(75, 'mg/m²', {});
  assert.equal(r.dose, null);
  assert.match(r.warning!, /BSA/);
  assert.equal(calculateDose(5, 'AUC', { bsa: 1.8 }).dose, null);
});

const drug = (over: Record<string, unknown>) => ({ id: 'd', drug: 'X', dose: 100, unit: 'mg/m²', route: 'IV', days: [1], doseFormula: 'bsa', ...over });
const snapshot = {
  id: 'p', code: 'TEST', name: 'Test', premedications: [], supportiveCare: [], hydration: [], labPrerequisites: [],
  phases: [
    { id: '1', name: 'A', cycles: 2, cycleDurationDays: 21, drugs: [drug({ drug: 'Gemcitabine', dose: 1000, days: [1, 8] }), drug({ drug: 'Cisplatin', dose: 75 })] },
    { id: '2', name: 'B', cycles: 2, cycleDurationDays: 21, drugs: [drug({ drug: 'Capecitabine', dose: 1000, dosesPerDay: 2, route: 'PO' })] },
  ],
} as unknown as ProtocolSnapshot;
const chemo = (c: number, d: number) => buildOrderItems(snapshot, c, d, patient).filter((i) => i.kind === 'chemo');

test('an order carries only the drugs of its cycle and day', () => {
  assert.deepEqual(chemo(1, 1).map((i) => i.drug), ['Gemcitabine', 'Cisplatin']);
  assert.deepEqual(chemo(1, 8).map((i) => i.drug), ['Gemcitabine']);
  assert.deepEqual(chemo(3, 1).map((i) => i.drug), ['Capecitabine']);
});

test('twice-daily drugs show the dose per administration and the daily dose', () => {
  const [cap] = chemo(3, 1);
  assert.equal(cap!.calculatedDose, 1800);
  assert.equal(cap!.dailyDose, 3600);
});

test('rejects days without drugs and cycles past the protocol', () => {
  assert.throws(() => chemo(1, 2), /treatment days are 1, 8/);
  assert.throws(() => chemo(5, 1), /has 4 cycles/);
});

test('a stored formula that contradicts the unit gives no dose', () => {
  const bad = structuredClone(snapshot);
  bad.phases[0]!.drugs[1]!.doseFormula = 'fixed';
  assert.match(undosedItems(buildOrderItems(bad, 1, 1, patient))[0]!, /correct the protocol/);
});

test('the care plan can ask for fewer cycles', () => {
  assert.equal(planCycles(snapshot.phases, '2027-01-04', 3).length, 3);
  const { days } = generateSchedule(snapshot, '2027-01-04', patient, 1);
  assert.deepEqual(days.map((d) => d.scheduledDate), ['2027-01-04', '2027-01-11']);
});

test('manual adjustments change the dose', () => {
  const items = buildOrderItems(snapshot, 1, 1, patient);
  const adj = parseDoseAdjustments([{ drug: 'cisplatin', adjustmentPercent: 75, reason: 'Renal' }], items);
  const dosed = applyDoseAdjustments(items, adj).find((i) => i.drug === 'Cisplatin')!;
  assert.equal(dosed.calculatedDose, 101);
  assert.equal(dosed.adjustmentPercent, 75);
  assert.deepEqual(doseAdjustmentsFor(items), []);
});

test('adjustments need a known drug, a reason and 1–100 %', () => {
  const items = buildOrderItems(snapshot, 1, 1, patient);
  assert.throws(() => parseDoseAdjustments([{ drug: 'Other', adjustmentPercent: 50, reason: 'r' }], items), /not given/);
  assert.throws(() => parseDoseAdjustments([{ drug: 'Cisplatin', adjustmentPercent: 0, reason: 'r' }], items), /1 to 100/);
  assert.throws(() => parseDoseAdjustments([{ drug: 'Cisplatin', adjustmentPercent: 50 }], items), /reason/);
});
