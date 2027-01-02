import assert from 'node:assert/strict';
import { test } from 'node:test';
import { doseMismatch, parsePattern, planFractions, plannedEndDate, techniqueFits, treatmentDates } from './fraction-schedule';

const weekdays = parsePattern(undefined).value;

test('30 weekday fractions from 4 January 2027 end on 12 February', () => {
  assert.equal(plannedEndDate('2027-01-04', 30, weekdays), '2027-02-12');
});

test('weekends and holidays are skipped', () => {
  assert.deepEqual(treatmentDates('2027-01-08', 3, weekdays), ['2027-01-08', '2027-01-11', '2027-01-12']);
  assert.deepEqual(treatmentDates('2027-01-08', 2, parsePattern({ holidays: ['2027-01-11'] }).value), ['2027-01-08', '2027-01-12']);
});

test('twice daily puts two fractions on a date', () => {
  const f = planFractions({ startDate: '2027-01-04', count: 5, dosePerFraction: 1.5, pattern: parsePattern({ pattern: 'twice_daily' }).value });
  assert.deepEqual(f.map((x) => `${x.date}/${x.session}`), ['2027-01-04/1', '2027-01-04/2', '2027-01-05/1', '2027-01-05/2', '2027-01-06/1']);
  assert.equal(f.at(-1)!.cumulativeDose, 7.5);
});

test('selected weekdays and intervals', () => {
  assert.deepEqual(treatmentDates('2027-01-04', 3, parsePattern({ pattern: 'selected_weekdays', weekdays: [1, 4] }).value), ['2027-01-04', '2027-01-07', '2027-01-11']);
  assert.deepEqual(treatmentDates('2027-01-04', 4, parsePattern({ pattern: 'alternate_days' }).value), ['2027-01-04', '2027-01-06', '2027-01-08', '2027-01-11']);
  assert.equal(parsePattern({ pattern: 'selected_weekdays' }).errors.length, 1);
  assert.equal(parsePattern({ pattern: 'sometimes' }).errors.length, 1);
});

test('total must equal fractions × dose, allowing rounding', () => {
  assert.equal(doseMismatch(60, 2, 30), undefined);
  assert.equal(doseMismatch(40.05, 2.67, 15), undefined);
  assert.equal(doseMismatch(40, 2.67, 15), undefined);
  assert.match(doseMismatch(60, 2, 25)!, /50 Gy/);
});

test('technique must fit the modality', () => {
  assert.equal(techniqueFits('PHOTON', 'IMRT'), true);
  assert.equal(techniqueFits('BRACHY', 'IMRT'), false);
});
