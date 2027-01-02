import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertAdministrationComplete, assertPreparationComplete } from './administration-rules';
import { buildUpdate } from './sql-update';
import { assertDecisionComplete, assertPlanTransition, checkCarePlanTransition, cycleStatusFromDays } from './status-rules';

const drugs = [{ drug: 'Fluorouracil', sequence: 1 }, { drug: 'Fluorouracil', sequence: 2 }];
const prepared = (sequence: number) => ({ drug: 'Fluorouracil', sequence, preparedBy: 'A', preparedAt: '2027-01-04T08:00:00Z', lotNumber: 'L1', expiryDate: '2027-02-01' });
const given = (sequence: number) => ({ drug: 'Fluorouracil', sequence, startedAt: '2027-01-04T09:00:00Z', completedAt: '2027-01-04T10:00:00Z', actualDose: 700 });

test('every ordered drug needs its own preparation record', () => {
  assertPreparationComplete(drugs, [prepared(1), prepared(2)], '2027-01-04');
  assert.throws(() => assertPreparationComplete(drugs, [prepared(1)], '2027-01-04'), /incomplete/);
  assert.throws(() => assertPreparationComplete(drugs, [prepared(1), { ...prepared(2), lotNumber: '' }], '2027-01-04'), /lot number/);
  assert.throws(() => assertPreparationComplete(drugs, [prepared(1), prepared(2)], '2027-02-02'), /expired/);
});

test('a day closes only when each drug was given or stopped with a reason', () => {
  assertAdministrationComplete(drugs, [given(1), given(2)]);
  assert.throws(() => assertAdministrationComplete(drugs, []), /not started/);
  assert.throws(() => assertAdministrationComplete(drugs, [given(1), { ...given(2), completedAt: '' }]), /not completed/);
  assert.throws(() => assertAdministrationComplete(drugs, [given(1), { ...given(2), actualDose: '' }]), /dose actually given/);
  const stopped = { drug: 'Fluorouracil', sequence: 2, startedAt: '2027-01-04T09:00:00Z', stoppedAt: '2027-01-04T09:20:00Z', actualDose: 200 };
  assert.throws(() => assertAdministrationComplete(drugs, [given(1), stopped]), /reason/);
  assertAdministrationComplete(drugs, [given(1), { ...stopped, stopReason: 'Hypersensitivity' }]);
});

test('a cycle is complete only when all its days are given', () => {
  assert.equal(cycleStatusFromDays(['given', 'planned']), 'in_progress');
  assert.equal(cycleStatusFromDays(['given', 'given']), 'completed');
  assert.equal(cycleStatusFromDays(['given', 'skipped']), 'completed');
  assert.equal(cycleStatusFromDays(['cancelled', 'skipped']), 'cancelled');
  assert.equal(cycleStatusFromDays(['ordered']), 'planned');
});

test('closed schedules stay closed', () => {
  assertPlanTransition('active', 'on_hold');
  assert.throws(() => assertPlanTransition('completed', 'active'));
  assert.throws(() => assertPlanTransition('cancelled', 'active'));
});

test('a care plan becomes active only by approval', () => {
  assert.throws(() => checkCarePlanTransition('draft', 'active', '', null), /approved/);
  assert.throws(() => checkCarePlanTransition('active', 'on_hold', '  ', 'u'), /reason/);
  assert.equal(checkCarePlanTransition('active', 'on_hold', ' Infection ', 'u'), 'Infection');
  assert.throws(() => checkCarePlanTransition('completed', 'active', 'x', 'u'));
});

test('a tumour board case needs its full decision to complete', () => {
  assert.throws(() => assertDecisionComplete({ treatment_intent: 'curative' }), /outcome, recommendation/);
  assertDecisionComplete({ treatment_intent: 'curative', outcome: 'approved', recommendation: 'Surgery' });
});

test('updates touch only what was sent, and can clear a field', () => {
  const params: unknown[] = ['id', 'tenant'];
  const cols = { a: { column: 'a' }, b: { column: 'b', cast: 'date' }, c: { column: 'c', required: 'C' } };
  assert.deepEqual(buildUpdate({ a: '', b: '2027-01-01' }, cols, params), ['a = $3', 'b = $4::date']);
  assert.deepEqual(params.slice(2), [null, '2027-01-01']);
  assert.throws(() => buildUpdate({ c: null }, cols, []), /C cannot be blank/);
});
