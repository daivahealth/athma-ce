import type { TreatmentItem } from '../types';
import { administrationGaps, administrationRows, drugState } from './administration';

const item = (sequence: number, drug: string, calculatedDose: number): TreatmentItem =>
  ({ kind: 'chemo', sequence, label: drug, drug, calculatedDose, calculatedUnit: 'mg' });
const at = '2026-01-01T09:00:00.000Z';

describe('administration rows', () => {
  it('has one row per ordered drug, keeps what was recorded, and tells two lines of one drug apart', () => {
    const items = [item(1, 'Fluorouracil', 700), item(2, 'Fluorouracil', 4200)];
    const rows = administrationRows(items, [{ drug: 'fluorouracil', sequence: 2, startedAt: at }]);
    expect(rows.map((r) => [r.sequence, r.plannedDose, r.startedAt])).toEqual([[1, 700, undefined], [2, 4200, at]]);
  });
  it('works out where each drug stands', () => {
    expect(drugState({ drug: 'x', startedAt: at, pauses: [{ pausedAt: at, reason: 'Nausea' }] })).toBe('paused');
    expect(drugState({ drug: 'x', startedAt: at, pauses: [{ pausedAt: at, resumedAt: at, reason: 'Nausea' }] })).toBe('infusing');
  });
  it('needs every drug given, or stopped with a reason and the dose given so far', () => {
    expect(administrationGaps([{ drug: 'A' }])).toHaveLength(1);
    expect(administrationGaps([{ drug: 'A', startedAt: at, stoppedAt: at, stopReason: 'Reaction' }])).toEqual(['A: dose actually given']);
    expect(administrationGaps([{ drug: 'A', startedAt: at, stoppedAt: at, stopReason: 'Reaction', actualDose: 0 }])).toEqual([]);
  });
});
