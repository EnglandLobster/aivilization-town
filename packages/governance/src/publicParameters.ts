/**
 * The public-parameter entries W1 adds to the public procedure (RFC §4 D9, D13).
 *
 * A sector-tax schedule and a land-grant policy are settings, not one-off payments: a resident
 * proposes the exact terms, the procedure votes, and the executed decision is the fact later
 * decisions read. The two entries reuse the existing grant check, voting window, execution
 * window, invalidation and anti-self-dealing path; this file owns only their shape and the code
 * bounds a term must stay inside. W1 refuses a negative tax rate outright; a subsidy is W2.
 *
 * Nothing here reads a clock, a file or the environment: time and the proposal list are arguments.
 */
import type { PublicAction, PublicProposal } from './model';

export const PUBLIC_SECTOR_TAX_PARAMETER_VERSION = 'public-sector-tax-v1' as const;
export const PUBLIC_LAND_TENURE_PARAMETER_VERSION = 'public-land-tenure-v1' as const;
export const PUBLIC_COMMONS_RULE_PARAMETER_VERSION = 'public-commons-rule-v1' as const;
export const PUBLIC_STATE_OWNED_PARAMETER_VERSION = 'public-state-owned-v1' as const;
export const PUBLIC_TOWN_RULE_PARAMETER_VERSION = 'public-town-rule-v1' as const;

/** The code bounds every sector-tax term is checked against. */
export const PUBLIC_SECTOR_TAX_BOUNDS = {
  version: 'public-sector-tax-bounds-v1',
  /** W1 collects only: a negative rate is a subsidy and belongs to W2. */
  minimumRateBps: 0,
  maximumRateBps: 10_000,
  maximumThreshold: 1_000_000_000,
  maximumItems: 128,
} as const;

/** The code bounds every land-grant term is checked against. */
export const PUBLIC_LAND_TENURE_BOUNDS = {
  version: 'public-land-tenure-bounds-v1',
  minimumTermMs: 60_000,
  maximumTermMs: 100 * 365 * 86_400_000,
  maximumBasePremium: 1_000_000_000,
} as const;

/** One sector-tax line, as a public setting: an industry tag, a basis-point rate and a threshold. */
export type PublicSectorTaxItem = {
  readonly industryTag: string;
  /** Basis points: 100 = 1%. W1 refuses a negative value. */
  readonly rateBps: number;
  readonly threshold: number;
};

/** The whole sector-tax schedule a public decision sets. */
export type PublicSectorTaxTerms = {
  readonly version: typeof PUBLIC_SECTOR_TAX_PARAMETER_VERSION;
  readonly currency: string;
  readonly items: readonly PublicSectorTaxItem[];
};

/**
 * The public land-grant policy: the term a grant may run, the least premium the public body may
 * accept, and the use the granted parcel must carry. The parcel itself is named by the grant, not
 * this setting, so a proposal can never name a beneficiary or a particular piece of land.
 */
export type PublicLandTenureTerms = {
  readonly version: typeof PUBLIC_LAND_TENURE_PARAMETER_VERSION;
  readonly termMs: number;
  readonly basePremium: number;
  readonly use: string;
  /** Reserved for the multi-zone wave; absent means the town's single zone. */
  readonly zoneId?: string;
};

/**
 * The public commons access rule for one natural-resource parcel: open access or metered access
 * with a quota, licence fee (in cents, into the treasury), deposit (in cents, in custody) and
 * validity period in days.
 */
export type PublicCommonsRuleTerms = {
  readonly version: typeof PUBLIC_COMMONS_RULE_PARAMETER_VERSION;
  readonly parcelId: string;
  readonly mode: 'open' | 'metered';
  readonly quota: number;
  readonly fee: number;
  readonly deposit: number;
  readonly periodDays: number;
};

/** The code bounds every state-owned enterprise governance term is checked against. */
export const PUBLIC_STATE_OWNED_BOUNDS = {
  version: 'public-state-owned-bounds-v1',
  maximumDailySubsidyCap: 1_000_000_000,
  maximumCashFloor: 1_000_000_000,
  maximumPrice: 1_000_000,
} as const;

/**
 * Town governance terms for one state-owned enterprise: who manages it, its daily fiscal loss
 * backstop ceiling and cash floor (in cents), and the regulated retail price band (in cents) for
 * its public-utility commodity.
 */
