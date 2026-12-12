/**
 * resident-driven-provision-v1: public relief is an institution residents set, not something the
 * code hands out. It starts off. Residents enact terms (who qualifies by one body measure below a
 * threshold, and how much) through their public procedure or an office that lists `set-relief`;
 * from then on, at each daily boundary, every living resident who qualifies is paid the enacted
 * amount from the treasury, whole, in resident-ID order. What the treasury cannot pay lapses: no
 * debt, no partial payment, and never new money or goods. The code chooses nothing beyond the terms.
 */
export const RESIDENT_DRIVEN_PROVISION_POLICY = {
  version: 'resident-driven-provision-v1',
  /** Payments are decided at boundaries this far apart, counted from the founding instant. */
  cadenceMs: 86_400_000,
  /** Largest payment to one resident at one boundary (cents). */
  maxAmount: 5_000,
  /** Largest threshold: the body's maximum (resident-rhythm-v1). */
  maxBelow: 100,
} as const;
export type PublicReliefAxis = 'satiety' | 'energy' | 'health';
/** Off when `amount` is 0. Otherwise a living resident whose `axis` is below `below` qualifies. */
export type PublicReliefTerms = {
  readonly axis: PublicReliefAxis;
  readonly below: number;
  readonly amount: number;
};
export const PUBLIC_RELIEF_OFF: PublicReliefTerms = { axis: 'satiety', below: 0, amount: 0 };
export type PublicReliefSource =
  | { readonly kind: 'founding' }
  | {
      /** A voted decision, or an office act (its ID in `proposalId`). */
      readonly kind: 'public-decision';
      readonly proposalId: string;
      readonly actorId: string;
      readonly procedureRevision: number;
    };
export type PublicReliefRevision = {
  readonly revision: number;
  readonly terms: PublicReliefTerms;
  readonly changedAt: number;
  readonly source: PublicReliefSource;
};
export type PublicReliefState = {
  readonly policy: typeof RESIDENT_DRIVEN_PROVISION_POLICY;
  readonly foundedAt: number;
  readonly current: PublicReliefRevision;
  /** The next boundary while relief is on; absent while it is off. */
  readonly nextAt?: number;
  readonly paid: number;
  readonly lapsed: number;
};
export type PublicReliefChanged = {
  readonly previousRevision: number;
  readonly next: PublicReliefRevision;
  readonly nextAt?: number;
};
export type PublicReliefPayment = {
  readonly residentId: string;
  /** The body measure that qualified them, as it was at the boundary. */
  readonly measure: number;
  readonly paid: number;
  readonly lapsed: number;
};
/** One boundary: the terms in force, who they attribute to, and every qualifying resident. */
export type PublicReliefSettlement = {
  readonly policyVersion: typeof RESIDENT_DRIVEN_PROVISION_POLICY.version;
  readonly at: number;
  readonly revision: number;
  readonly terms: PublicReliefTerms;
  readonly source: PublicReliefSource;
  readonly payments: readonly PublicReliefPayment[];
  readonly nextAt: number;
};
export type PublicReliefBody = Readonly<Record<PublicReliefAxis, number>>;

const AXES: readonly PublicReliefAxis[] = ['satiety', 'energy', 'health'];
export const publicReliefOn = (t: PublicReliefTerms) => t.amount > 0 && t.below > 0;

