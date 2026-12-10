/**
 * `patents-v1` aggregate: published, time-limited exclusivity, licences and suits (RFC W3 §4 D9).
 *
 * - A registered artifact may be patented once by its registrant; the full specification is public
 *   from the grant, the term is at most the definition's ceiling and the filing fee is the
 *   definition's.
 * - On expiry a cadence moves the patent to the public domain; nothing a holder does can extend it.
 * - A licence never outlives its patent; a per-unit licence owes `units × fee`, read from
 *   committed output facts, and is paid as a balanced transfer.
 * - Infringement is physically possible: nothing here blocks a process or a sale. The holder sues
 *   with committed sales facts, and a sitting judge may award at most those sales.
 *
 * Pure decisions over committed state; no clock, randomness or I/O.
 */
import {
  PATENTS_VERSION,
  assertPatentGrant,
  assertPatentLicense,
  type PatentGrant,
  type PatentLicense,
  type PatentStatus,
  type PatentTerms,
} from './patents';

export type PatentRecord = {
  readonly grant: PatentGrant;
  readonly status: PatentStatus;
  readonly expiredAt?: number;
};

export type PatentLicenseRecord = PatentLicense & {
  /** Output units the licensee already paid royalties on. */
  readonly unitsPaid: number;
  readonly royaltiesPaid: number;
};

/** One committed infringing sale a suit cites: its fact id and the money it brought in. */
export type InfringingSale = {
  readonly factId: string;
  readonly amount: number;
};

export type PatentSuit = {
  readonly suitId: string;
  readonly patentId: string;
  readonly holderId: string;
  readonly defendantId: string;
  readonly sales: readonly InfringingSale[];
  readonly filedAt: number;
  readonly status: 'filed' | 'ruled';
  readonly judgeId?: string;
  readonly award?: number;
  readonly ruledAt?: number;
};

export type PatentLedgerState = {
  readonly patents: Readonly<Record<string, PatentRecord>>;
  readonly byArtifact: Readonly<Record<string, string>>;
  readonly licenses: Readonly<Record<string, PatentLicenseRecord>>;
  readonly suits: Readonly<Record<string, PatentSuit>>;
};

export const emptyPatentLedger = (): PatentLedgerState => ({
  patents: {},
  byArtifact: {},
  licenses: {},
  suits: {},
});

