import type { CancerTimelineEvent } from '../types';
import { groupTimelineEvents, type TimelineGroupNode } from './group-timeline';

let seq = 0;
const ev = (event_type: string, day: string, metadata: Record<string, unknown>, extra: Partial<CancerTimelineEvent> = {}): CancerTimelineEvent => ({
  id: `e${++seq}`, tenant_id: 't', patient_id: 'p', cancer_diagnosis_id: 'd1',
  event_type: event_type as CancerTimelineEvent['event_type'], event_date: `2026-${day}T10:00:00.000Z`,
  title: event_type, metadata, severity: 'info', created_by: 'u', created_at: `2026-${day}T10:00:00.000Z`, ...extra,
});
const chemo = (type: string, day: string, cycleNumber: number, dayNumber: number, course: Record<string, unknown> = {}) =>
  ev(type, day, { course: { treatmentPlanId: 'plan1', protocol: 'GemCis', cycleNumber, dayNumber, cycleTreatmentDays: [1, 8], totalCycles: 4, ...course } });
const groups = (events: CancerTimelineEvent[]) =>
  groupTimelineEvents(events).filter((n): n is TimelineGroupNode => n.kind === 'group');

describe('chemo courses on the timeline', () => {
  it('keeps one row per treatment day, in its latest state', () => {
    const [g] = groups([
      chemo('chemo_ordered', '01-01', 1, 1), chemo('chemo_completed', '01-01', 1, 1),
      chemo('chemo_ordered', '01-08', 1, 8), chemo('chemo_held', '01-08', 1, 8), chemo('chemo_started', '01-10', 1, 8),
    ]);
    expect(g.events.map((e) => e.event_type)).toEqual(['chemo_completed', 'chemo_started']);
    expect(g.heldCycles).toEqual([1]);
    expect(g.heldOrCancelledCount).toBe(0);
  });

  it('counts a cycle only when every treatment day in it is done', () => {
    const day1 = [chemo('chemo_completed', '01-01', 1, 1), chemo('chemo_started', '01-08', 1, 8)];
    expect(groups(day1)[0]).toMatchObject({ completedCount: 0, totalPlanned: 4 });
    // Day 8 not even ordered yet
    expect(groups([chemo('chemo_completed', '01-01', 1, 1), chemo('chemo_ordered', '01-22', 2, 1)])[0].completedCount).toBe(0);
    expect(groups([...day1, chemo('chemo_completed', '01-08', 1, 8)])[0].completedCount).toBe(1);
  });

  it('trusts the schedule for the count when it is known', () => {
    const counted = { completedCycles: 3 };
    expect(groups([chemo('chemo_completed', '01-01', 1, 1, counted), chemo('chemo_completed', '01-22', 2, 1, counted)])[0].completedCount).toBe(3);
  });

  it('separates two schedules of the same protocol', () => {
    const second = { treatmentPlanId: 'plan2' };
    expect(groups([
      chemo('chemo_completed', '01-01', 1, 1), chemo('chemo_completed', '01-08', 1, 8),
      chemo('chemo_completed', '06-01', 1, 1, second), chemo('chemo_completed', '06-08', 1, 8, second),
    ])).toHaveLength(2);
  });

  it('reads decimals sent as text', () => {
    const e = [chemo('chemo_completed', '01-01', 1, 1), chemo('chemo_completed', '01-08', 1, 8)];
    e[1].metadata.bsa = '1.72';
    expect(groups(e)[0].bsa).toBe(1.72);
  });
});

describe('radiation courses on the timeline', () => {
  const rt = (type: string, day: string, source_id: string, course: Record<string, unknown>) =>
    ev(type, day, { modality: 'PHOTON', course: { modality: 'PHOTON', ...course } }, { source_entity: 'radiation_prescription', source_id });
  it('groups by prescription and shows delivered progress', () => {
    const breast = { plannedFractions: 15, deliveredFractions: 6, totalDoseGy: '40.05', deliveredDoseGy: 16.02, site: 'Breast' };
    const bone = { plannedFractions: 1, deliveredFractions: 0, totalDoseGy: 8, prescriptionStatus: 'CANCELLED' };
    const found = groups([
      rt('radiation_prescribed', '02-01', 'a', breast), rt('radiation_started', '02-10', 'a', breast),
      rt('radiation_prescribed', '02-02', 'b', bone), rt('simulation', '02-03', 'b', bone),
    ]);
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ deliveredFractions: 6, plannedFractions: 15, totalDoseGy: 40.05, deliveredTotalDoseGy: 16.02, target: 'Breast' });
    expect(found[1].cancelled).toBe(true);
  });
});
