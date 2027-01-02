import type { ChemoProtocol } from '../types';
import {
  emptyModalityRow, estimatedEndDate, modalityErrors, overallDates, toPlannedModalitiesPayload, type ModalityFormRow,
} from './ModalityPlanEditor';

const row = (patch: Partial<ModalityFormRow>): ModalityFormRow => ({ ...emptyModalityRow(1), ...patch });
const drug = { id: 'x', drug: 'X', dose: 1, unit: 'mg', route: 'IV', days: [1], doseFormula: 'fixed' as const };
const protocol = {
  id: 'p1', code: 'AC-T', name: 'AC then T', total_cycles: 6, cycle_duration_days: 21,
  phases: [
    { id: 'a', name: 'AC', cycles: 4, cycleDurationDays: 21, drugs: [drug] },
    { id: 't', name: 'T', cycles: 2, cycleDurationDays: 7, drugs: [drug] },
  ],
} as unknown as ChemoProtocol;
const chemo = { modality: 'chemotherapy' as const, protocolId: 'p1', startDate: '2026-01-05', plannedCycles: '6', cycleDurationDays: '21' };

describe('care plan modalities', () => {
  it('adds up phases with different cycle lengths for the end date', () => {
    expect(estimatedEndDate(row(chemo), protocol)).toBe('2026-04-12'); // 4×21 + 2×7 = 98 days
    expect(estimatedEndDate(row({ ...chemo, plannedCycles: '4' }), protocol)).toBe('2026-03-29');
  });
  it('counts radiation on weekdays', () => {
    expect(estimatedEndDate(row({ modality: 'radiation', startDate: '2026-01-05', plannedFractions: '6' }))).toBe('2026-01-12');
  });
  it('flags dates out of order and more cycles than the protocol has', () => {
    const errors = modalityErrors([row({ ...chemo, plannedCycles: '8', endDate: '2026-01-01' })], [protocol]);
    expect(errors).toHaveLength(2);
  });
  it('takes the overall dates from modalities that are not cancelled', () => {
    expect(overallDates([
      row({ modality: 'surgery', startDate: '2026-01-01', status: 'cancelled' }),
      row({ modality: 'radiation', startDate: '2026-05-01', endDate: '2026-06-01' }),
      row({ ...chemo, endDate: '2026-04-12' }),
    ])).toEqual({ start: '2026-01-05', end: '2026-06-01' });
  });
  it('keeps a protocol that is no longer in the active list', () => {
    const [saved] = toPlannedModalitiesPayload([row({ ...chemo, protocolCode: 'AC-T', protocolName: 'AC then T' })], []);
    expect(saved).toMatchObject({ protocolId: 'p1', protocolCode: 'AC-T' });
  });
});
