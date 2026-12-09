/**
 * The `secured-credit-v1` pledge register (W1 Track C): a lien on one named asset, the release
 * fact, the default transfer and the real lien port the asset's owning context asks.
 *
 * The register owns the invariant "a thing is never pledged twice while a lien is active" and the
 * default clause "only the assets the contract names move, and nothing else". It never creates
 * money; a default transfers an asset fact, not a balance (AGENTS.md §5, RFC §4 D10).
 *
 * No I/O, no wall clock, no randomness.
 */
import {
  PLEDGEABLE_ASSET_KINDS,
  SECURED_CREDIT_VERSION,
  activePledgeFor,
  assertBilateralLoanContract,
  assertPledgeDefaultTransfer,
  assertPledgeRegistration,
  type BilateralLoanContract,
  type PledgeDefaultTransfer,
  type PledgeRegistration,
  type PledgeableAssetKind,
} from '../securedCredit';

/** Why a lien was released. A closed set: a new reason is a new contract version. */
export const PLEDGE_RELEASE_REASONS = ['repaid', 'manual', 'cancelled'] as const;
export type PledgeReleaseReason = (typeof PLEDGE_RELEASE_REASONS)[number];

/** One release fact, kept so the lien's end is as auditable as its start. */
export type PledgeReleaseFact = {
  readonly pledgeId: string;
  readonly assetId: string;
  readonly releasedAt: number;
  readonly reason: PledgeReleaseReason;
  /** The contract that released its own lien, when one was bound. */
  readonly contractId?: string;
};

/** A default transfer with the asset kind the contract named, for the owning context. */
export type PledgeDefaultTransferRecord = PledgeDefaultTransfer & {
  readonly assetKind: PledgeableAssetKind;
};

/** The valuation bounds an asset-backed loan is checked against. */
export type PledgeSecurityPolicy = {
  readonly maxLtvBps: number;
  readonly minPledgeValue: number;
};

/** The pledge state a commit applies to. */
export type PledgeLedger = {
  readonly pledges: Readonly<Record<string, PledgeRegistration>>;
  readonly releases: readonly PledgeReleaseFact[];
  readonly defaultTransfers: readonly PledgeDefaultTransferRecord[];
  /**
   * The one active loan contract each active lien secures, by pledge id. A pledge may be bound to
   * at most one contract at a time; a release or default by any other contract is refused. Absent
   * on a ledger written before bindings existed, and normalized to `{}`.
   */
  readonly bindings: Readonly<Record<string, string>>;
};

/** A pledge fact a handler can commit without re-deciding anything. */
export type PledgeEvent =
  | { readonly type: 'PledgeRegistered'; readonly pledge: PledgeRegistration }
  | {
      readonly type: 'PledgeReleased';
      readonly pledge: PledgeRegistration;
      readonly at: number;
      readonly reason: PledgeReleaseReason;
      readonly contractId?: string;
    }
  | {
      readonly type: 'PledgeDefaultTransferred';
      readonly transfer: PledgeDefaultTransfer;
      readonly assetKind: PledgeableAssetKind;
    }
  | {
      /**
       * A loan contract took exactly these pledges as its security. A loan whose own issuance fact
       * does not name its pledges (a bank `LoanIssued`) commits this fact in the same batch, so a
       * replay rebuilds the binding instead of only the decision's return value holding it.
       */
      readonly type: 'PledgeContractBound';
      readonly contractId: string;
      readonly pledgeIds: readonly string[];
      readonly at: number;
    };

export type PledgeAcceptance = {
  readonly accepted: true;
  readonly events: readonly PledgeEvent[];
  readonly next: PledgeLedger;
};

export type PledgeRefusal = { readonly accepted: false; readonly reason: string };

export type PledgeDecision = PledgeAcceptance | PledgeRefusal;

const refuse = (reason: string): PledgeRefusal => ({ accepted: false, reason });

const invalid = (error: unknown): PledgeRefusal =>
  refuse(`invalid:${error instanceof Error ? error.message : String(error)}`);

