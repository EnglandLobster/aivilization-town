import { initialOccupationNames, type OccupationCatalog } from './occupation-catalog';
import {
  assertPublicServiceProvisionForTown,
  createPublicServiceProvisionState,
  postForService,
  publicServiceProvisionPolicy,
  recordProvisionService,
  staffedCareWindowAt,
  type PublicServiceProvisionState,
  type PublicServiceProvisionTerms,
} from './publicServiceProvision';

/**
 * public-services-v1: the school, the hospital and public work are wired to public money.
 *
 * - Each budget account pays the service it is named for: the education account pays the public
 *   share of tuition, the healthcare account the public share of care, the infrastructure account
 *   infrastructure operating costs. The named account pays first, then the treasury; what neither
 *   can cover falls to the user (tuition, care) or is not paid (operating costs).
 * - Public wages are paid as work happens, from the treasury; nothing is reserved ahead of others.
 * - The hourly wage of each public occupation and the hospital's terms (care fee, public share,
 *   admissions per hour) are bounded town parameters residents set by direct procedure or by the
 *   office that lists `set-services`. Founding values are the town's earlier fixed ones.
 *
 * Pure decisions only: the world applies the money and records it.
 */
export const PUBLIC_SERVICES_POLICY = {
  version: 'public-services-v1',
  /** Highest hourly wage of a public occupation: about 1.8x the highest founding wage (CEO, 282.9). */
  maxWagePerHour: 500,
  /** Highest care fee per hour of treatment: 10x the founding fee (20). */
  maxCareFeePerHour: 200,
  /** Most care admissions in one hour across the town. */
  maxCareCapacityPerHour: 10_000,
  /** Care admissions are counted per hour, on the founding instant's hourly grid. */
  careWindowMs: 3_600_000,
  /** Which budget account pays which use; the treasury pays after it. */
  accounts: { tuition: 'education', care: 'healthcare', infrastructure: 'infrastructure' },
} as const;
/**
 * A town's money scale for its public services, from its definition: the highest public hourly
 * wage and care fee per hour. A town whose definition gives one runs `public-services-v2`, the
 * same services with those bounds; without one it runs `public-services-v1` and its bounds above.
 */
export type PublicServicesScale = {
  readonly maxWagePerHour: number;
  readonly maxCareFeePerHour: number;
};
export const PUBLIC_SERVICES_SCALED_VERSION = 'public-services-v2';
export type PublicServicesPolicy =
  | typeof PUBLIC_SERVICES_POLICY
  | (Omit<typeof PUBLIC_SERVICES_POLICY, 'version' | 'maxWagePerHour' | 'maxCareFeePerHour'> & {
      readonly version: typeof PUBLIC_SERVICES_SCALED_VERSION;
      readonly maxWagePerHour: number;
      readonly maxCareFeePerHour: number;
    });
/** Throws `invalid-public-services-scale`. */
export function assertPublicServicesScale(scale: PublicServicesScale): void {
  if (
    !exact(scale, ['maxWagePerHour', 'maxCareFeePerHour']) ||
    !finite(scale.maxWagePerHour, Number.MIN_VALUE, Number.MAX_SAFE_INTEGER) ||
    !finite(scale.maxCareFeePerHour, Number.MIN_VALUE, Number.MAX_SAFE_INTEGER)
  )
    throw Error('invalid-public-services-scale');
}
/** The public services policy a town runs: v1 without a scale, v2 with the scale's bounds. */
export function publicServicesPolicy(scale?: PublicServicesScale): PublicServicesPolicy {
  if (scale === undefined) return PUBLIC_SERVICES_POLICY;
  assertPublicServicesScale(scale);
  return {
    ...structuredClone(PUBLIC_SERVICES_POLICY),
    version: PUBLIC_SERVICES_SCALED_VERSION,
    maxWagePerHour: scale.maxWagePerHour,
    maxCareFeePerHour: scale.maxCareFeePerHour,
  };
}
/** The scale a public services policy was made from (undefined for v1). */
export function publicServicesScaleOf(
  policy: PublicServicesPolicy,
): PublicServicesScale | undefined {
  return policy.version === PUBLIC_SERVICES_SCALED_VERSION
    ? { maxWagePerHour: policy.maxWagePerHour, maxCareFeePerHour: policy.maxCareFeePerHour }
    : undefined;
}
export type PublicServicePayer = 'education' | 'healthcare' | 'infrastructure' | 'treasury';
export type PublicCareTerms = {
  readonly feePerHour: number;
  /** Fraction (0 to 1) of each care fee that public money pays: healthcare account, then treasury. */
  readonly publicShare: number;
  /** Admissions per hour across the town; 0 closes the hospital. */
  readonly capacityPerHour: number;
};
export type PublicServicesTerms = {
  /** Hourly gross wage of every public occupation (all of them, by name). */
  readonly wagesPerHour: Readonly<Record<string, number>>;
  readonly care: PublicCareTerms;
};
export type PublicServicesSource =
  | { readonly kind: 'founding' }
  | {
      /** A voted decision, or an office act (its ID in `proposalId`). */
      readonly kind: 'public-decision';
      readonly proposalId: string;
      readonly actorId: string;
      readonly procedureRevision: number;
    };