export function assertPublicReliefTerms(t: PublicReliefTerms): void {
  const p = RESIDENT_DRIVEN_PROVISION_POLICY;
  if (
    !t ||
    typeof t !== 'object' ||
    Array.isArray(t) ||
    Object.keys(t).length !== 3 ||
    !AXES.includes(t.axis) ||
    typeof t.below !== 'number' ||
    !Number.isFinite(t.below) ||
    t.below < 0 ||
    t.below > p.maxBelow ||
    !Number.isSafeInteger(t.amount) ||
    t.amount < 0 ||
    t.amount > p.maxAmount
  )
    throw Error('public-relief-terms-outside-bounds');
}
export function createPublicReliefState(at: number): PublicReliefState {
  if (!Number.isSafeInteger(at) || at < 0) throw Error('invalid-public-relief-founding');
  return {
    policy: { ...RESIDENT_DRIVEN_PROVISION_POLICY },
    foundedAt: at,
    current: {
      revision: 1,
      terms: { ...PUBLIC_RELIEF_OFF },
      changedAt: at,
      source: { kind: 'founding' },
    },
    paid: 0,
    lapsed: 0,
  };
}
/** The first boundary strictly after `at`, on the founding instant's daily grid. */
function boundaryAfter(s: PublicReliefState, at: number) {
  const c = s.policy.cadenceMs;
  return s.foundedAt + (Math.floor((at - s.foundedAt) / c) + 1) * c;
}
/** A change of terms; switching on schedules the next boundary, switching off clears it. */
export function enactPublicRelief(input: {
  readonly state: PublicReliefState;
  readonly at: number;
  readonly expectedRevision: number;
  readonly terms: PublicReliefTerms;
  readonly source: Extract<PublicReliefSource, { kind: 'public-decision' }>;
}): PublicReliefChanged {
  const s = input.state;
  if (input.expectedRevision !== s.current.revision) throw Error('public-relief-revision-conflict');
  assertPublicReliefTerms(input.terms);
  const on = publicReliefOn(input.terms);
  const nextAt = on ? (s.nextAt ?? boundaryAfter(s, input.at)) : undefined;
  return {
    previousRevision: s.current.revision,
    next: {
      revision: s.current.revision + 1,
      terms: { axis: input.terms.axis, below: input.terms.below, amount: input.terms.amount },
      changedAt: input.at,
      source: { ...input.source },
    },
    ...(nextAt === undefined ? {} : { nextAt }),
  };
}
export function applyPublicReliefChange(
  s: PublicReliefState,
  c: PublicReliefChanged,
): PublicReliefState {
  if (c.previousRevision !== s.current.revision || c.next.revision !== s.current.revision + 1)
    throw Error('public-relief-revision-conflict');
  const { nextAt: _old, ...rest } = s;
  void _old;
  return {
    ...rest,
    current: structuredClone(c.next),
    ...(c.nextAt === undefined ? {} : { nextAt: c.nextAt }),
  };
}
/**
 * Due exactly at the boundary while relief is on. Qualifying residents in ID order are paid whole
 * while the treasury lasts; the rest of the boundary's payments lapse.
 */
export function decidePublicReliefSettlement(
  s: PublicReliefState,
  at: number,
  facts: {
    readonly bodies: Readonly<Record<string, PublicReliefBody>>;
    readonly treasury: number;
  },
): PublicReliefSettlement | undefined {
  if (s.nextAt === undefined || at !== s.nextAt) return undefined;
  const t = s.current.terms;
  let treasury = facts.treasury;
  const payments: PublicReliefPayment[] = [];
  for (const residentId of Object.keys(facts.bodies).sort((a, b) => a.localeCompare(b, 'en'))) {
    const measure = facts.bodies[residentId]![t.axis];
    if (!(measure < t.below)) continue;
    const paid = treasury >= t.amount ? t.amount : 0;
    treasury -= paid;
    payments.push({ residentId, measure, paid, lapsed: t.amount - paid });
  }
  return {
    policyVersion: s.policy.version,
    at,
    revision: s.current.revision,
    terms: { ...t },
    source: structuredClone(s.current.source),
    payments,
    nextAt: at + s.policy.cadenceMs,
  };
}
export function applyPublicReliefSettlement(
  s: PublicReliefState,
  x: PublicReliefSettlement,
): PublicReliefState {
  return {
    ...s,
    nextAt: x.nextAt,
    paid: s.paid + x.payments.reduce((a, p) => a + p.paid, 0),
    lapsed: s.lapsed + x.payments.reduce((a, p) => a + p.lapsed, 0),
  };
}