export type PublicStateOwnedTerms = {
  readonly version: typeof PUBLIC_STATE_OWNED_PARAMETER_VERSION;
  readonly enterpriseId: string;
  readonly managerAgentId: string;
  readonly dailySubsidyCap: number;
  readonly cashFloor: number;
  readonly commodity: string;
  readonly minPrice: number;
  readonly maxPrice: number;
};

/**
 * One generic town-rule entry: a named rule with a structured value set through the ordinary
 * proposal / office-act procedure. This is the minimal shared shape used until the dedicated
 * town-rule registry lands; consumers read the current value by rule id.
 */
export type PublicTownRuleValue =
  | string
  | number
  | boolean
  | Readonly<Record<string, string | number | boolean>>;

export type PublicTownRuleTerms = {
  readonly version: typeof PUBLIC_TOWN_RULE_PARAMETER_VERSION;
  readonly ruleId: string;
  readonly value: PublicTownRuleValue;
};

export const PUBLIC_TOWN_RULE_BOUNDS = {
  version: 'public-town-rule-bounds-v1',
  maxRuleIdLength: 96,
  maxTextLength: 240,
  maxRecordKeys: 12,
} as const;

function townRuleValueValid(value: unknown, depth = 0): boolean {
  if (typeof value === 'string') return value.length <= PUBLIC_TOWN_RULE_BOUNDS.maxTextLength;
  if (typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value) && Math.abs(value) <= 1e12;
  if (!isRecord(value) || depth > 1) return false;
  const entries = Object.entries(value);
  return (
    entries.length <= PUBLIC_TOWN_RULE_BOUNDS.maxRecordKeys &&
    entries.every(
      ([key, entry]) =>
        isName(key) &&
        key.length <= 64 &&
        (typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean') &&
        townRuleValueValid(entry, depth + 1),
    )
  );
}

/** Throws `invalid-public-town-rule:<detail>`. */
export function assertPublicTownRuleTerms(terms: PublicTownRuleTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-public-town-rule:shape');
  if (terms.version !== PUBLIC_TOWN_RULE_PARAMETER_VERSION)
    throw new Error(`invalid-public-town-rule:version:${String(terms.version)}`);
  if (
    !isName(terms.ruleId) ||
    terms.ruleId.length > PUBLIC_TOWN_RULE_BOUNDS.maxRuleIdLength ||
    !TOWN_RULE_ID_PATTERN.test(terms.ruleId)
  )
    throw new Error('invalid-public-town-rule:id');
  if (!townRuleValueValid(terms.value)) throw new Error('invalid-public-town-rule:value');
}

export type PublicParameterKind =
  | 'set-sector-tax'
  | 'set-land-tenure'
  | 'set-commons-rules'
  | 'set-town-rule'
  | 'set-state-owned';

/** The narrow world facts the public-parameter deciders read: committed proposals and office acts. */
export type PublicParameterWorld = {
  readonly publicGovernance?: {
    readonly authority: {
      readonly proposals: Readonly<Record<string, PublicProposal>>;
      readonly offices?: {
        readonly acts: Readonly<
          Record<
            string,
            {
              readonly id: string;
              readonly at: number;
              readonly tookEffectAt?: number;
              readonly status: string;
              readonly action: PublicAction;
            }
          >
        >;
      };
    };
  };
};

export type PublicParameterDecision<TAction> =
  | { readonly accepted: true; readonly action: TAction }
  | { readonly accepted: false; readonly reason: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const TOWN_RULE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u;

const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value);

/** Throws `invalid-public-sector-tax:<detail>`; a negative rate is refused explicitly. */
export function assertPublicSectorTaxTerms(terms: PublicSectorTaxTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-public-sector-tax:shape');
  if (terms.version !== PUBLIC_SECTOR_TAX_PARAMETER_VERSION)
    throw new Error(`invalid-public-sector-tax:version:${String(terms.version)}`);
  if (!isName(terms.currency)) throw new Error('invalid-public-sector-tax:currency');
  if (!Array.isArray(terms.items) || terms.items.length === 0)
    throw new Error('invalid-public-sector-tax:items');
  if (terms.items.length > PUBLIC_SECTOR_TAX_BOUNDS.maximumItems)
    throw new Error('invalid-public-sector-tax:too-many-items');
  const tags = new Set<string>();
  for (const item of terms.items) {
    if (!isRecord(item)) throw new Error('invalid-public-sector-tax:item');
    if (!isName(item.industryTag)) throw new Error('invalid-public-sector-tax:tag');
    if (!isWhole(item.rateBps) || item.rateBps < PUBLIC_SECTOR_TAX_BOUNDS.minimumRateBps)
      throw new Error('invalid-public-sector-tax:negative-rate');
    if (item.rateBps > PUBLIC_SECTOR_TAX_BOUNDS.maximumRateBps)
      throw new Error('invalid-public-sector-tax:rate-range');
    if (
      !isWhole(item.threshold) ||
      item.threshold < 0 ||
      item.threshold > PUBLIC_SECTOR_TAX_BOUNDS.maximumThreshold
    )
      throw new Error('invalid-public-sector-tax:threshold');
    if (tags.has(item.industryTag))
      throw new Error(`invalid-public-sector-tax:duplicate-tag:${item.industryTag}`);
    tags.add(item.industryTag);
  }
}

/** Throws `invalid-public-land-tenure:<detail>`. */
export function assertPublicLandTenureTerms(terms: PublicLandTenureTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-public-land-tenure:shape');
  if (terms.version !== PUBLIC_LAND_TENURE_PARAMETER_VERSION)
    throw new Error(`invalid-public-land-tenure:version:${String(terms.version)}`);
  if (
    !isWhole(terms.termMs) ||
    terms.termMs < PUBLIC_LAND_TENURE_BOUNDS.minimumTermMs ||
    terms.termMs > PUBLIC_LAND_TENURE_BOUNDS.maximumTermMs
  )
    throw new Error('invalid-public-land-tenure:term');
  if (
    !isWhole(terms.basePremium) ||
    terms.basePremium < 0 ||
    terms.basePremium > PUBLIC_LAND_TENURE_BOUNDS.maximumBasePremium
  )
    throw new Error('invalid-public-land-tenure:premium');
  if (!isName(terms.use)) throw new Error('invalid-public-land-tenure:use');
  if (terms.zoneId !== undefined && !isName(terms.zoneId))
    throw new Error('invalid-public-land-tenure:zone');
}

/** Throws `invalid-public-commons-rule:<detail>`. */
export function assertPublicCommonsRuleTerms(terms: PublicCommonsRuleTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-public-commons-rule:shape');
  if (terms.version !== PUBLIC_COMMONS_RULE_PARAMETER_VERSION)
    throw new Error(`invalid-public-commons-rule:version:${String(terms.version)}`);
  if (!isName(terms.parcelId)) throw new Error('invalid-public-commons-rule:parcel');
  if (terms.mode !== 'open' && terms.mode !== 'metered')
    throw new Error('invalid-public-commons-rule:mode');
  if (typeof terms.quota !== 'number' || !Number.isFinite(terms.quota) || terms.quota <= 0)
    throw new Error('invalid-public-commons-rule:quota');
  if (!isWhole(terms.fee) || terms.fee < 0 || terms.fee > 1_000_000_000)
    throw new Error('invalid-public-commons-rule:fee');
  if (!isWhole(terms.deposit) || terms.deposit < 0 || terms.deposit > 1_000_000_000)
    throw new Error('invalid-public-commons-rule:deposit');
  if (!isWhole(terms.periodDays) || terms.periodDays <= 0 || terms.periodDays > 3650)
    throw new Error('invalid-public-commons-rule:period');
}

/** Throws `invalid-public-state-owned:<detail>`. */
export function assertPublicStateOwnedTerms(terms: PublicStateOwnedTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-public-state-owned:shape');
  if (terms.version !== PUBLIC_STATE_OWNED_PARAMETER_VERSION)
    throw new Error(`invalid-public-state-owned:version:${String(terms.version)}`);
  if (!isName(terms.enterpriseId)) throw new Error('invalid-public-state-owned:enterprise');
  if (!isName(terms.managerAgentId)) throw new Error('invalid-public-state-owned:manager');
  if (!isName(terms.commodity)) throw new Error('invalid-public-state-owned:commodity');
  if (
    !isWhole(terms.dailySubsidyCap) ||
    terms.dailySubsidyCap < 0 ||
    terms.dailySubsidyCap > PUBLIC_STATE_OWNED_BOUNDS.maximumDailySubsidyCap
  )
    throw new Error('invalid-public-state-owned:subsidy-cap');
  if (
    !isWhole(terms.cashFloor) ||
    terms.cashFloor < 0 ||
    terms.cashFloor > PUBLIC_STATE_OWNED_BOUNDS.maximumCashFloor
  )
    throw new Error('invalid-public-state-owned:cash-floor');
  if (
    !isWhole(terms.minPrice) ||
    terms.minPrice < 1 ||
    terms.minPrice > PUBLIC_STATE_OWNED_BOUNDS.maximumPrice
  )
    throw new Error('invalid-public-state-owned:min-price');
  if (
    !isWhole(terms.maxPrice) ||
    terms.maxPrice < terms.minPrice ||
    terms.maxPrice > PUBLIC_STATE_OWNED_BOUNDS.maximumPrice
  )
    throw new Error('invalid-public-state-owned:max-price');
}

export function isPublicParameterKind(value: unknown): value is PublicParameterKind {
  return (
    value === 'set-sector-tax' ||
    value === 'set-land-tenure' ||
    value === 'set-commons-rules' ||
    value === 'set-town-rule' ||
    value === 'set-state-owned'
  );
}

/**
 * The last executed decision of one parameter kind, in execution order. An invalidated decision is
 * no longer the setting: the one before it, or none, is what later decisions read.
 */
export function executedPublicParameterAction(
  proposals: Readonly<Record<string, PublicProposal>>,
  kind: PublicParameterKind,
): PublicProposal | undefined {
  let latest: PublicProposal | undefined;
  for (const proposal of Object.values(proposals)) {
    if (proposal.status !== 'executed' || proposal.action.kind !== kind) continue;
    if (
      latest === undefined ||
      (proposal.executedAt ?? 0) > (latest.executedAt ?? 0) ||
      ((proposal.executedAt ?? 0) === (latest.executedAt ?? 0) && proposal.id > latest.id)
    )
      latest = proposal;
  }
  return latest;
}

/**
 * The revision a new proposal of this kind must name. The first setting is revision 1, and each
 * executed decision advances it; the count is derived from the committed proposals, so replay and
 * a live decision agree without a second ledger.
 */
export function publicParameterRevision(
  proposals: Readonly<Record<string, PublicProposal>>,
  kind: PublicParameterKind,
  acts?: Readonly<Record<string, { readonly status: string; readonly action: PublicAction }>>,
): number {
  let executed = 0;
  for (const proposal of Object.values(proposals))
    if (proposal.status === 'executed' && proposal.action.kind === kind) executed += 1;
  for (const act of Object.values(acts ?? {}))
    if (act.status === 'in-force' && act.action.kind === kind) executed += 1;
  return executed + 1;
}

/** The action a new proposal of this kind would carry to keep the setting as it is. */
export function standingPublicParameterAction(
  proposals: Readonly<Record<string, PublicProposal>>,
  kind: PublicParameterKind,
  acts?: Readonly<
    Record<
      string,
      {
        readonly id: string;
        readonly at: number;
        readonly tookEffectAt?: number;
        readonly status: string;
        readonly action: PublicAction;
      }
    >
  >,
): PublicAction | undefined {
  let latestAction: PublicAction | undefined;
  let latestAt = -1;
  let latestId = '';
  const latest = executedPublicParameterAction(proposals, kind);
  if (latest !== undefined) {
    latestAction = latest.action;
    latestAt = latest.executedAt ?? 0;
    latestId = latest.id;
  }
  for (const act of Object.values(acts ?? {})) {
    if (act.status !== 'in-force' || act.action.kind !== kind) continue;
    const at = act.tookEffectAt ?? act.at;
    if (latestAction === undefined || at > latestAt || (at === latestAt && act.id > latestId)) {
      latestAction = act.action;
      latestAt = at;
      latestId = act.id;
    }
  }
  if (latestAction === undefined) return undefined;
  return {
    ...structuredClone(latestAction),
    expectedRevision: publicParameterRevision(proposals, kind, acts),
  } as PublicAction;
}
