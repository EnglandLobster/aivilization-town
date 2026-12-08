/**
 * `secured-credit-v1` contract (W1.1): a pledge registration and a bilateral loan. A pledge is a
 * lien on one named asset; the asset's own context refuses transfer or over-consumption while the
 * lien is active (through `LienPort`, W1.2). A default transfers only the pledged asset, exactly as
 * the contract names it. No money is created: both sides of a loan are transfers of existing
 * balances (AGENTS.md §5).
 *
 * Contract only: registration, release and default execution belong to later tracks.
 */

export const SECURED_CREDIT_VERSION = 'secured-credit-v1' as const;
export type SecuredCreditVersion = typeof SECURED_CREDIT_VERSION;

/** The asset kinds a pledge may name. A new kind is a new contract version. */
export const PLEDGEABLE_ASSET_KINDS = ['durable-batch', 'inventory-batch', 'lease'] as const;
export type PledgeableAssetKind = (typeof PLEDGEABLE_ASSET_KINDS)[number];

export const PLEDGE_STATUSES = ['active', 'released', 'defaulted'] as const;
export type PledgeStatus = (typeof PLEDGE_STATUSES)[number];

/** A lien on one named asset. */
export type PledgeRegistration = {
  readonly version: SecuredCreditVersion;
  readonly pledgeId: string;
  readonly assetId: string;
  readonly assetKind: PledgeableAssetKind;
  readonly debtorId: string;
  readonly lenderId: string;
  /** The value the parties recorded at registration; magnitudes only. */
  readonly value: number;
  readonly registeredAt: number;
  readonly status: PledgeStatus;
};

/** A loan between two named parties, optionally secured by pledges. */
export type BilateralLoanContract = {
  readonly version: SecuredCreditVersion;
  readonly contractId: string;
  readonly lenderId: string;
  readonly borrowerId: string;
  readonly principal: number;
  readonly currency: string;
  /** Annualised rate in basis points; non-negative in W1. */
  readonly interestRateBps: number;
  readonly dueAt: number;
  readonly pledgeIds: readonly string[];
  /** Consecutive missed movements after which the contract's default clause runs. */
  readonly defaultAfterMissed: number;
};

/** The effect a default clause names: transfer the pledged assets, nothing else. */
export type PledgeDefaultTransfer = {
  readonly version: SecuredCreditVersion;
  readonly contractId: string;
  readonly pledgeId: string;
  readonly assetId: string;
  readonly fromId: string;
  readonly toId: string;
  readonly at: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/** Throws `invalid-pledge:<detail>`. */
export function assertPledgeRegistration(pledge: PledgeRegistration): void {
  if (!isRecord(pledge)) throw new Error('invalid-pledge:shape');
  if (pledge.version !== SECURED_CREDIT_VERSION)
    throw new Error(`invalid-pledge:version:${String(pledge.version)}`);
  if (!isName(pledge.pledgeId)) throw new Error('invalid-pledge:id');
  if (!isName(pledge.assetId)) throw new Error('invalid-pledge:asset');
  if (!(PLEDGEABLE_ASSET_KINDS as readonly unknown[]).includes(pledge.assetKind))
    throw new Error(`invalid-pledge:asset-kind:${String(pledge.assetKind)}`);
  if (!isName(pledge.debtorId)) throw new Error('invalid-pledge:debtor');
  if (!isName(pledge.lenderId)) throw new Error('invalid-pledge:lender');
  if (pledge.debtorId === pledge.lenderId) throw new Error('invalid-pledge:self');
  if (!isPositive(pledge.value)) throw new Error('invalid-pledge:value');
  if (!isTime(pledge.registeredAt)) throw new Error('invalid-pledge:registered-at');
  if (!(PLEDGE_STATUSES as readonly unknown[]).includes(pledge.status))
    throw new Error(`invalid-pledge:status:${String(pledge.status)}`);
}

/** Throws `invalid-bilateral-loan:<detail>`. */
export function assertBilateralLoanContract(contract: BilateralLoanContract): void {
  if (!isRecord(contract)) throw new Error('invalid-bilateral-loan:shape');
  if (contract.version !== SECURED_CREDIT_VERSION)
    throw new Error(`invalid-bilateral-loan:version:${String(contract.version)}`);
  if (!isName(contract.contractId)) throw new Error('invalid-bilateral-loan:id');
  if (!isName(contract.lenderId)) throw new Error('invalid-bilateral-loan:lender');
  if (!isName(contract.borrowerId)) throw new Error('invalid-bilateral-loan:borrower');
  if (contract.lenderId === contract.borrowerId) throw new Error('invalid-bilateral-loan:self');
  if (!isPositive(contract.principal)) throw new Error('invalid-bilateral-loan:principal');
  if (!isName(contract.currency)) throw new Error('invalid-bilateral-loan:currency');
  if (
    !Number.isSafeInteger(contract.interestRateBps) ||
    contract.interestRateBps < 0 ||
    contract.interestRateBps > 100_000
  )
    throw new Error('invalid-bilateral-loan:rate');
  if (!isTime(contract.dueAt)) throw new Error('invalid-bilateral-loan:due');
  if (!Array.isArray(contract.pledgeIds) || !contract.pledgeIds.every(isName))
    throw new Error('invalid-bilateral-loan:pledges');
  if (new Set(contract.pledgeIds).size !== contract.pledgeIds.length)
    throw new Error('invalid-bilateral-loan:duplicate-pledge');
  if (!Number.isSafeInteger(contract.defaultAfterMissed) || contract.defaultAfterMissed < 1)
    throw new Error('invalid-bilateral-loan:default-after');
}

/**
 * Throws `invalid-pledge-double-pledge:<assetId>` when two active registrations name the same
 * asset. A released or defaulted registration frees the asset.
 */
export function assertNoDoublePledge(pledges: readonly PledgeRegistration[]): void {
  const active = new Set<string>();
  for (const pledge of pledges) {
    assertPledgeRegistration(pledge);
    if (pledge.status !== 'active') continue;
    if (active.has(pledge.assetId))
      throw new Error(`invalid-pledge-double-pledge:${pledge.assetId}`);
    active.add(pledge.assetId);
  }
}

/** Throws `invalid-pledge-default-transfer:<detail>`. */
export function assertPledgeDefaultTransfer(transfer: PledgeDefaultTransfer): void {
  if (!isRecord(transfer)) throw new Error('invalid-pledge-default-transfer:shape');
  if (transfer.version !== SECURED_CREDIT_VERSION)
    throw new Error(`invalid-pledge-default-transfer:version:${String(transfer.version)}`);
  if (!isName(transfer.contractId)) throw new Error('invalid-pledge-default-transfer:contract');
  if (!isName(transfer.pledgeId)) throw new Error('invalid-pledge-default-transfer:pledge');
  if (!isName(transfer.assetId)) throw new Error('invalid-pledge-default-transfer:asset');
  if (!isName(transfer.fromId)) throw new Error('invalid-pledge-default-transfer:from');
  if (!isName(transfer.toId)) throw new Error('invalid-pledge-default-transfer:to');
  if (transfer.fromId === transfer.toId) throw new Error('invalid-pledge-default-transfer:self');
  if (!isTime(transfer.at)) throw new Error('invalid-pledge-default-transfer:at');
}

/** The active lien on an asset, if any. */
export function activePledgeFor(
  pledges: readonly PledgeRegistration[],
  assetId: string,
): PledgeRegistration | undefined {
  return pledges.find((pledge) => pledge.assetId === assetId && pledge.status === 'active');
}
