import type { CancerTimelineEvent } from '../types';
import { getCategory } from './timeline-category';

export interface TimelineSingleNode {
  kind: 'single';
  sortDate: string;
  event: CancerTimelineEvent;
}

export interface TimelineGroupNode {
  kind: 'group';
  sortDate: string;
  key: string;
  category: 'chemotherapy' | 'radiation';
  /** Protocol / modality name shown in the group header. */
  label: string;
  /** One row per rendered session - for chemo, one (its latest state) per cycle and day. Oldest first. */
  events: CancerTimelineEvent[];
  startDate: string;
  endDate: string;
  /** e.g. "Cycles 1-4" for chemo, derived from metadata.cycleNumber. */
  cycleRange?: string;
  /** Chemo: cycles with every treatment day done. Radiation: 1 once the course is completed. */
  completedCount: number;
  heldOrCancelledCount: number;
  /** Cycles that were held (deferred) at some point, even if later given. Chemo only. */
  heldCycles: number[];
  /** Treatment days (chemo) or milestones (radiation) recorded. */
  sessionCount: number;
  /** Planned total from the protocol, when known (chemo only). */
  totalPlanned?: number;
  /** Best-known values merged across every event in the group (later events win ties). */
  bsa?: number;
  /** Radiation prescription cancelled. */
  cancelled?: boolean;
  modality?: string;
  technique?: string;
  target?: string;
  totalDoseGy?: number;
  deliveredTotalDoseGy?: number;
  plannedFractions?: number;
  deliveredFractions?: number;
}

export type TimelineNode = TimelineSingleNode | TimelineGroupNode;

const GROUPABLE_CATEGORIES = new Set(['chemotherapy', 'radiation']);

// Later stage wins when de-duplicating same-cycle chemo events down to one row.
const CHEMO_STAGE_RANK: Record<string, number> = {
  chemo_ordered: 0,
  chemo_approved: 1,
  chemo_started: 2,
  chemo_held: 3,
  chemo_cancelled: 3,
  chemo_resumed: 3,
  chemo_completed: 4,
};

type Meta = Record<string, unknown>;
/** The course's state now, added to chemo and radiation events by the server. */
const courseOf = (event: CancerTimelineEvent): Meta => (event.metadata?.course as Meta | undefined) ?? {};

/** A schedule or prescription is one course; older events without one fall back to protocol or modality. */
function groupKeyFor(event: CancerTimelineEvent, category: string): string {
  const m = event.metadata ?? {};
  const course = courseOf(event);
  const diagnosis = event.cancer_diagnosis_id ?? 'x';
  if (category === 'chemotherapy') {
    return course.treatmentPlanId
      ? `chemo::${course.treatmentPlanId}`
      : `chemo::${diagnosis}::${course.protocolId ?? m.protocol ?? 'unknown'}`;
  }
  return event.source_entity === 'radiation_prescription' && event.source_id
    ? `radiation::${event.source_id}`
    : `radiation::${diagnosis}::${m.modality ?? m.technique ?? 'unknown'}`;
}

function groupLabel(category: string, events: CancerTimelineEvent[]): string {
  const last = events[events.length - 1];
  const m = { ...last?.metadata, ...(last ? courseOf(last) : {}) } as Meta;
  if (category === 'chemotherapy') {
    return (m.protocol as string) || 'Chemotherapy course';
  }
  const modality = (m.modality as string) || (m.technique as string);
  return modality ? `Radiation - ${modality}` : 'Radiation course';
}

function cycleRangeFor(events: CancerTimelineEvent[]): string | undefined {
  const cycles = events.map(cycleOf).filter((c): c is number => c !== undefined);
  if (cycles.length === 0) return undefined;
  const min = Math.min(...cycles);
  const max = Math.max(...cycles);
  return min === max ? `Cycle ${min}` : `Cycles ${min}-${max}`;
}

function num(v: unknown): number | undefined {
  // Database decimals arrive as strings
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
}