export type PublicServicesRevision = {
  readonly revision: number;
  readonly terms: PublicServicesTerms;
  readonly changedAt: number;
  readonly source: PublicServicesSource;
};
export type PublicServicesState = {
  readonly policy: PublicServicesPolicy;
  readonly foundedAt: number;
  readonly current: PublicServicesRevision;
  /** Care admissions in the hour that starts at `startsAt`. */
  readonly careWindow: { readonly startsAt: number; readonly admitted: number };
  /** What each public payer has spent, by use (tuition, care, wages, ...). */
  readonly spending: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** Public wages: gross paid as work happened, and gross that lapsed because nothing could pay it. */
  readonly wages: { readonly paid: number; readonly lapsed: number };
  /**
   * public-service-provision-v1: posts, staffed-service counters and revenue; present only when the
   * town's definition opted in. It is orthogonal to the public-services policy version.
   */
  readonly provision?: PublicServiceProvisionState;
};
export type PublicServicesChanged = {
  readonly previousRevision: number;
  readonly next: PublicServicesRevision;
};

const finite = (n: unknown, min: number, max: number) =>
  typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
const exact = (o: unknown, keys: readonly string[]) =>
  !!o &&
  typeof o === 'object' &&
  !Array.isArray(o) &&
  Object.keys(o).length === keys.length &&
  keys.every((k) => Object.hasOwn(o, k));
const micros = (n: number) => Number.isSafeInteger(n) && n >= 0;
/** Counters keep whole micros, so sums of many settlements stay exact decimals. */
const toMicros = (n: number) => Math.round(n * 1_000_000) / 1_000_000;

/**
 * Shape and bounds of terms, without the town's catalogs: what event appliers check, so a recorded
 * revision replays whatever the catalogs say today.
 */
export function assertPublicServicesTerms(
  t: PublicServicesTerms,
  /** The policy in force (`PUBLIC_SERVICES_POLICY` for v1). */
  p: PublicServicesPolicy,
): void {
  if (
    !exact(t, ['wagesPerHour', 'care']) ||
    !exact(t.wagesPerHour, Object.keys(t.wagesPerHour ?? {})) ||
    Object.values(t.wagesPerHour).some((n) => !finite(n, 0, p.maxWagePerHour)) ||
    !exact(t.care, ['feePerHour', 'publicShare', 'capacityPerHour']) ||
    !finite(t.care.feePerHour, 0, p.maxCareFeePerHour) ||
    !finite(t.care.publicShare, 0, 1) ||
    !Number.isSafeInteger(t.care.capacityPerHour) ||
    t.care.capacityPerHour < 0 ||
    t.care.capacityPerHour > p.maxCareCapacityPerHour
  )
    throw Error('public-services-terms-outside-bounds');
}
/** Decision time: within bounds, and a wage for exactly every occupation of the town. */
export function assertPublicServicesTermsForTown(
  t: PublicServicesTerms,
  occupations: OccupationCatalog,
  policy: PublicServicesPolicy,
): void {
  assertPublicServicesTerms(t, policy);
  if (!exact(t.wagesPerHour, initialOccupationNames(occupations)))
    throw Error('public-services-terms-outside-bounds');
}
/**
 * The town definition's founding terms of public services, beyond what the town's catalogs give:
 * the public share of care and the hospital's admissions each settlement (district or area) adds.
 */
export type PublicServicesFoundingTerms = {
  readonly care: {
    readonly publicShare: number;
    readonly capacityPerSettlementHour: number;
  };
};
export function assertPublicServicesFoundingTerms(t: PublicServicesFoundingTerms): void {
  if (
    !exact(t, ['care']) ||
    !exact(t.care, ['publicShare', 'capacityPerSettlementHour']) ||
    !finite(t.care.publicShare, 0, 1) ||
    !Number.isSafeInteger(t.care.capacityPerSettlementHour) ||
    t.care.capacityPerSettlementHour < 0 ||
    t.care.capacityPerSettlementHour > PUBLIC_SERVICES_POLICY.maxCareCapacityPerHour
  )
    throw Error('invalid-public-services-founding-terms');
}
/**
 * The terms a town founds public services on: each public occupation's hourly wage is its wage per
 * labor reference period scaled to an hour; the care fee is the treatment cost per hour; the public
 * share as founded; capacity is the per-settlement admissions times the settlements, up to the
 * policy's bound.
 */