export type PatentDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const accept = <T>(value: T): PatentDecision<T> => ({ accepted: true, value });
const refuse = <T>(reason: string): PatentDecision<T> => ({ accepted: false, reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** A patent filing: the registrant asks, pays the fee and publishes the full specification. */
export function decidePatentFiling(input: {
  readonly state: PatentLedgerState;
  readonly terms: PatentTerms;
  readonly patentId: string;
  readonly artifactId: string;
  readonly applicantId: string;
  /** The artifact's registrant, or undefined when no registered artifact has this id. */
  readonly registrantId: string | undefined;
  readonly termMs: number;
  readonly at: number;
}): PatentDecision<PatentGrant> {
  if (!isName(input.patentId)) return refuse('patent:patentId');
  if (input.registrantId === undefined) return refuse('patent:unknown-artifact');
  if (input.registrantId !== input.applicantId) return refuse('patent:applicant-not-registrant');
  const existing = input.state.byArtifact[input.artifactId];
  if (existing !== undefined) return refuse(`patent:already-patented:${existing}`);
  if (input.state.patents[input.patentId] !== undefined) return refuse('patent:duplicate-id');
  if (!Number.isSafeInteger(input.termMs) || input.termMs <= 0) return refuse('patent:term');
  if (input.termMs > input.terms.maximumTermMs) return refuse('patent:term-above-cap');
  const grant: PatentGrant = {
    version: PATENTS_VERSION,
    patentId: input.patentId,
    artifactId: input.artifactId,
    holderId: input.applicantId,
    filedAt: input.at,
    expiresAt: input.at + input.termMs,
    published: true,
    fee: input.terms.filingFee,
  };
  assertPatentGrant(grant, input.terms);
  return accept(grant);
}

/** True while the patent is in force at `at` (granted and not yet expired). */
export function patentInForce(record: PatentRecord | undefined, at: number): boolean {
  return record !== undefined && record.status === 'granted' && at < record.grant.expiresAt;
}

/** A licence: the holder grants it; it never outlives the patent and is not self-dealing. */
export function decidePatentLicense(input: {
  readonly state: PatentLedgerState;
  readonly license: PatentLicense;
}): PatentDecision<PatentLicense> {
  const { license } = input;
  const record = input.state.patents[license.patentId];
  if (record === undefined) return refuse('patent:unknown-patent');
  if (!patentInForce(record, license.grantedAt)) return refuse('patent:not-in-force');
  if (record.grant.holderId !== license.licensorId) return refuse('patent:licensor-not-holder');
  if (input.state.licenses[license.licenseId] !== undefined)
    return refuse('patent:duplicate-license');
  if (license.grantedAt + license.termMs > record.grant.expiresAt)
    return refuse('patent:beyond-patent-term');
  // An exclusive licence admits no other live licence over an overlapping district (an empty
  // district list is the whole town); a non-exclusive one may not overlap a live exclusive one.
  const overlaps = (left: readonly string[], right: readonly string[]) =>
    left.length === 0 || right.length === 0 || left.some((district) => right.includes(district));
  const clash = Object.values(input.state.licenses).some(
    (other) =>
      other.patentId === license.patentId &&
      other.grantedAt + other.termMs > license.grantedAt &&
      (other.exclusive || license.exclusive) &&
      overlaps(other.districtIds, license.districtIds),
  );
  if (clash) return refuse('patent:exclusive-clash');
  try {
    assertPatentLicense(license, record.grant);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : 'patent:license');
  }
  return accept(license);
}

/**
 * The royalty a per-unit licence owes for `units` more committed output units. A fixed-fee licence
 * paid its fee when it was granted and owes nothing per unit.
 */
export function patentRoyaltyDue(license: PatentLicense, units: number): number {
  if (!Number.isFinite(units) || units < 0) throw new Error('invalid-patent-royalty:units');
  return license.feeKind === 'per-unit' ? round2(units * license.fee) : 0;
}

/** Patents whose expiry instant falls in `(from, to]`, in expiry then id order. */
export function duePatentExpiries(
  state: PatentLedgerState,
  from: number,
  to: number,
): readonly { readonly patentId: string; readonly at: number }[] {
  return Object.values(state.patents)
    .filter(
      (record) =>
        record.status === 'granted' &&
        record.grant.expiresAt > from &&
        record.grant.expiresAt <= to,
    )
    .map((record) => ({ patentId: record.grant.patentId, at: record.grant.expiresAt }))
    .sort((left, right) =>
      left.at !== right.at
        ? left.at - right.at
        : left.patentId < right.patentId
          ? -1
          : left.patentId > right.patentId
            ? 1
            : 0,
    );
}

/** A suit: the holder files against a defendant with committed infringing sales. */
export function decidePatentSuit(input: {
  readonly state: PatentLedgerState;
  readonly suitId: string;
  readonly patentId: string;
  readonly holderId: string;
  readonly defendantId: string;
  readonly sales: readonly InfringingSale[];
  readonly at: number;
}): PatentDecision<PatentSuit> {
  const record = input.state.patents[input.patentId];
  if (record === undefined) return refuse('patent:unknown-patent');
  if (record.grant.holderId !== input.holderId) return refuse('patent:plaintiff-not-holder');
  if (input.holderId === input.defendantId) return refuse('patent:self-suit');
  if (input.state.suits[input.suitId] !== undefined) return refuse('patent:duplicate-suit');
  if (input.sales.length === 0) return refuse('patent:no-infringing-fact');
  const licensed = Object.values(input.state.licenses).some(
    (license) =>
      license.patentId === input.patentId &&
      license.licenseeId === input.defendantId &&
      license.grantedAt + license.termMs > input.at,
  );
  if (licensed) return refuse('patent:defendant-licensed');
  for (const sale of input.sales)
    if (!isName(sale.factId) || !isAmount(sale.amount)) return refuse('patent:sale');
  return accept({
    suitId: input.suitId,
    patentId: input.patentId,
    holderId: input.holderId,
    defendantId: input.defendantId,
    sales: input.sales,
    filedAt: input.at,
    status: 'filed',
  });
}

/** The award ceiling: the committed sales of the infringing goods the suit cites. */
export function patentAwardCeiling(suit: PatentSuit): number {
  return round2(suit.sales.reduce((sum, sale) => sum + sale.amount, 0));
}

/** A ruling: a sitting judge awards between zero and the ceiling; the code never sets the sum. */
export function decidePatentRuling(input: {
  readonly suit: PatentSuit | undefined;
  readonly judgeId: string;
  readonly judgeSitting: boolean;
  readonly award: number;
  readonly at: number;
}): PatentDecision<PatentSuit> {
  const { suit } = input;
  if (suit === undefined) return refuse('patent:unknown-suit');
  if (suit.status !== 'filed') return refuse('patent:suit-already-ruled');
  if (!input.judgeSitting) return refuse('patent:not-a-sitting-judge');
  if (input.judgeId === suit.holderId || input.judgeId === suit.defendantId)
    return refuse('patent:judge-is-a-party');
  if (!isAmount(input.award)) return refuse('patent:award');
  if (input.award > patentAwardCeiling(suit) + 1e-9) return refuse('patent:award-above-sales');
  return accept({
    ...suit,
    status: 'ruled',
    judgeId: input.judgeId,
    award: round2(input.award),
    ruledAt: input.at,
  });
}

// --- appliers over committed facts -----------------------------------------------------------

export function withPatentGrant(state: PatentLedgerState, grant: PatentGrant): PatentLedgerState {
  assertPatentGrant(grant);
  if (state.patents[grant.patentId] !== undefined)
    throw new Error(`patent-duplicate:${grant.patentId}`);
  return {
    ...state,
    patents: { ...state.patents, [grant.patentId]: { grant, status: 'granted' } },
    byArtifact: { ...state.byArtifact, [grant.artifactId]: grant.patentId },
  };
}

export function withPatentExpired(
  state: PatentLedgerState,
  patentId: string,
  at: number,
): PatentLedgerState {
  const record = state.patents[patentId];
  if (record === undefined) throw new Error(`patent-unknown:${patentId}`);
  if (record.status !== 'granted') throw new Error(`patent-not-granted:${patentId}`);
  if (at < record.grant.expiresAt) throw new Error(`patent-expired-early:${patentId}`);
  return {
    ...state,
    patents: {
      ...state.patents,
      [patentId]: { ...record, status: 'public-domain', expiredAt: at },
    },
  };
}

export function withPatentLicense(
  state: PatentLedgerState,
  license: PatentLicense,
): PatentLedgerState {
  const record = state.patents[license.patentId];
  assertPatentLicense(license, record?.grant);
  return {
    ...state,
    licenses: {
      ...state.licenses,
      [license.licenseId]: { ...license, unitsPaid: 0, royaltiesPaid: 0 },
    },
  };
}

export function withPatentRoyalty(
  state: PatentLedgerState,
  licenseId: string,
  units: number,
  amount: number,
): PatentLedgerState {
  const license = state.licenses[licenseId];
  if (license === undefined) throw new Error(`patent-license-unknown:${licenseId}`);
  return {
    ...state,
    licenses: {
      ...state.licenses,
      [licenseId]: {
        ...license,
        unitsPaid: license.unitsPaid + units,
        royaltiesPaid: round2(license.royaltiesPaid + amount),
      },
    },
  };
}

export function withPatentSuit(state: PatentLedgerState, suit: PatentSuit): PatentLedgerState {
  return { ...state, suits: { ...state.suits, [suit.suitId]: suit } };
}