/** The empty register. */
export function createPledgeLedger(): PledgeLedger {
  return { pledges: {}, releases: [], defaultTransfers: [], bindings: {} };
}

/**
 * Bind every pledge a loan contract names to that contract, atomically. A pledge already bound to
 * another contract is refused; re-binding to the same contract is idempotent.
 */
export function bindContractPledges(input: {
  readonly ledger: PledgeLedger;
  readonly contractId: string;
  readonly pledgeIds: readonly string[];
}):
  | { readonly ok: true; readonly next: PledgeLedger }
  | { readonly ok: false; readonly reason: string } {
  const bindings: Record<string, string> = { ...input.ledger.bindings };
  for (const pledgeId of input.pledgeIds) {
    const pledge = input.ledger.pledges[pledgeId];
    if (pledge === undefined) return { ok: false, reason: `pledge:unknown:${pledgeId}` };
    if (pledge.status !== 'active') return { ok: false, reason: `pledge:not-active:${pledgeId}` };
    const bound = bindings[pledgeId];
    if (bound !== undefined && bound !== input.contractId)
      return { ok: false, reason: `pledge:already-bound:${pledgeId}:${bound}` };
    bindings[pledgeId] = input.contractId;
  }
  return { ok: true, next: { ...input.ledger, bindings } };
}

/** Remove every binding a contract held, after its repayment or default was committed. */
export function releaseContractBindings(ledger: PledgeLedger, contractId: string): PledgeLedger {
  const bindings = Object.fromEntries(
    Object.entries(ledger.bindings ?? {}).filter(([, bound]) => bound !== contractId),
  );
  return { ...ledger, bindings };
}

/** The active contract a pledge secures, if one is bound. */
export function contractOfPledge(ledger: PledgeLedger, pledgeId: string): string | undefined {
  return ledger.bindings[pledgeId];
}

/** The active lien on one asset, if any. */
export function activePledgeOf(
  ledger: PledgeLedger,
  assetId: string,
): PledgeRegistration | undefined {
  return activePledgeFor(Object.values(ledger.pledges), assetId);
}

/**
 * Register one lien. A second active lien on the same asset is refused, a debtor cannot pledge to
 * itself, and when the caller knows the asset's owner the debtor must be that owner.
 */
export function decideRegisterPledge(input: {
  readonly ledger: PledgeLedger;
  readonly pledge: PledgeRegistration;
  /** The owning context's answer to "who holds this asset now"; absent means no ownership check. */
  readonly assetOwnerId?: string;
  /** The town's floor from `SecuredCreditCalibration`; absent means no floor. */
  readonly minPledgeValue?: number;
}): PledgeDecision {
  try {
    assertPledgeRegistration(input.pledge);
  } catch (error) {
    return invalid(error);
  }
  const pledge = input.pledge;
  if (pledge.status !== 'active') return refuse('pledge:registration-must-be-active');
  if (input.ledger.pledges[pledge.pledgeId] !== undefined)
    return refuse(`pledge:duplicate-id:${pledge.pledgeId}`);
  if (
    input.assetOwnerId !== undefined &&
    input.assetOwnerId.trim().length > 0 &&
    input.assetOwnerId !== pledge.debtorId
  )
    return refuse(`pledge:not-owner:${pledge.assetId}`);
  if (input.minPledgeValue !== undefined && pledge.value < input.minPledgeValue)
    return refuse(`pledge:value-below-minimum:${pledge.assetId}`);
  if (activePledgeOf(input.ledger, pledge.assetId) !== undefined)
    return refuse(`invalid-pledge-double-pledge:${pledge.assetId}`);
  const event: PledgeEvent = { type: 'PledgeRegistered', pledge };
  return { accepted: true, events: [event], next: applyPledgeEvent(input.ledger, event) };
}