export function foundingPublicServicesTerms(input: {
  readonly founding: PublicServicesFoundingTerms;
  readonly occupations: OccupationCatalog;
  /** The wage of an occupation per labor reference period. */
  readonly wagePerReferencePeriod: (occupation: string) => number;
  readonly referenceSeconds: number;
  readonly treatmentCostPerSecond: number;
  readonly settlements: number;
}): PublicServicesTerms {
  assertPublicServicesFoundingTerms(input.founding);
  if (!Number.isSafeInteger(input.settlements) || input.settlements < 1)
    throw Error('invalid-public-services-settlements');
  if (!finite(input.referenceSeconds, Number.MIN_VALUE, Number.MAX_VALUE))
    throw Error('invalid-public-services-reference-period');
  return {
    wagesPerHour: Object.fromEntries(
      initialOccupationNames(input.occupations).map((name) => [
        name,
        (input.wagePerReferencePeriod(name) * 3600) / input.referenceSeconds,
      ]),
    ),
    care: {
      feePerHour: toMicros(input.treatmentCostPerSecond * 3600),
      publicShare: input.founding.care.publicShare,
      capacityPerHour: Math.min(
        input.founding.care.capacityPerSettlementHour * input.settlements,
        PUBLIC_SERVICES_POLICY.maxCareCapacityPerHour,
      ),
    },
  };
}
/** Wages are recorded in the catalog's occupation order. */
const copyTerms = (
  t: PublicServicesTerms,
  occupations: OccupationCatalog,
): PublicServicesTerms => ({
  wagesPerHour: Object.fromEntries(
    initialOccupationNames(occupations).map((n) => [n, t.wagesPerHour[n]!]),
  ),
  care: {
    feePerHour: t.care.feePerHour,
    publicShare: t.care.publicShare,
    capacityPerHour: t.care.capacityPerHour,
  },
});
export function createPublicServicesState(input: {
  readonly at: number;
  readonly terms: PublicServicesTerms;
  readonly occupations: OccupationCatalog;
  /** The town's public services scale (its definition's); absent: public-services-v1. */
  readonly scale?: PublicServicesScale;
  /**
   * public-service-provision-v1: the town's post catalog; absent: services are as before. When
   * present, the state carries the provision counters keyed for that policy.
   */
  readonly provision?: PublicServiceProvisionTerms;
}): PublicServicesState {
  if (!Number.isSafeInteger(input.at) || input.at < 0)
    throw Error('invalid-public-services-founding');
  const policy = publicServicesPolicy(input.scale);
  assertPublicServicesTermsForTown(input.terms, input.occupations, policy);
  if (input.provision) assertPublicServiceProvisionForTown(input.provision, input.occupations);
  return {
    policy: structuredClone(policy),
    foundedAt: input.at,
    current: {
      revision: 1,
      terms: copyTerms(input.terms, input.occupations),
      changedAt: input.at,
      source: { kind: 'founding' },
    },
    careWindow: { startsAt: input.at, admitted: 0 },
    spending: {},
    wages: { paid: 0, lapsed: 0 },
    ...(input.provision
      ? {
          provision: createPublicServiceProvisionState(
            publicServiceProvisionPolicy(input.provision),
            input.at,
          ),
        }
      : {}),
  };
}
export function enactPublicServices(input: {
  readonly state: PublicServicesState;
  readonly at: number;
  readonly expectedRevision: number;
  readonly terms: PublicServicesTerms;
  readonly source: Extract<PublicServicesSource, { kind: 'public-decision' }>;
  readonly occupations: OccupationCatalog;
}): PublicServicesChanged {
  const s = input.state;
  if (input.expectedRevision !== s.current.revision)
    throw Error('public-services-revision-conflict');
  assertPublicServicesTermsForTown(input.terms, input.occupations, s.policy);
  return {
    previousRevision: s.current.revision,
    next: {
      revision: s.current.revision + 1,
      terms: copyTerms(input.terms, input.occupations),
      changedAt: input.at,
      source: { ...input.source },
    },
  };
}
export function applyPublicServicesChange(
  s: PublicServicesState,
  c: PublicServicesChanged,
): PublicServicesState {
  if (c.previousRevision !== s.current.revision || c.next.revision !== s.current.revision + 1)
    throw Error('public-services-revision-conflict');
  // Structural and state-internal: a revision prices the same occupations as the one it replaces.
  assertPublicServicesTerms(c.next.terms, s.policy);
  if (!exact(c.next.terms.wagesPerHour, Object.keys(s.current.terms.wagesPerHour)))
    throw Error('public-services-terms-outside-bounds');
  return { ...s, current: structuredClone(c.next) };
}

