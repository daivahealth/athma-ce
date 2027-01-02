/** A workflow rule the user can act on; services surface it as a 400. */
export class OncologyRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OncologyRuleError';
  }
}

/** One entry of a `status_history` JSON column. */
export interface StatusChange { from: string | null; to: string; reason: string | null; by: string | null; at: string }

export const statusChange = (from: string | null, to: string, reason: string | null, by: string | null): StatusChange =>
  ({ from, to, reason, by, at: new Date().toISOString() });

export const requireReason = (reason: unknown, action: string): string => {
  const r = typeof reason === 'string' ? reason.trim() : '';
  if (!r) throw new OncologyRuleError(`A reason is required to ${action}`);
  return r;
};

function assertTransition(kind: string, allowed: Record<string, readonly string[]>, from: string, to: string): void {
  if (!(allowed[from] ?? []).includes(to)) {
    throw new OncologyRuleError(`A ${from.replace(/_/g, ' ')} ${kind} cannot be changed to ${to.replace(/_/g, ' ')}`);
  }
}

// ── Treatment schedules ────────────────────────────────────────────────────

const PLAN_TRANSITIONS: Record<string, readonly string[]> = {
  active: ['on_hold', 'completed', 'cancelled'],
  on_hold: ['active', 'cancelled'],
  completed: [],
  cancelled: [],
};
export const assertPlanTransition = (from: string, to: string) => assertTransition('treatment plan', PLAN_TRANSITIONS, from, to);

/** Cycle status follows its days: done when every day that was not dropped has been given. */
export function cycleStatusFromDays(statuses: string[]): 'planned' | 'in_progress' | 'completed' | 'cancelled' {
  const live = statuses.filter((s) => s !== 'skipped' && s !== 'cancelled');
  if (!live.length) return statuses.length ? 'cancelled' : 'planned';
  if (live.every((s) => s === 'given')) return 'completed';
  return live.some((s) => s === 'given') ? 'in_progress' : 'planned';
}

// ── Oncology care plans ────────────────────────────────────────────────────

// Draft → active only happens through the approve action, which records the approver.
const CARE_PLAN_TRANSITIONS: Record<string, readonly string[]> = {
  draft: ['cancelled'],
  active: ['on_hold', 'completed', 'cancelled'],
  on_hold: ['active', 'completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

/** Returns the reason to record (hold and cancel need one). */
export function checkCarePlanTransition(from: string, to: string, reason: unknown, approvedBy: unknown): string | null {
  if (to === 'active' && from === 'draft') {
    throw new OncologyRuleError('A care plan becomes active only when it is approved');
  }
  assertTransition('care plan', CARE_PLAN_TRANSITIONS, from, to);
  if (to === 'active' && !approvedBy) throw new OncologyRuleError('This care plan was never approved; approve it first');
  if (to === 'on_hold') return requireReason(reason, 'put a care plan on hold');
  if (to === 'cancelled') return requireReason(reason, 'cancel a care plan');
  return typeof reason === 'string' && reason.trim() ? reason.trim() : null;
}

// ── Tumor board cases ──────────────────────────────────────────────────────

export const TUMOR_BOARD_STATUSES = ['scheduled', 'in_review', 'completed', 'deferred'] as const;

/** Labels of what a completed case must record and does not. */
export function missingDecisionFields(c: { treatment_intent?: unknown; outcome?: unknown; recommendation?: unknown }): string[] {
  const blank = (v: unknown) => !String(v ?? '').trim();
  return [
    blank(c.treatment_intent) && 'treatment intent',
    blank(c.outcome) && 'outcome',
    blank(c.recommendation) && 'recommendation',
  ].filter(Boolean) as string[];
}

export function assertDecisionComplete(c: Parameters<typeof missingDecisionFields>[0]): void {
  const missing = missingDecisionFields(c);
  if (missing.length) throw new OncologyRuleError(`Record the ${missing.join(', ')} before completing the case`);
}