export const cycleOf = (e: CancerTimelineEvent) => num(courseOf(e).cycleNumber) ?? num(e.metadata?.cycleNumber);
export const dayOf = (e: CancerTimelineEvent) => num(courseOf(e).dayNumber) ?? num(e.metadata?.dayNumber);

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

/**
 * Collapses the lifecycle events of one treatment day (ordered -> approved ->
 * started -> completed/held/cancelled, each its own timeline event) down to one
 * row per cycle and day, keeping the latest state. Completed and cancelled are
 * final; a day resumed after a hold is no longer held. Input is oldest first.
 */
function dedupeByDay(events: CancerTimelineEvent[]): CancerTimelineEvent[] {
  const byDay = new Map<string, CancerTimelineEvent>();
  const final = (e: CancerTimelineEvent) => ['chemo_completed', 'chemo_cancelled'].includes(e.event_type);
  for (const event of events) {
    const cycle = cycleOf(event);
    const key = cycle === undefined ? event.id : `${cycle}:${dayOf(event) ?? 1}`;
    const existing = byDay.get(key);
    const replaces = !existing || (!final(existing) && (
      event.event_date > existing.event_date
      || (CHEMO_STAGE_RANK[event.event_type] ?? -1) >= (CHEMO_STAGE_RANK[existing.event_type] ?? -1)
    )) || event.event_type === 'chemo_completed';
    if (replaces) byDay.set(key, event);
  }
  return [...byDay.values()].sort((a, b) => a.event_date.localeCompare(b.event_date));
}

/** Cycles in which every planned treatment day is completed, not just one of them. */
function completedCycles(days: CancerTimelineEvent[]): number[] {
  const byCycle = new Map<number, CancerTimelineEvent[]>();
  for (const e of days) {
    const cycle = cycleOf(e);
    if (cycle !== undefined) byCycle.set(cycle, [...(byCycle.get(cycle) ?? []), e]);
  }
  return [...byCycle].filter(([, events]) => {
    const done = new Set(events.filter((e) => e.event_type === 'chemo_completed').map((e) => dayOf(e) ?? 1));
    const planned = events.map((e) => courseOf(e).cycleTreatmentDays).find(Array.isArray) as unknown[] | undefined;
    return planned?.length
      ? planned.every((d) => done.has(Number(d)))
      : events.every((e) => e.event_type === 'chemo_completed' || e.event_type === 'chemo_cancelled') && done.size > 0;
  }).map(([cycle]) => cycle);
}

/**
 * Groups chemo and radiation events that belong to the same treatment
 * course (same protocol/modality within the same diagnosis) so a full
 * course renders as one collapsible entry instead of flooding the timeline
 * with one row per lifecycle transition. Every other event type
 * (diagnosis, staging, tumor board, care plan, response, follow-up,
 * custom) stays as its own standalone node. A group with only one
 * resulting session is emitted as a single node instead - grouping only
 * pays off once there's actually something to collapse.
 */
