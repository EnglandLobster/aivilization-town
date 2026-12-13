/**
 * `constitution-grammar-v1`: the constitution aggregate, its procedure and the higher law
 * (RFC W3 §4 D6, invariants 6 and 11).
 *
 * A constitution is a set of components from seven closed kinds. It changes only through its own
 * procedure: a measure is proposed and published, ballots are cast during the public notice, and
 * when the notice ends it carries by the procedure's supermajority of ballots cast (with the
 * procedure's minimum ballots) and takes effect from that instant, never earlier. The same
 * procedure, by simple majority, passes fiscal resolutions (a public-debt issuance).
 *
 * The higher law is outside the town's reach: HL1–HL7 are checked when a measure is proposed
 * (promulgation) and again when it takes effect or an act executes (execution). A violation is
 * refused with the rule id and leaves a fact; a malformed measure is refused without one.
 */
import {
  CONSTITUTION_COMPONENT_KINDS,
  CONSTITUTION_GRAMMAR_VERSION,
  assertConstitutionAmendment,
  type ConstitutionAmendment,
  type ConstitutionComponent,
  type ConstitutionTerms,
  type HigherLawBounds,
  type HigherLawRuleId,
  type HigherLawTerms,
} from './contracts';
import { OFFICE_ACTION_KINDS } from '../offices';

const DAY_MS = 86_400_000;

/** The public acts an office may hold: the W2a office levers plus the two W3 fiscal acts. */
export const CONSTITUTION_PUBLIC_ACTS: readonly string[] = [
  ...OFFICE_ACTION_KINDS,
  'issue-debt',
  'spend-budget',
];

/** The acts a receivership suspends: the constitution's fiscal grants. */
export const FISCAL_PUBLIC_ACTS: readonly string[] = [
  'set-tax',
  'set-budget',
  'set-subsidy',
  'set-sector-tax',
  'pay',
  'issue-debt',
  'spend-budget',
];

/** Objective condition sources a public plan may name (HL3); membership and attestations fail. */
export const OBJECTIVE_CONDITION_SOURCES: readonly string[] = [
  'clock',
  'self-fact',
  'committed-fact',
  'statistics',
  'resolution',
  'common-account-balance',
];

/** Sources that would deprive by origin or model tier (HL2). */
const ORIGIN_SOURCES = new Set(['origin', 'birthplace', 'model-tier', 'ancestry']);

export type ConstitutionMeasureKind = 'amendment' | 'debt-resolution';
export type ConstitutionMeasurePhase = 'proposed' | 'effective' | 'passed' | 'rejected';

/** A debt resolution names the issuance terms the electorate authorizes. */
export type DebtResolutionTerms = {
  readonly principal: number;
  readonly couponBps: number;
  readonly termDays: number;
  readonly purpose: readonly string[];
};

export type ConstitutionMeasure = {
  readonly measureId: string;
  readonly kind: ConstitutionMeasureKind;
  readonly proposerId: string;
  readonly proposedAt: number;
  readonly publicNoticeDays: number;
  readonly supermajorityBps: number;
  readonly minimumBallots: number;
  readonly amendment?: ConstitutionAmendment;
  readonly repeals?: readonly string[];
  readonly resolution?: DebtResolutionTerms;
  readonly ballots: Readonly<Record<string, boolean>>;
  readonly phase: ConstitutionMeasurePhase;
  readonly decidedAt?: number;
  /** An effective debt resolution is spent once by the issuance it authorizes. */
  readonly usedBy?: string;
};

export type ConstitutionRefusal = {
  readonly measureId: string;
  readonly ruleId: HigherLawRuleId;
  readonly reason: string;
  readonly stage: 'promulgation' | 'execution';
  readonly at: number;
};

export type ConstitutionState = {
  readonly version: typeof CONSTITUTION_GRAMMAR_VERSION;
  readonly revision: number;
  readonly components: Readonly<Record<string, ConstitutionComponent>>;
  /** When each current component took effect (opening components at 0). */
  readonly effectiveAt: Readonly<Record<string, number>>;
  readonly measures: Readonly<Record<string, ConstitutionMeasure>>;
  readonly refusals: readonly ConstitutionRefusal[];
  /** Components a receivership suspended (their fiscal acts); restored at recovery. */
  readonly suspendedComponentIds: readonly string[];
};

export type ConstitutionDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string }
  | {
      readonly accepted: false;
      readonly reason: string;
      readonly refusal: ConstitutionRefusal;
    };