/** Release one active lien. Releasing an already released or defaulted lien is refused. */
export function decideReleasePledge(input: {
  readonly ledger: PledgeLedger;
  readonly pledgeId: string;
  readonly at: number;
  readonly reason: PledgeReleaseReason;
  /** The contract that claims the release; a bound pledge may only be released by it. */
  readonly contractId?: string;
}): PledgeDecision {
  const pledge = input.ledger.pledges[input.pledgeId];
  if (pledge === undefined) return refuse(`pledge:unknown:${input.pledgeId}`);
  if (pledge.status !== 'active') return refuse(`pledge:not-active:${input.pledgeId}`);
  if (!Number.isSafeInteger(input.at) || input.at < pledge.registeredAt)
    return refuse('pledge:invalid-release-time');
  if (!(PLEDGE_RELEASE_REASONS as readonly unknown[]).includes(input.reason))
    return refuse(`pledge:invalid-release-reason:${String(input.reason)}`);
  const bound = (input.ledger.bindings ?? {})[input.pledgeId];
  if (bound !== undefined && input.contractId !== bound)
    return refuse(`pledge:bound-to-other-contract:${input.pledgeId}:${bound}`);
  const event: PledgeEvent = {
    type: 'PledgeReleased',
    pledge: { ...pledge, status: 'released' },
    at: input.at,
    reason: input.reason,
    ...(input.contractId === undefined ? {} : { contractId: input.contractId }),
  };
  return { accepted: true, events: [event], next: applyPledgeEvent(input.ledger, event) };
}

/**
 * Run a contract's default clause: exactly the pledges the contract names move from the borrower to
 * the lender. A missing, inactive or mismatched pledge is a refusal, never a partial transfer.
 */
export function decidePledgeDefault(input: {
  readonly ledger: PledgeLedger;
  readonly contract: BilateralLoanContract;
  readonly at: number;
  readonly assetKindOf?: (assetId: string) => PledgeableAssetKind | undefined;
}): PledgeDecision {
  try {
    assertBilateralLoanContract(input.contract);
  } catch (error) {
    return invalid(error);
  }
  if (!Number.isSafeInteger(input.at) || input.at < 0) return refuse('pledge:invalid-default-time');
  const events: PledgeEvent[] = [];
  let next = input.ledger;
  for (const pledgeId of input.contract.pledgeIds) {
    const pledge = next.pledges[pledgeId];
    if (pledge === undefined) return refuse(`pledge:unknown:${pledgeId}`);
    if (pledge.status !== 'active') return refuse(`pledge:not-active:${pledgeId}`);
    if (pledge.debtorId !== input.contract.borrowerId)
      return refuse(`pledge:debtor-mismatch:${pledgeId}`);
    if (pledge.lenderId !== input.contract.lenderId)
      return refuse(`pledge:lender-mismatch:${pledgeId}`);
    const bound = (next.bindings ?? {})[pledgeId];
    if (bound !== undefined && bound !== input.contract.contractId)
      return refuse(`pledge:bound-to-other-contract:${pledgeId}:${bound}`);
    const assetKind = input.assetKindOf?.(pledge.assetId) ?? pledge.assetKind;
    const transfer: PledgeDefaultTransfer = {
      version: SECURED_CREDIT_VERSION,
      contractId: input.contract.contractId,
      pledgeId,
      assetId: pledge.assetId,
      fromId: pledge.debtorId,
      toId: pledge.lenderId,
      at: input.at,
    };
    try {
      assertPledgeDefaultTransfer(transfer);
    } catch (error) {
      return invalid(error);
    }
    const event: PledgeEvent = { type: 'PledgeDefaultTransferred', transfer, assetKind };
    events.push(event);
    next = applyPledgeEvent(next, event);
  }
  return { accepted: true, events, next };
}

/**
 * Check the security behind a loan that names pledges: every named lien is active and belongs to
 * exactly this borrower and lender, each clears the value floor and the total covers the LTV cap.
 * A bank loan and a bilateral loan run the same check.
 */