/**
 * Who pays a public share, in integer micros: the named account first, then the treasury; the
 * rest is unpaid (the user pays it, or it is not paid at all). Never more than either holds.
 * Other packages (infrastructure operating costs) call this with the infrastructure account.
 */
export function publicFundsSplit(input: {
  readonly amountMicros: number;
  readonly accountMicros: number;
  readonly treasuryMicros: number;
}): {
  readonly accountMicros: number;
  readonly treasuryMicros: number;
  readonly unpaidMicros: number;
} {
  if (![input.amountMicros, input.accountMicros, input.treasuryMicros].every(micros))
    throw Error('invalid-public-funds-split');
  const account = Math.min(input.amountMicros, input.accountMicros);
  const treasury = Math.min(input.amountMicros - account, input.treasuryMicros);
  return {
    accountMicros: account,
    treasuryMicros: treasury,
    unpaidMicros: input.amountMicros - account - treasury,
  };
}
/** Whole micros a public balance can pay now (never rounded up). */
export const spendableMicros = (balance: number | undefined) =>
  Math.max(0, Math.floor((balance ?? 0) * 1_000_000));

/** Adds spending to the counters; amounts in money units, zero ignored. */
export function recordPublicSpending(
  s: PublicServicesState,
  payments: readonly {
    readonly payer: PublicServicePayer;
    readonly use: string;
    readonly amount: number;
  }[],
): PublicServicesState {
  let spending = s.spending;
  for (const p of payments) {
    if (!Number.isFinite(p.amount) || p.amount < 0) throw Error('invalid-public-spending');
    if (p.amount === 0) continue;
    const byUse = spending[p.payer] ?? {};
    spending = {
      ...spending,
      [p.payer]: { ...byUse, [p.use]: toMicros((byUse[p.use] ?? 0) + p.amount) },
    };
  }
  return spending === s.spending ? s : { ...s, spending };
}

/** The care admissions window that contains `at`, with its count reset when a new hour began. */
export function careWindowAt(s: PublicServicesState, at: number) {
  const ms = s.policy.careWindowMs;
  const startsAt = s.foundedAt + Math.floor((at - s.foundedAt) / ms) * ms;
  return startsAt === s.careWindow.startsAt ? s.careWindow : { startsAt, admitted: 0 };
}

export type PublicCareQuote = {
  readonly policyVersion: PublicServicesPolicy['version'];
  readonly revision: number;
  readonly durationSeconds: number;
  readonly feePerHour: number;
  readonly publicShare: number;
  readonly totalMicros: number;
  /** Paid by the healthcare account, then the treasury, then the patient. */
  readonly accountMicros: number;
  readonly treasuryMicros: number;
  readonly residentMicros: number;
  /** The admissions window after this admission. */
  readonly window: { readonly startsAt: number; readonly admitted: number };
  /** public-service-provision-v1: present only when the town's own staff supplied this admission. */
  readonly provider?: 'public-staffed';
  /** public-service-provision-v1: the staffed admissions window after this admission. */
  readonly staffedWindow?: { readonly startsAt: number; readonly staffedAdmitted: number };
};
/**
 * One admission to care: refused when the hour's admissions are used up or the patient cannot pay
 * their share; otherwise the split of the fee among the healthcare account, treasury and patient.
 * With a provision policy and on-duty staff at the patient's place, the town supplies the care:
 * the patient pays only the non-public share straight to the healthcare account and no budget
 * account or the treasury pays anything.
 */