const ok = <T>(value: T): ConstitutionDecision<T> => ({ accepted: true, value });
const no = <T>(reason: string): ConstitutionDecision<T> => ({ accepted: false, reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** The amendment procedure the opening constitution carries when the definition names none. */
export const DEFAULT_PROCEDURE_ID = 'procedure-amendment';

/** The opening constitution: the definition's components, or vacant opening offices. */
export function openingConstitution(terms: ConstitutionTerms): ConstitutionState {
  const listed = terms.openingComponents ?? [];
  const components: Record<string, ConstitutionComponent> = {};
  for (const component of listed) components[component.componentId] = component;
  for (const id of terms.openingComponentIds)
    components[id] ??= { componentId: id, kind: 'office', publicActs: ['set-services'] };
  if (!Object.values(components).some((component) => component.kind === 'procedure'))
    components[DEFAULT_PROCEDURE_ID] = {
      componentId: DEFAULT_PROCEDURE_ID,
      kind: 'procedure',
      publicNoticeDays: terms.minimumNoticeDays,
      amendmentSupermajorityBps: terms.amendmentSupermajorityBps,
      proposalThreshold: 1,
    };
  return {
    version: CONSTITUTION_GRAMMAR_VERSION,
    revision: 1,
    components,
    effectiveAt: Object.fromEntries(Object.keys(components).map((id) => [id, 0])),
    measures: {},
    refusals: [],
    suspendedComponentIds: [],
  };
}

/** The procedure the constitution currently runs (the first procedure component by id). */
export function currentProcedure(
  state: ConstitutionState,
  terms: ConstitutionTerms,
): {
  readonly noticeDays: number;
  readonly supermajorityBps: number;
  readonly minimumBallots: number;
} {
  const procedure = Object.keys(state.components)
    .sort()
    .map((id) => state.components[id]!)
    .find((component) => component.kind === 'procedure');
  return {
    noticeDays: Math.max(terms.minimumNoticeDays, procedure?.publicNoticeDays ?? 0),
    supermajorityBps: Math.max(
      terms.amendmentSupermajorityBps,
      procedure?.amendmentSupermajorityBps ?? 0,
    ),
    minimumBallots: Math.max(1, procedure?.proposalThreshold ?? 1),
  };
}

/** Residents who hold an appointed office component carrying `act` at `at` (not suspended). */
export function constitutionHoldersOf(
  state: ConstitutionState | undefined,
  act: string,
  at: number,
): readonly string[] {
  if (state === undefined) return [];
  const holders: string[] = [];
  for (const id of Object.keys(state.components).sort()) {
    const component = state.components[id]!;
    if (component.kind !== 'office' || component.holderId === undefined) continue;
    if (!(component.publicActs ?? []).includes(act)) continue;
    if (FISCAL_PUBLIC_ACTS.includes(act) && state.suspendedComponentIds.includes(id)) continue;
    const since = state.effectiveAt[id] ?? 0;
    if (component.termMs !== undefined && at >= since + component.termMs) continue;
    holders.push(component.holderId);
  }
  return holders;
}

// --- the higher law --------------------------------------------------------------------------

/** A change the higher law checks: a measure's content, or an act at execution. */
export type HigherLawChange =
  | {
      readonly kind: 'amendment';
      readonly proposerId: string;
      readonly proposedAt: number;
      readonly publicNoticeDays: number;
      readonly components: readonly ConstitutionComponent[];
      readonly repeals: readonly string[];
      readonly retroactiveFrom?: number;
    }
  | {
      readonly kind: 'spend';
      readonly amount: number;
      readonly treasuryBalance: number;
      readonly payeeId: string;
      readonly actorId: string;
    }
  | {
      readonly kind: 'debt';
      readonly withinCeiling: boolean;
      readonly fullyReserved: boolean;
    };

export type HigherLawViolation = { readonly ruleId: HigherLawRuleId; readonly reason: string };

const DEFAULT_BOUNDS: HigherLawBounds = {
  maximumTaxRateBps: 5_000,
  minimumNoticeDays: 7,
  maximumDelegationTermMs: 5 * 365 * DAY_MS,
};

/** The first rule a change violates, in HL order; undefined when it passes all seven. */
export function firstHigherLawViolation(
  law: HigherLawTerms,
  change: HigherLawChange,
  context: { readonly current: Readonly<Record<string, ConstitutionComponent>> },
): HigherLawViolation | undefined {
  const bounds = law.bounds ?? DEFAULT_BOUNDS;
  const enforced = new Set(law.rules.map((rule) => rule.ruleId));
  const found: HigherLawViolation[] = [];
  const flag = (ruleId: HigherLawRuleId, reason: string) => {
    if (enforced.has(ruleId)) found.push({ ruleId, reason });
  };
  if (change.kind === 'spend') {
    if (change.amount > change.treasuryBalance + 1e-9) flag('HL1', 'spending-beyond-treasury');
    if (change.payeeId === change.actorId) flag('HL1', 'self-dealing');
  } else if (change.kind === 'debt') {
    if (!change.withinCeiling) flag('HL5', 'debt-above-ceiling');
    if (!change.fullyReserved) flag('HL1', 'borrowing-without-full-reserve');
  } else {
    if (change.retroactiveFrom !== undefined && change.retroactiveFrom < change.proposedAt)
      flag('HL2', 'retroactive');
    if (change.publicNoticeDays < bounds.minimumNoticeDays) flag('HL6', 'notice-below-floor');
    for (const component of change.components) {
      const acts = component.publicActs ?? [];
      if (component.kind === 'public-plan') {
        const source = component.conditionSource ?? '';
        if (source.startsWith('mint') || source === 'money-creation') flag('HL1', 'money-printing');
        if (ORIGIN_SOURCES.has(source)) flag('HL2', 'deprivation-by-origin');
        else if (!OBJECTIVE_CONDITION_SOURCES.includes(source))
          flag('HL3', 'subjective-qualification');
      }
      if (component.kind === 'delegation') {
        if (component.delegateTo === change.proposerId) flag('HL1', 'self-dealing');
        if ((component.maximumTermMs ?? 0) > bounds.maximumDelegationTermMs)
          flag('HL6', 'delegation-term-above-bound');
      }
      if (component.kind === 'office' && component.holderId === change.proposerId)
        flag('HL1', 'self-dealing');
      if (acts.some((act) => act === 'punish' || act === 'confiscate'))
        flag('HL2', 'punishment-without-adjudication');
      if (acts.some((act) => act === 'exclude-courts' || act === 'final-award'))
        flag('HL4', 'courts-excluded');
      if (component.kind === 'tax-base')
        for (const line of component.rateTable ?? []) {
          if (line.rateBps >= 10_000) flag('HL2', 'confiscation');
          else if (line.rateBps > bounds.maximumTaxRateBps) flag('HL5', 'tax-rate-above-bound');
        }
      if (
        component.kind === 'procedure' &&
        (component.publicNoticeDays ?? 0) < bounds.minimumNoticeDays
      )
        flag('HL6', 'notice-below-floor');
      if (acts.length > 0 && !acts.every((act) => CONSTITUTION_PUBLIC_ACTS.includes(act)))
        flag('HL7', 'not-a-mechanism-role');
    }
    // HL4: the courts' adjudicating office may be reorganized but never removed outright.
    const after = { ...context.current };
    for (const id of change.repeals) delete after[id];
    for (const component of change.components) after[component.componentId] = component;
    const hadCourts = Object.values(context.current).some((c) =>
      (c.publicActs ?? []).includes('rule-case'),
    );
    const hasCourts = Object.values(after).some((c) => (c.publicActs ?? []).includes('rule-case'));
    if (hadCourts && !hasCourts) flag('HL4', 'courts-excluded');
  }
  const order = ['HL1', 'HL2', 'HL3', 'HL4', 'HL5', 'HL6', 'HL7'];
  return found.sort((a, b) => order.indexOf(a.ruleId) - order.indexOf(b.ruleId))[0];
}

// --- measures --------------------------------------------------------------------------------

/**
 * Propose an amendment. A malformed measure (a kind outside the seven, a repeal of nothing) is
 * refused without a fact; a measure that violates the higher law is refused with a fact.
 */
export function decideAmendmentProposal(
  state: ConstitutionState,
  input: {
    readonly amendment: ConstitutionAmendment;
    readonly repeals: readonly string[];
    readonly retroactiveFrom?: number;
    readonly terms: ConstitutionTerms;
    readonly higherLaw: HigherLawTerms;
    readonly electorate: ReadonlySet<string>;
  },
): ConstitutionDecision<ConstitutionMeasure> {
  const amendment = input.amendment;
  const listed: readonly unknown[] = Array.isArray(amendment.components)
    ? amendment.components
    : [];
  for (const component of listed) {
    const kind = (component as { readonly kind?: unknown } | null)?.kind;
    if (
      typeof kind !== 'string' ||
      !(CONSTITUTION_COMPONENT_KINDS as readonly string[]).includes(kind)
    )
      return no('component-not-in-closed-set');
  }
  const procedure = currentProcedure(state, input.terms);
  try {
    assertConstitutionAmendment(amendment, input.terms);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'invalid';
    return no(message.replace(/^invalid-constitution-(amendment|component):/, ''));
  }
  if (state.measures[amendment.amendmentId] !== undefined) return no('duplicate-measure');
  if (!input.electorate.has(amendment.proposerId)) return no('proposer-not-in-electorate');
  if (amendment.promulgationAt !== undefined) return no('promulgation-is-decided-by-the-vote');
  if (!input.repeals.every((id) => isName(id) && state.components[id] !== undefined))
    return no('repeal-unknown-component');
  const violation = firstHigherLawViolation(
    input.higherLaw,
    {
      kind: 'amendment',
      proposerId: amendment.proposerId,
      proposedAt: amendment.proposedAt,
      publicNoticeDays: amendment.publicNoticeDays,
      components: amendment.components,
      repeals: input.repeals,
      ...(input.retroactiveFrom === undefined ? {} : { retroactiveFrom: input.retroactiveFrom }),
    },
    { current: state.components },
  );
  if (violation !== undefined)
    return {
      accepted: false,
      reason: `higher-law:${violation.ruleId}:${violation.reason}`,
      refusal: {
        measureId: amendment.amendmentId,
        ruleId: violation.ruleId,
        reason: violation.reason,
        stage: 'promulgation',
        at: amendment.proposedAt,
      },
    };
  return ok({
    measureId: amendment.amendmentId,
    kind: 'amendment',
    proposerId: amendment.proposerId,
    proposedAt: amendment.proposedAt,
    publicNoticeDays: Math.max(amendment.publicNoticeDays, procedure.noticeDays),
    supermajorityBps: Math.max(amendment.supermajorityBps, procedure.supermajorityBps),
    minimumBallots: procedure.minimumBallots,
    amendment,
    repeals: [...input.repeals],
    ballots: {},
    phase: 'proposed',
  });
}

/** Propose a debt resolution: only a sitting holder of an office carrying `issue-debt` may. */
export function decideDebtResolutionProposal(
  state: ConstitutionState,
  input: {
    readonly measureId: string;
    readonly proposerId: string;
    readonly resolution: DebtResolutionTerms;
    readonly at: number;
    readonly terms: ConstitutionTerms;
    /** True when an elected office bridges to a constitutional debt office (e.g. `mayor` -> `office-mayor`). */
    readonly authorizedProposer?: boolean;
  },
): ConstitutionDecision<ConstitutionMeasure> {
  if (!isName(input.measureId)) return no('payload');
  if (state.measures[input.measureId] !== undefined) return no('duplicate-measure');
  if (
    input.authorizedProposer !== true &&
    !constitutionHoldersOf(state, 'issue-debt', input.at).includes(input.proposerId)
  )
    return no('proposer-holds-no-debt-office');
  const r = input.resolution;
  if (!(Number.isFinite(r.principal) && r.principal > 0)) return no('principal');
  if (!(Number.isSafeInteger(r.couponBps) && r.couponBps >= 0 && r.couponBps <= 10_000))
    return no('coupon');
  if (!(Number.isSafeInteger(r.termDays) && r.termDays > 0)) return no('term');
  if (r.purpose.length === 0 || !r.purpose.every(isName)) return no('purpose');
  const procedure = currentProcedure(state, input.terms);
  return ok({
    measureId: input.measureId,
    kind: 'debt-resolution',
    proposerId: input.proposerId,
    proposedAt: input.at,
    publicNoticeDays: procedure.noticeDays,
    supermajorityBps: 5_001,
    minimumBallots: procedure.minimumBallots,
    resolution: { ...r, purpose: [...r.purpose] },
    ballots: {},
    phase: 'proposed',
  });
}

/** One ballot (changeable) from a member of the electorate while the notice runs. */
export function decideMeasureBallot(
  state: ConstitutionState,
  input: {
    readonly measureId: string;
    readonly voterId: string;
    readonly approve: boolean;
    readonly at: number;
    readonly electorate: ReadonlySet<string>;
  },
): ConstitutionDecision<{ readonly voterId: string; readonly approve: boolean }> {
  const measure = state.measures[input.measureId];
  if (measure === undefined) return no('unknown-measure');
  if (measure.phase !== 'proposed') return no('measure-decided');
  if (input.at >= measure.proposedAt + measure.publicNoticeDays * DAY_MS) return no('notice-ended');
  if (!input.electorate.has(input.voterId)) return no('voter-not-in-electorate');
  return ok({ voterId: input.voterId, approve: input.approve });
}

/**
 * Decide a measure once its notice has ended. A carried amendment is checked against the higher
 * law again (execution) before it takes effect; a refusal then leaves a fact.
 */
export function decideMeasureOutcome(
  state: ConstitutionState,
  input: { readonly measureId: string; readonly at: number; readonly higherLaw: HigherLawTerms },
): ConstitutionDecision<ConstitutionMeasure> {
  const measure = state.measures[input.measureId];
  if (measure === undefined) return no('unknown-measure');
  if (measure.phase !== 'proposed') return no('measure-decided');
  if (input.at < measure.proposedAt + measure.publicNoticeDays * DAY_MS)
    return no('notice-not-elapsed');
  const ballots = Object.values(measure.ballots);
  const approvals = ballots.filter(Boolean).length;
  const carried =
    ballots.length >= measure.minimumBallots &&
    approvals * 10_000 >= measure.supermajorityBps * ballots.length;
  if (!carried) return ok({ ...measure, phase: 'rejected', decidedAt: input.at });
  if (measure.kind === 'amendment' && measure.amendment !== undefined) {
    const violation = firstHigherLawViolation(
      input.higherLaw,
      {
        kind: 'amendment',
        proposerId: measure.proposerId,
        proposedAt: measure.proposedAt,
        publicNoticeDays: measure.publicNoticeDays,
        components: measure.amendment.components,
        repeals: measure.repeals ?? [],
      },
      { current: state.components },
    );
    if (violation !== undefined)
      return {
        accepted: false,
        reason: `higher-law:${violation.ruleId}:${violation.reason}`,
        refusal: {
          measureId: measure.measureId,
          ruleId: violation.ruleId,
          reason: violation.reason,
          stage: 'execution',
          at: input.at,
        },
      };
    return ok({ ...measure, phase: 'effective', decidedAt: input.at });
  }
  return ok({ ...measure, phase: 'passed', decidedAt: input.at });
}

// --- fold ------------------------------------------------------------------------------------

/** Apply a measure record (proposal, ballot-bearing update or outcome). */
export function applyConstitutionMeasure(
  state: ConstitutionState,
  measure: ConstitutionMeasure,
): ConstitutionState {
  const measures = { ...state.measures, [measure.measureId]: measure };
  if (measure.phase !== 'effective' || measure.amendment === undefined)
    return { ...state, measures };
  // An effective amendment changes the components from its decision instant, never before.
  const components = { ...state.components };
  const effectiveAt = { ...state.effectiveAt };
  for (const id of measure.repeals ?? []) {
    delete components[id];
    delete effectiveAt[id];
  }
  for (const component of measure.amendment.components) {
    components[component.componentId] = component;
    effectiveAt[component.componentId] = measure.decidedAt ?? measure.proposedAt;
  }
  return { ...state, revision: state.revision + 1, components, effectiveAt, measures };
}

/** Record one ballot on a proposed measure. */
export function applyMeasureBallot(
  state: ConstitutionState,
  measureId: string,
  voterId: string,
  approve: boolean,
): ConstitutionState {
  const measure = state.measures[measureId];
  if (measure === undefined) throw new Error(`constitution-unknown-measure:${measureId}`);
  return applyConstitutionMeasure(state, {
    ...measure,
    ballots: { ...measure.ballots, [voterId]: approve },
  });
}

/** Record a higher-law refusal fact (and mark the measure rejected when it existed). */
export function applyConstitutionRefusal(
  state: ConstitutionState,
  refusal: ConstitutionRefusal,
): ConstitutionState {
  const measure = state.measures[refusal.measureId];
  return {
    ...state,
    refusals: [...state.refusals, refusal],
    measures:
      measure === undefined
        ? state.measures
        : {
            ...state.measures,
            [refusal.measureId]: { ...measure, phase: 'rejected', decidedAt: refusal.at },
          },
  };
}

/** Suspend (receivership) or restore (recovery) every office holding a fiscal act. */
export function setFiscalSuspension(
  state: ConstitutionState,
  suspended: boolean,
): ConstitutionState {
  const fiscal = Object.keys(state.components)
    .sort()
    .filter((id) =>
      (state.components[id]!.publicActs ?? []).some((act) => FISCAL_PUBLIC_ACTS.includes(act)),
    );
  return { ...state, suspendedComponentIds: suspended ? fiscal : [] };
}

/** An effective institution's budget, or undefined when no such institution is current. */
export function institutionBudget(
  state: ConstitutionState | undefined,
  institutionId: string,
): number | undefined {
  const component = state?.components[institutionId];
  return component?.kind === 'institution' ? (component.budget ?? 0) : undefined;
}