export function decidePledgeSecurity(input: {
  readonly pledges: PledgeLedger;
  readonly contract: BilateralLoanContract;
  readonly policy: PledgeSecurityPolicy;
}): { readonly accepted: true; readonly totalValue: number } | PledgeRefusal {
  try {
    assertBilateralLoanContract(input.contract);
  } catch (error) {
    return invalid(error);
  }
  if (
    !Number.isSafeInteger(input.policy.maxLtvBps) ||
    input.policy.maxLtvBps < 0 ||
    input.policy.maxLtvBps > 10_000
  )
    return refuse('pledge:invalid-ltv');
  if (!Number.isFinite(input.policy.minPledgeValue) || input.policy.minPledgeValue < 0)
    return refuse('pledge:invalid-minimum');
  let totalValue = 0;
  for (const pledgeId of input.contract.pledgeIds) {
    const pledge = input.pledges.pledges[pledgeId];
    if (pledge === undefined) return refuse(`pledge:unknown:${pledgeId}`);
    if (pledge.status !== 'active') return refuse(`pledge:not-active:${pledgeId}`);
    if (pledge.debtorId !== input.contract.borrowerId)
      return refuse(`pledge:debtor-mismatch:${pledgeId}`);
    if (pledge.lenderId !== input.contract.lenderId)
      return refuse(`pledge:lender-mismatch:${pledgeId}`);
    const bound = (input.pledges.bindings ?? {})[pledgeId];
    if (bound !== undefined && bound !== input.contract.contractId)
      return refuse(`pledge:already-bound:${pledgeId}:${bound}`);
    if (pledge.value < input.policy.minPledgeValue)
      return refuse(`pledge:value-below-minimum:${pledgeId}`);
    totalValue += pledge.value;
  }
  if (
    input.contract.pledgeIds.length > 0 &&
    input.contract.principal * 10_000 > totalValue * input.policy.maxLtvBps
  )
    return refuse('pledge:ltv-exceeded');
  return { accepted: true, totalValue };
}