export function groupTimelineEvents(
  events: CancerTimelineEvent[],
  direction: 'oldest-first' | 'newest-first' = 'oldest-first',
): TimelineNode[] {
  const newestFirst = direction === 'newest-first';
  const buckets = new Map<string, CancerTimelineEvent[]>();
  const order: string[] = [];

  for (const event of events) {
    const category = getCategory(event.event_type);
    if (!GROUPABLE_CATEGORIES.has(category)) continue;

    const groupKey = groupKeyFor(event, category);
    if (!buckets.has(groupKey)) {
      buckets.set(groupKey, []);
      order.push(groupKey);
    }
    buckets.get(groupKey)!.push(event);
  }

  const groupedEventIds = new Set<string>();
  const groupNodeByKey = new Map<string, TimelineGroupNode>();

  for (const key of order) {
    const rawEvents = buckets.get(key)!;
    const category = getCategory(rawEvents[0].event_type) as 'chemotherapy' | 'radiation';
    const sessions =
      category === 'chemotherapy'
        ? dedupeByDay([...rawEvents].sort((a, b) => a.event_date.localeCompare(b.event_date)))
        : [...rawEvents].sort((a, b) => a.event_date.localeCompare(b.event_date));

    for (const e of rawEvents) groupedEventIds.add(e.id);
    if (sessions.length < 2) continue; // nothing to collapse

    const completedCount = category === 'chemotherapy'
      ? num(courseOf(rawEvents[rawEvents.length - 1]).completedCycles) ?? completedCycles(sessions).length
      : sessions.filter((e) => e.event_type === 'radiation_completed').length;
    const heldOrCancelledCount = sessions.filter(
      (e) => e.event_type === 'chemo_held' || e.event_type === 'chemo_cancelled',
    ).length;

    // Merge metadata across all raw events chronologically - later events
    // (e.g. chemo_completed, radiation_completed) carry the most complete
    // picture (delivered dose/fractions), so they win ties.
    const merged: Record<string, unknown> = {};
    for (const e of [...rawEvents].sort((a, b) => a.event_date.localeCompare(b.event_date))) {
      for (const [k, v] of Object.entries(e.metadata ?? {})) {
        if (k !== 'course' && v !== undefined && v !== null) merged[k] = v;
      }
    }
    // What the course says now beats what its events recorded at the time
    const course = courseOf(rawEvents[rawEvents.length - 1]);

    groupNodeByKey.set(key, {
      kind: 'group',
      key,
      category,
      label: groupLabel(category, sessions),
      events: sessions,
      startDate: sessions[0].event_date,
      endDate: sessions[sessions.length - 1].event_date,
      cycleRange: category === 'chemotherapy' ? cycleRangeFor(sessions) : undefined,
      completedCount,
      heldOrCancelledCount,
      heldCycles: [
        ...new Set(
          rawEvents
            .filter((e) => e.event_type === 'chemo_held')
            .map(cycleOf)
            .filter((c): c is number => c !== undefined),
        ),
      ].sort((a, b) => a - b),
      sessionCount: sessions.length,
      totalPlanned: num(course.totalCycles) ?? num(merged.protocolTotalCycles),
      bsa: num(merged.bsa),
      cancelled: course.prescriptionStatus === 'CANCELLED' || undefined,
      modality: str(merged.modality),
      technique: str(merged.technique),
      target: str(course.site) ?? str(merged.scanRegion),
      totalDoseGy: num(course.totalDoseGy) ?? num(merged.totalDoseGy),
      deliveredTotalDoseGy: num(course.deliveredDoseGy) ?? num(merged.deliveredTotalDoseGy),
      plannedFractions: num(course.plannedFractions) ?? num(merged.plannedFractions),
      deliveredFractions: num(course.deliveredFractions) ?? num(merged.deliveredFractions),
      // Oldest-first, a course sits where it began; newest-first, where its latest session
      // falls, so an ongoing course stays near the top.
      sortDate: newestFirst ? sessions[sessions.length - 1].event_date : sessions[0].event_date,
    });
  }

  const nodes: TimelineNode[] = [];
  const emittedGroupKeys = new Set<string>();

  for (const event of events) {
    if (groupedEventIds.has(event.id)) {
      const category = getCategory(event.event_type);
      const groupKey = groupKeyFor(event, category);
      const group = groupNodeByKey.get(groupKey);
      if (!group) {
        // The bucket had <2 sessions after dedup - fall through as a single node.
        nodes.push({ kind: 'single', event, sortDate: event.event_date });
        continue;
      }
      if (!emittedGroupKeys.has(groupKey)) {
        emittedGroupKeys.add(groupKey);
        nodes.push(group);
      }
      continue;
    }
    nodes.push({ kind: 'single', event, sortDate: event.event_date });
  }

  nodes.sort((a, b) =>
    newestFirst ? b.sortDate.localeCompare(a.sortDate) : a.sortDate.localeCompare(b.sortDate),
  );
  return nodes;
}