export function decidePublicCare(input: {
  readonly state: PublicServicesState;
  readonly at: number;
  readonly durationSeconds: number;
  readonly healthcareMicros: number;
  readonly treasuryMicros: number;
  readonly patientMicros: number;
  /**
   * On-duty staff for the town's staffed healthcare post at the patient's place; only supplied by
   * the world when provision is on and the patient is at such a place.
   */
  readonly staffing?: { readonly onDutyStaff: number };
}): { accepted: true; quote: PublicCareQuote } | { accepted: false; reason: string } {
  const s = input.state,
    t = s.current.terms.care;
  if (!finite(input.durationSeconds, 0, Number.MAX_SAFE_INTEGER) || input.at < s.foundedAt)
    return { accepted: false, reason: 'invalid-public-care-request' };
  const window = careWindowAt(s, input.at);
  if (window.admitted >= t.capacityPerHour)
    return { accepted: false, reason: 'public-care-capacity-full' };
  const totalMicros = Math.round((t.feePerHour * input.durationSeconds * 1_000_000) / 3600);
  // public-service-provision-v1: a staffed town clinic serves the patient itself until its staffed
  // capacity for the hour is used; beyond it, or with nobody on duty, care falls back to outside.
  if (s.provision && input.staffing && input.staffing.onDutyStaff > 0) {
    const sw = staffedCareWindowAt(s, input.at),
      cap = postForService(s.provision.policy, 'healthcare').perStaff * input.staffing.onDutyStaff;
    if (sw.staffedAdmitted < cap) {
      const residentMicros = Math.max(0, totalMicros - Math.round(totalMicros * t.publicShare));
      if (residentMicros > input.patientMicros)
        return { accepted: false, reason: 'public-care-patient-share-unaffordable' };
      return {
        accepted: true,
        quote: {
          policyVersion: s.policy.version,
          revision: s.current.revision,
          durationSeconds: input.durationSeconds,
          feePerHour: t.feePerHour,
          publicShare: t.publicShare,
          totalMicros,
          accountMicros: 0,
          treasuryMicros: 0,
          residentMicros,
          provider: 'public-staffed',
          staffedWindow: { startsAt: sw.startsAt, staffedAdmitted: sw.staffedAdmitted + 1 },
          window: { startsAt: window.startsAt, admitted: window.admitted + 1 },
        },
      };
    }
  }
  const split = publicFundsSplit({
    amountMicros: Math.min(totalMicros, Math.round(totalMicros * t.publicShare)),
    accountMicros: input.healthcareMicros,
    treasuryMicros: input.treasuryMicros,
  });
  const residentMicros = totalMicros - split.accountMicros - split.treasuryMicros;
  if (residentMicros > input.patientMicros)
    return { accepted: false, reason: 'public-care-patient-share-unaffordable' };
  return {
    accepted: true,
    quote: {
      policyVersion: s.policy.version,
      revision: s.current.revision,
      durationSeconds: input.durationSeconds,
      feePerHour: t.feePerHour,
      publicShare: t.publicShare,
      totalMicros,
      accountMicros: split.accountMicros,
      treasuryMicros: split.treasuryMicros,
      residentMicros,
      window: { startsAt: window.startsAt, admitted: window.admitted + 1 },
    },
  };
}
export function applyPublicCare(s: PublicServicesState, q: PublicCareQuote): PublicServicesState {
  if (q.provider === 'public-staffed') {
    if (!s.provision || !q.staffedWindow) throw Error('invalid-public-service-provision');
    const current = s.provision;
    const next = recordProvisionService(current, 'healthcare', {
      revenue: q.residentMicros / 1_000_000,
      kind: 'staffed',
    });
    return {
      ...s,
      careWindow: { ...q.window },
      provision: { ...next, careWindow: { ...q.staffedWindow } },
    };
  }
  const applied = {
    ...recordPublicSpending(s, [
      { payer: 'healthcare', use: 'care', amount: q.accountMicros / 1_000_000 },
      { payer: 'treasury', use: 'care', amount: q.treasuryMicros / 1_000_000 },
    ]),
    careWindow: { ...q.window },
  };
  return s.provision
    ? {
        ...applied,
        provision: recordProvisionService(applied.provision!, 'healthcare', { kind: 'external' }),
      }
    : applied;
}
/** Public wages settled: gross paid from `payer` (the treasury, or a service account) and gross lapsed. */
export function applyPublicWages(
  s: PublicServicesState,
  paidMicros: number,
  lapsedMicros: number,
  payer: PublicServicePayer = 'treasury',
): PublicServicesState {
  if (!micros(paidMicros) || !micros(lapsedMicros)) throw Error('invalid-public-wages');
  if (!paidMicros && !lapsedMicros) return s;
  return {
    ...recordPublicSpending(s, [{ payer, use: 'wages', amount: paidMicros / 1_000_000 }]),
    wages: {
      paid: toMicros(s.wages.paid + paidMicros / 1_000_000),
      lapsed: toMicros(s.wages.lapsed + lapsedMicros / 1_000_000),
    },
  };
}
/** The wage per labor reference period of a public occupation under the terms in force. */
export function publicServicesWage(
  s: PublicServicesState,
  occupation: string,
  referenceSeconds: number,
): number | undefined {
  const perHour = s.current.terms.wagesPerHour[occupation];
  return perHour === undefined ? undefined : (perHour * referenceSeconds) / 3600;
}