/** Apply one pledge fact. The applier folds recorded facts and validates them; it never decides. */
export function applyPledgeEvent(ledger: PledgeLedger, event: PledgeEvent): PledgeLedger {
  if (event.type === 'PledgeContractBound') {
    if (typeof event.contractId !== 'string' || event.contractId.length === 0)
      throw new Error('invalid-pledge-event:binding-contract');
    if (!Number.isSafeInteger(event.at) || event.at < 0)
      throw new Error('invalid-pledge-event:binding-time');
    const bound = bindContractPledges({
      ledger: { ...ledger, bindings: { ...(ledger.bindings ?? {}) } },
      contractId: event.contractId,
      pledgeIds: event.pledgeIds,
    });
    if (!bound.ok) throw new Error(`invalid-pledge-event:${bound.reason}`);
    return bound.next;
  }
  if (event.type === 'PledgeRegistered') {
    try {
      assertPledgeRegistration(event.pledge);
    } catch (error) {
      throw new Error(
        `invalid-pledge-event:${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (ledger.pledges[event.pledge.pledgeId] !== undefined)
      throw new Error(`invalid-pledge-event:duplicate:${event.pledge.pledgeId}`);
    if (event.pledge.status !== 'active') throw new Error('invalid-pledge-event:register-status');
    if (activePledgeOf(ledger, event.pledge.assetId) !== undefined)
      throw new Error(`invalid-pledge-event:double-pledge:${event.pledge.assetId}`);
    return {
      ...ledger,
      pledges: { ...ledger.pledges, [event.pledge.pledgeId]: structuredClone(event.pledge) },
      bindings: { ...(ledger.bindings ?? {}) },
    };
  }
  if (event.type === 'PledgeReleased') {
    try {
      assertPledgeRegistration(event.pledge);
    } catch (error) {
      throw new Error(
        `invalid-pledge-event:${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const current = ledger.pledges[event.pledge.pledgeId];
    if (current === undefined)
      throw new Error(`invalid-pledge-event:unknown:${event.pledge.pledgeId}`);
    if (current.status !== 'active')
      throw new Error(`invalid-pledge-event:not-active:${event.pledge.pledgeId}`);
    if (event.pledge.status !== 'released') throw new Error('invalid-pledge-event:release-status');
    const bindings = { ...(ledger.bindings ?? {}) };
    const bound = bindings[event.pledge.pledgeId];
    if (bound !== undefined && event.contractId !== bound)
      throw new Error(
        `invalid-pledge-event:bound-to-other-contract:${event.pledge.pledgeId}:${bound}`,
      );
    delete bindings[event.pledge.pledgeId];
    return {
      ...ledger,
      pledges: {
        ...ledger.pledges,
        [event.pledge.pledgeId]: structuredClone(event.pledge),
      },
      bindings,
      releases: [
        ...ledger.releases,
        {
          pledgeId: event.pledge.pledgeId,
          assetId: event.pledge.assetId,
          releasedAt: event.at,
          reason: event.reason,
          ...(event.contractId === undefined ? {} : { contractId: event.contractId }),
        },
      ],
    };
  }
  try {
    assertPledgeDefaultTransfer(event.transfer);
  } catch (error) {
    throw new Error(
      `invalid-pledge-event:${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!(PLEDGEABLE_ASSET_KINDS as readonly unknown[]).includes(event.assetKind))
    throw new Error(`invalid-pledge-event:asset-kind:${String(event.assetKind)}`);
  const current = ledger.pledges[event.transfer.pledgeId];
  if (current === undefined)
    throw new Error(`invalid-pledge-event:unknown:${event.transfer.pledgeId}`);
  if (current.status !== 'active')
    throw new Error(`invalid-pledge-event:not-active:${event.transfer.pledgeId}`);
  if (current.assetId !== event.transfer.assetId)
    throw new Error('invalid-pledge-event:asset-mismatch');
  if (current.debtorId !== event.transfer.fromId || current.lenderId !== event.transfer.toId)
    throw new Error('invalid-pledge-event:party-mismatch');
  const bindings = { ...(ledger.bindings ?? {}) };
  const bound = bindings[event.transfer.pledgeId];
  if (bound !== undefined && bound !== event.transfer.contractId)
    throw new Error(
      `invalid-pledge-event:bound-to-other-contract:${event.transfer.pledgeId}:${bound}`,
    );
  delete bindings[event.transfer.pledgeId];
  return {
    ...ledger,
    pledges: {
      ...ledger.pledges,
      [event.transfer.pledgeId]: { ...current, status: 'defaulted' },
    },
    bindings,
    defaultTransfers: [
      ...ledger.defaultTransfers,
      { ...structuredClone(event.transfer), assetKind: event.assetKind },
    ],
  };
}

/** What the asset's owning context sees of one active lien. */
export type ActiveLienView = {
  readonly pledgeId: string;
  readonly assetId: string;
  readonly debtorId: string;
  readonly lenderId: string;
  readonly value: number;
};

/** The lien verdict the owning context acts on. */
export type PledgeLienDecision =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly reason: 'pledged' | 'below-pledge-value';
      readonly pledgeId: string;
    };

/**
 * The real lien port: derived from committed pledge facts. Structurally it is the W1.2 `LienPort`
 * (`activeLien`, `mayMove`), so an owning context (process sessions, land tenure) can take it
 * without importing this package.
 */
export interface PledgeLienPort {
  activeLien(assetId: string): ActiveLienView | undefined;
  mayMove(assetId: string, remainingValue?: number): PledgeLienDecision;
}

/**
 * Ask the register before a transfer or a consumption. A full move is always refused while a lien
 * is active; a partial move is refused when the asset would keep less than the pledged value.
 */
export function createPledgeLienPort(ledger: PledgeLedger): PledgeLienPort {
  return {
    activeLien: (assetId) => {
      const pledge = activePledgeOf(ledger, assetId);
      if (pledge === undefined) return undefined;
      return {
        pledgeId: pledge.pledgeId,
        assetId: pledge.assetId,
        debtorId: pledge.debtorId,
        lenderId: pledge.lenderId,
        value: pledge.value,
      };
    },
    mayMove: (assetId, remainingValue) => {
      const pledge = activePledgeOf(ledger, assetId);
      if (pledge === undefined) return { allowed: true };
      if (remainingValue === undefined)
        return { allowed: false, reason: 'pledged', pledgeId: pledge.pledgeId };
      return remainingValue < pledge.value
        ? { allowed: false, reason: 'below-pledge-value', pledgeId: pledge.pledgeId }
        : { allowed: true };
    },
  };
}
