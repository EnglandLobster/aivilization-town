/**
 * Directive inertia at the resident checkpoint (W2a Track G, RFC §4 D5).
 *
 * A compliant directive is compiled once into the worker's inertia. The body executes it at the
 * next checkpoint the resident was already going to have; the directive path never moves
 * `nextWakeAt`, never starts a turn and never sends a message. That is why wake cost does not grow
 * with organization size: one manager directive is zero wakes, however many employees hold it.
 *
 * Pure: the day length, the clock and the intent policy all arrive as arguments. The body contract
 * still performs every committing step under the worker's own identity.
 */
import type { DirectiveInertiaSpec } from '@aivilization/enterprise';
import type { BodyIntentInput } from '../body/bodyIntent';

export const DIRECTIVE_INERTIA_VERSION = 'directive-inertia-v1' as const;

export type DirectiveInertia = DirectiveInertiaSpec & {
  /** The checkpoint has already produced this occurrence's intent. */
  readonly consumed?: boolean;
};

export type DirectiveOccurrence = {
  readonly inertia: DirectiveInertia;
  readonly dueAt: number;
  readonly validUntil: number;
  readonly status: 'future' | 'due' | 'expired';
};

/** The occurrence this inertia is inside, if any. Deterministic: the written window only. */
export function directiveOccurrenceFor(
  inertia: DirectiveInertia,
  now: number,
): DirectiveOccurrence | undefined {
  if (inertia.consumed === true) return undefined;
  if (!Number.isSafeInteger(inertia.from) || !Number.isSafeInteger(inertia.until)) return undefined;
  if (now < inertia.from)
    return {
      inertia,
      dueAt: inertia.from,
      validUntil: inertia.until,
      status: 'future',
    };
  if (now >= inertia.until)
    return {
      inertia,
      dueAt: inertia.from,
      validUntil: inertia.until,
      status: 'expired',
    };
  return { inertia, dueAt: inertia.from, validUntil: inertia.until, status: 'due' };
}

/** Every due inertia at this checkpoint, deterministic by start then id. Never schedules a wake. */
export function dueDirectiveInertia(
  inertias: readonly DirectiveInertia[],
  now: number,
): readonly DirectiveOccurrence[] {
  return inertias
    .map((inertia) => directiveOccurrenceFor(inertia, now))
    .filter((occurrence): occurrence is DirectiveOccurrence =>
      occurrence === undefined ? false : occurrence.status === 'due',
    )
    .sort(
      (left, right) =>
        left.dueAt - right.dueAt ||
        left.inertia.directiveId.localeCompare(right.inertia.directiveId, 'en'),
    );
}

/**
 * The ordinary body intent the checkpoint compiles for one due directive. It is a normal `go` then
 * `work` chain; the only difference from a self-written routine is the origin, which names the
 * manager's directive so a later audit can trace it to the written scope.
 */
export function directiveBodyIntentInput(inertia: DirectiveInertia): BodyIntentInput {
  return {
    id: inertia.memorandumId,
    note: `scheduled by directive ${inertia.directiveId}`,
    validUntil: inertia.until,
    legs: [
      { kind: 'go', to: inertia.placeId, travel: { mode: 'walk' } },
      {
        kind: 'work',
        occupationName: inertia.occupation,
        enterpriseId: inertia.enterpriseId,
        until: inertia.until,
      },
    ],
    origin: {
      kind: 'directive',
      directiveId: inertia.directiveId,
      managerId: inertia.managerId,
    },
  };
}

/** Mark one inertia consumed after its checkpoint compiled an intent. */
export function markDirectiveConsumed(inertia: DirectiveInertia): DirectiveInertia {
  return { ...inertia, consumed: true };
}

export type DirectiveWakeElasticity = {
  readonly employees: number;
  readonly directives: number;
  /** The directive path wakes nobody: manager and employee keep their own schedules. */
  readonly directiveWakes: 0;
  readonly directiveWakesPerEmployee: 0;
  /** A manager-wakes-each-employee design would wake one person per directive. */
  readonly managerPerEmployeeBaselineWakes: number;
};

/**
 * The elasticity the RFC asks to report: wake cost of directing a whole organization. The
 * directive path is constant zero; the rejected design (manager pokes each employee) grows
 * linearly with headcount.
 */
export function directiveWakeElasticity(input: {
  readonly employees: number;
  readonly directives: number;
}): DirectiveWakeElasticity {
  const employees = Math.max(0, Math.trunc(input.employees));
  const directives = Math.max(0, Math.trunc(input.directives));
  return {
    employees,
    directives,
    directiveWakes: 0,
    directiveWakesPerEmployee: 0,
    managerPerEmployeeBaselineWakes: employees * directives,
  };
}
