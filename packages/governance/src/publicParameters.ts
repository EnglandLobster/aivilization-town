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

export const PUBLIC_SECTOR_TAX_PARAMETER_VERSION = 'public-sector-tax' as const;
export const PUBLIC_STATE_OWNED_PARAMETER_VERSION = 'public-state-owned-v2' as const;

/** The code bounds every sector-tax term is checked against. */
export const PUBLIC_SECTOR_TAX_BOUNDS = {
  version: 'public-sector-tax-bounds',
  /** Fraction of the tax base; negative is a bounded subsidy. */
  minimumRate: -1,
  maximumRate: 1,
  maximumThreshold: 1_000_000_000,
  maximumItems: 128,
} as const;

/** One sector-tax line, as a public setting: an industry tag, a fractional rate and a threshold. */
export type PublicSectorTaxItem = {
  readonly industryTag: string;
  /** Fraction of the tax base in `[-1, 1]`. Negative is a subsidy. */
  readonly rate: number;
  readonly threshold: number;
};

/** The whole sector-tax schedule a public decision sets. */
export type PublicSectorTaxTerms = {
  readonly version: typeof PUBLIC_SECTOR_TAX_PARAMETER_VERSION;
  readonly items: readonly PublicSectorTaxItem[];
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
export type PublicStateOwnedEnterpriseTerms = {
  readonly managerAgentId: string;
  readonly dailySubsidyCap: number;
  readonly cashFloor: number;
  readonly minPrice: number;
  readonly maxPrice: number;
};

/** The terms of every enterprise the town owns, by its ID. */
export type PublicStateOwnedTerms = {
  readonly version: typeof PUBLIC_STATE_OWNED_PARAMETER_VERSION;
  readonly enterprises: Readonly<Record<string, PublicStateOwnedEnterpriseTerms>>;
};

export type PublicParameterKind = 'set-sector-tax' | 'set-town-rule' | 'set-state-owned';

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

const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value);

/** Throws `invalid-public-sector-tax:<detail>`. */
export function assertPublicSectorTaxTerms(terms: PublicSectorTaxTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-public-sector-tax:shape');
  if (terms.version !== PUBLIC_SECTOR_TAX_PARAMETER_VERSION)
    throw new Error(`invalid-public-sector-tax:version:${String(terms.version)}`);
  if (!Array.isArray(terms.items) || terms.items.length === 0)
    throw new Error('invalid-public-sector-tax:items');
  if (terms.items.length > PUBLIC_SECTOR_TAX_BOUNDS.maximumItems)
    throw new Error('invalid-public-sector-tax:too-many-items');
  const tags = new Set<string>();
  for (const item of terms.items) {
    if (!isRecord(item)) throw new Error('invalid-public-sector-tax:item');
    if (!isName(item.industryTag)) throw new Error('invalid-public-sector-tax:tag');
    if (
      typeof item.rate !== 'number' ||
      !Number.isFinite(item.rate) ||
      item.rate < PUBLIC_SECTOR_TAX_BOUNDS.minimumRate ||
      item.rate > PUBLIC_SECTOR_TAX_BOUNDS.maximumRate
    )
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

/** Throws `invalid-public-state-owned:<detail>`. */
export function assertPublicStateOwnedTerms(terms: PublicStateOwnedTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-public-state-owned:shape');
  if (terms.version !== PUBLIC_STATE_OWNED_PARAMETER_VERSION)
    throw new Error(`invalid-public-state-owned:version:${String(terms.version)}`);
  if (!isRecord(terms.enterprises) || Object.keys(terms.enterprises).length === 0)
    throw new Error('invalid-public-state-owned:enterprises');
  for (const one of Object.values(terms.enterprises)) {
    if (!isRecord(one)) throw new Error('invalid-public-state-owned:enterprise');
    if (!isName(one.managerAgentId)) throw new Error('invalid-public-state-owned:manager');
    const within = (value: unknown, min: number, max: number): boolean =>
      isWhole(value) && value >= min && value <= max;
    if (!within(one.dailySubsidyCap, 0, PUBLIC_STATE_OWNED_BOUNDS.maximumDailySubsidyCap))
      throw new Error('invalid-public-state-owned:subsidy-cap');
    if (!within(one.cashFloor, 0, PUBLIC_STATE_OWNED_BOUNDS.maximumCashFloor))
      throw new Error('invalid-public-state-owned:cash-floor');
    if (!within(one.minPrice, 1, PUBLIC_STATE_OWNED_BOUNDS.maximumPrice))
      throw new Error('invalid-public-state-owned:min-price');
    if (!within(one.maxPrice, one.minPrice, PUBLIC_STATE_OWNED_BOUNDS.maximumPrice))
      throw new Error('invalid-public-state-owned:max-price');
  }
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
