/**
 * `insolvency-procedure-v1` world handlers: the cross-aggregate orchestration (RFC W3 §4 D5).
 *
 * Acceptance is one commit that succeeds or fails whole: the custody account opens and receives
 * the debtor's cash, every active charter grant of the debtor is suspended, the administrator's
 * `adjudicated` grant is issued and the claims window opens. Liquidation lists the debtor's goods
 * on the auction ladder; distribution pays the administrator's fee, the claims by the priority
 * waterfall (to each claim's registered holder) and the residual, all out of custody in one
 * balanced transaction, and closes the case in the same commit. A reorganization closes with the
 * plan fact that restores the suspended grants. `credit` decides every step; this edge composes.
 */
import {
  adjudicatedGrantUsable,
  issueAdjudicatedGrant,
  suspendGrantsForRuling,
  type CharterGrant,
} from '@aivilization/authority';
import {
  INSOLVENCY_PROCEDURE_VERSION,
  administratorFeeCap,
  admittedClaims,
  allocateInsolvencyEstate,
  decideClaimFiling,
  decideClaimReview,
  decideClaimRuling,
  decideInsolvencyAcceptance,
  decideInsolvencyDismissal,
  decideInsolvencyFiling,
  decideLiquidationStart,
  decidePlanBallot,
  decidePlanFiling,
  decidePlanTally,
  insolvencyCaseOpen,
  insolvencyStayActive,
  openCaseOfDebtor,
  proRataWholeUnits,
  registeredHolder,
  reorganizationCashClaims,
  type ClaimRegisterEntry,
  type InsolvencyCase,
  type InsolvencyPlan,
  type InsolvencyProcedureTerms,
  type WaterfallClaim,
} from '@aivilization/credit';
import { insolvencyInventoryFromLedger, type JournalEntry } from '@aivilization/enterprise';
import type { WorldProjection } from '../projection';
import { charterProjectionOf } from '../gApplier';
import {
  readW3InstitutionState,
  type AuctionLot,
  type InsolvencyAcceptedFact,
  type InsolvencyClaimFact,
  type InsolvencyClosedFact,
  type InsolvencyDistributionFact,
  type InsolvencyFiledFact,
  type InsolvencyPlanFact,
  type InsolvencyVotedFact,
} from '../w3InstitutionSidecar';
import type { CourtCustodyTerms } from '../w3Terms';
import { propertyRegistryOf } from './property';
import { mortgagesOf } from './mortgage';
import { insolvencyV2Active, readW4BankingState } from './banking';
import { createW4PortBindings } from '../w4PortBindings';
import {
  auctionListFact,
  custodyOpenFacts,
  eventBuilder,
  isSittingJudge,
  knownParty,
  partyBalance,
  rejected,
  transfer,
  type W3Command,
  type W3HandlerResult,
} from './custody';

const DAY_MS = 86_400_000;

function casesOf(projection: WorldProjection) {
  return readW3InstitutionState(projection)?.insolvency ?? {};
}

/** The debtor kind the procedure sees; natural persons and public bodies are not eligible. */
export function insolvencyDebtorKind(projection: WorldProjection, debtorId: string): string {
  if (projection.enterprises[debtorId] !== undefined) return 'enterprise';
  if (projection.commonAccounts?.accounts?.[debtorId] !== undefined) return 'common-account';
  if (projection.agents[debtorId] !== undefined) return 'natural-person';
  if (debtorId === 'treasury') return 'public-body';
  return 'unknown';
}

/** True while an accepted, unclosed case stays every individual recovery against the debtor. */
export function insolvencyStayActiveFor(projection: WorldProjection, debtorId: string): boolean {
  return insolvencyStayActive(openCaseOfDebtor(casesOf(projection), debtorId));
}

/** Owners and shareholders of the debtor are insiders: their claims are subordinated. */
export function insolvencyInsiders(
  projection: WorldProjection,
  debtorId: string,
): ReadonlySet<string> {
  const enterprise = projection.enterprises[debtorId];
  if (enterprise === undefined) return new Set();
  return new Set([enterprise.ownerAgentId, ...Object.keys(enterprise.ownershipShares ?? {})]);
}

/** Votes and payments follow a claim's registered holder after an assignment. */
function holderOfIn(projection: WorldProjection) {
  const register = readW3InstitutionState(projection)?.claims;
  return (claimId: string, creditorId: string) => registeredHolder(register, claimId, creditorId);
}

function administratorMay(entry: InsolvencyCase, actorId: string, scopeItem: string): boolean {
  return adjudicatedGrantUsable(entry.record.administratorGrant, {
    actorId,
    scopeItem,
    caseOpen: insolvencyCaseOpen(entry),
  });
}

/**
 * `bank-resolution-v1` (W4 block Ⅰ, D7): the W3 filing a resolution rests on, pushed into the
 * caller's builder so the resolution fact and the case open in one commit. The supervisor (an
 * outside party) is the applicant and the resolution itself is the procedural ground.
 */
export function insolvencyFilingFact(
  projection: WorldProjection,
  builder: ReturnType<typeof eventBuilder>,
  input: {
    readonly caseId: string;
    readonly debtorId: string;
    readonly applicantId: string;
    readonly factRefs: readonly string[];
    readonly at: number;
  },
): { readonly accepted: true } | { readonly accepted: false; readonly reason: string } {
  const decided = decideInsolvencyFiling(casesOf(projection), {
    caseId: input.caseId,
    debtorId: input.debtorId,
    debtorKind: insolvencyDebtorKind(projection, input.debtorId),
    applicantId: input.applicantId,
    applicantIsDebtor: false,
    verifiedDefaultFactRefs: input.factRefs,
    at: input.at,
  });
  if (!decided.accepted) return { accepted: false, reason: `insolvency:${decided.reason}` };
  const fact: InsolvencyFiledFact = {
    caseId: input.caseId,
    debtorId: input.debtorId,
    debtorKind: decided.value.record.debtorKind,
    applicantId: input.applicantId,
    factRefs: [...input.factRefs],
    at: input.at,
    caseState: decided.value,
  };
  builder.push('InsolvencyFiled', fact, input.at);
  return { accepted: true };
}

/**
 * True when the case rests on a committed bank resolution (the supervisor's objective trigger or
 * a defaulted window draw): that fact is the procedural ground a judge accepts on (D7).
 */
export function bankResolutionGround(projection: WorldProjection, caseId: string): boolean {
  const resolutions = readW4BankingState(projection)?.resolutions ?? {};
  return Object.values(resolutions).some(
    (entry) => entry.insolvencyCaseId === caseId && entry.status === 'filed',
  );
}

export function handleInsolvencyFileCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly caseId: string;
  readonly debtorId: string;
  readonly verifiedDefaultFactRefs: readonly string[];
  /**
   * W4.F (D7, creditor path): the town runs `bank-resolution-v1`, so a filing against a commercial
   * bank also opens its resolution (`filer: 'creditor'`, `creditor-default-fact`) on this case.
   */
  readonly bankResolution?: boolean;
}): W3HandlerResult {
  const enterprise = input.projection.enterprises[input.debtorId];
  const decided = decideInsolvencyFiling(casesOf(input.projection), {
    caseId: input.caseId,
    debtorId: input.debtorId,
    debtorKind: insolvencyDebtorKind(input.projection, input.debtorId),
    applicantId: input.command.actorId,
    applicantIsDebtor: enterprise?.ownerAgentId === input.command.actorId,
    verifiedDefaultFactRefs: input.verifiedDefaultFactRefs,
    at: input.command.issuedAt,
  });
  if (!decided.accepted) return rejected(`insolvency:${decided.reason}`);
  const builder = eventBuilder(input.command);
  const fact: InsolvencyFiledFact = {
    caseId: input.caseId,
    debtorId: input.debtorId,
    debtorKind: decided.value.record.debtorKind,
    applicantId: input.command.actorId,
    factRefs: [...input.verifiedDefaultFactRefs],
    at: input.command.issuedAt,
    caseState: decided.value,
  };
  const bankCase =
    input.bankResolution === true &&
    readW4BankingState(input.projection)?.banks[input.debtorId] !== undefined &&
    !Object.values(readW4BankingState(input.projection)?.resolutions ?? {}).some(
      (entry) => entry.bankId === input.debtorId && entry.status !== 'closed',
    );
  if (bankCase)
    builder.push('BankResolutionFiled', {
      resolution: {
        version: 'bank-resolution-v1',
        resolutionId: `resolution:${input.caseId}`,
        bankId: input.debtorId,
        insolvencyCaseId: input.caseId,
        filer: 'creditor',
        trigger: 'creditor-default-fact',
        factRefs: [...input.verifiedDefaultFactRefs],
        filedAt: input.command.issuedAt,
        status: 'filed',
      },
      at: input.command.issuedAt,
    });
  builder.push('InsolvencyFiled', fact);
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      caseId: input.caseId,
      ...(bankCase ? { resolutionId: `resolution:${input.caseId}` } : {}),
    },
  };
}

export function handleInsolvencyAcceptCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: InsolvencyProcedureTerms;
  readonly caseId: string;
  readonly administratorId: string;
  readonly overdueBeyondGrace: boolean;
  /** Every grant the debtor's charter has (definition grants with the committed slice folded). */
  readonly grants: readonly CharterGrant[];
}): W3HandlerResult {
  const entry = casesOf(input.projection)[input.caseId];
  if (entry === undefined) return rejected('insolvency:unknown-case');
  if (input.projection.agents[input.administratorId] === undefined)
    return rejected('insolvency:unknown-administrator');
  const at = input.command.issuedAt;
  const grant = issueAdjudicatedGrant({
    caseId: input.caseId,
    holderId: input.administratorId,
    at,
  });
  if (!grant.accepted) return rejected(`insolvency:${grant.reason}`);
  const suspensions = suspendGrantsForRuling(input.grants, {
    subjectId: entry.record.debtorId,
    reason: 'insolvency-accepted',
    causedBy: input.caseId,
    at,
  });
  const builder = eventBuilder(input.command);
  const cash = Math.max(0, partyBalance(input.projection, entry.record.debtorId));
  const opened = custodyOpenFacts(input.projection, builder, {
    command: input.command,
    subjectKind: 'procedure',
    subjectId: input.caseId,
    releaserIds: [input.administratorId],
    deposits: cash > 0 ? [{ payerId: entry.record.debtorId, amount: cash }] : [],
  });
  if (!opened.accepted) return rejected(`insolvency:${opened.reason}`);
  const decided = decideInsolvencyAcceptance(entry, {
    judgeId: input.command.actorId,
    isSittingJudge: isSittingJudge(input.projection, input.command.actorId, at),
    administratorId: input.administratorId,
    administratorGrant: grant.value,
    custodyId: opened.custodyId,
    suspendedGrantIds: suspensions.map((suspension) => suspension.grantId),
    overdueBeyondGrace:
      input.overdueBeyondGrace || bankResolutionGround(input.projection, input.caseId),
    at,
    terms: input.terms,
  });
  if (!decided.accepted) return rejected(`insolvency:${decided.reason}`);
  // The W2a kernel's own suspension fact for every committed grant, so every charter-gated act
  // refuses the original managers through the same kernel decision.
  const committed = charterProjectionOf(input.projection)?.grants ?? {};
  for (const suspension of suspensions) {
    const existing = committed[suspension.grantId];
    if (existing === undefined || existing.status !== 'active') continue;
    builder.push('CharterGrantSuspended', {
      grantId: suspension.grantId,
      revision: existing.revision,
      at,
      grant: { ...existing, status: 'suspended' },
      reason: `insolvency-accepted:${input.caseId}`,
    });
  }
  const fact: InsolvencyAcceptedFact = {
    record: decided.value.record,
    administratorId: input.administratorId,
    suspendedGrantIds: decided.value.suspendedGrantIds,
    at,
    caseState: decided.value,
    suspensions,
  };
  builder.push('InsolvencyAccepted', fact);
  // The debtor's books record the cash now held in custody (when it keeps a ledger).
  const ledger = readW3InstitutionState(input.projection)?.ledgers?.[entry.record.debtorId];
  if (ledger !== undefined && cash > 0) {
    const entryFact: JournalEntry = {
      version: 'enterprise-ledger-v1',
      entryId: `${input.caseId}:custody-transfer`,
      enterpriseId: entry.record.debtorId,
      at,
      lines: [
        { accountId: 'custody-held', side: 'debit', amount: cash },
        { accountId: 'cash', side: 'credit', amount: cash },
      ],
      factRefs: [`insolvency:${input.caseId}`, `custody:${opened.custodyId}`],
    };
    builder.push('LedgerEntryCommitted', { entry: entryFact });
  }
  const inventory = ledger === undefined ? undefined : insolvencyInventoryFromLedger(ledger, at);
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      caseId: input.caseId,
      custodyId: opened.custodyId,
      suspendedGrantIds: decided.value.suspendedGrantIds,
      claimsCloseAt: decided.value.claimsCloseAt,
      ...(inventory === undefined ? {} : { inventory }),
    },
  };
}

export function handleInsolvencyDismissCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: InsolvencyProcedureTerms;
  readonly caseId: string;
  readonly byJudge: boolean;
}): W3HandlerResult {
  const entry = casesOf(input.projection)[input.caseId];
  if (input.byJudge) {
    if (!isSittingJudge(input.projection, input.command.actorId, input.command.issuedAt))
      return rejected('insolvency:not-a-sitting-judge');
    if (
      entry !== undefined &&
      [entry.record.debtorId, entry.applicantId].includes(input.command.actorId)
    )
      return rejected('insolvency:judge-is-party');
  }
  const decided = decideInsolvencyDismissal(entry, {
    at: input.command.issuedAt,
    terms: input.terms,
    byJudge: input.byJudge,
  });
  if (!decided.accepted) return rejected(`insolvency:${decided.reason}`);
  const builder = eventBuilder(input.command);
  const fact: InsolvencyClosedFact = {
    caseId: input.caseId,
    outcome: 'dismissed',
    at: input.command.issuedAt,
    restoredGrantIds: [],
  };
  builder.push('InsolvencyClosed', fact);
  return {
    status: 'accepted',
    events: builder.events,
    data: { caseId: input.caseId, outcome: 'dismissed' },
  };
}

export function handleInsolvencyClaimCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: InsolvencyProcedureTerms;
  readonly caseId: string;
  readonly claimId: string;
  readonly tier: string;
  readonly amount: number;
  readonly factRefs: readonly string[];
  readonly collateralLotIds?: readonly string[];
}): W3HandlerResult {
  const entry = casesOf(input.projection)[input.caseId];
  const decided = decideClaimFiling(entry, {
    claimId: input.claimId,
    creditorId: input.command.actorId,
    tier: input.tier,
    amount: input.amount,
    factRefs: input.factRefs,
    ...(input.collateralLotIds === undefined ? {} : { collateralLotIds: input.collateralLotIds }),
    insider:
      entry !== undefined &&
      insolvencyInsiders(input.projection, entry.record.debtorId).has(input.command.actorId),
    at: input.command.issuedAt,
    terms: input.terms,
  });
  if (!decided.accepted) return rejected(`insolvency:${decided.reason}`);
  const builder = eventBuilder(input.command);
  for (const claim of decided.value) {
    const fact: InsolvencyClaimFact = { claim, change: 'filed' };
    builder.push('InsolvencyClaimFiled', fact);
  }
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      claims: decided.value.map((claim) => ({
        claimId: claim.claimId,
        tier: claim.tier,
        amount: claim.amount,
      })),
    },
  };
}

export function handleInsolvencyReviewCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly caseId: string;
  readonly claimId: string;
  readonly verdict: 'admit' | 'dispute';
  readonly admittedAmount?: number;
}): W3HandlerResult {
  const entry = casesOf(input.projection)[input.caseId];
  if (entry !== undefined && !administratorMay(entry, input.command.actorId, 'review-claim'))
    return rejected('insolvency:not-the-administrator');
  const decided = decideClaimReview(entry, {
    claimId: input.claimId,
    reviewerId: input.command.actorId,
    verdict: input.verdict,
    ...(input.admittedAmount === undefined ? {} : { admittedAmount: input.admittedAmount }),
  });
  if (!decided.accepted) return rejected(`insolvency:${decided.reason}`);
  const builder = eventBuilder(input.command);
  const fact: InsolvencyClaimFact = {
    claim: decided.value,
    change: decided.value.status === 'admitted' ? 'admitted' : 'disputed',
  };
  builder.push('InsolvencyClaimFiled', fact);
  return {
    status: 'accepted',
    events: builder.events,
    data: { claimId: input.claimId, status: decided.value.status },
  };
}

export function handleInsolvencyRulingCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly caseId: string;
  readonly claimId: string;
  readonly admittedAmount: number;
}): W3HandlerResult {
  const decided = decideClaimRuling(casesOf(input.projection)[input.caseId], {
    claimId: input.claimId,
    judgeId: input.command.actorId,
    isSittingJudge: isSittingJudge(input.projection, input.command.actorId, input.command.issuedAt),
    admittedAmount: input.admittedAmount,
  });
  if (!decided.accepted) return rejected(`insolvency:${decided.reason}`);
  const builder = eventBuilder(input.command);
  const fact: InsolvencyClaimFact = { claim: decided.value, change: 'ruled' };
  builder.push('InsolvencyClaimFiled', fact);
  return {
    status: 'accepted',
    events: builder.events,
    data: { claimId: input.claimId, status: decided.value.status },
  };
}

export function handleInsolvencyPlanCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: InsolvencyProcedureTerms;
  readonly caseId: string;
  readonly kind: 'liquidation' | 'reorganization';
  readonly reorganizationLines?: InsolvencyPlan['reorganizationLines'];
}): W3HandlerResult {
  const entry = casesOf(input.projection)[input.caseId];
  if (entry !== undefined && !administratorMay(entry, input.command.actorId, 'file-plan'))
    return rejected('insolvency:not-the-administrator');
  const plan: InsolvencyPlan = {
    version: INSOLVENCY_PROCEDURE_VERSION,
    planId: `plan:${input.caseId}`,
    caseId: input.caseId,
    kind: input.kind,
    ...(input.reorganizationLines === undefined
      ? {}
      : { reorganizationLines: input.reorganizationLines }),
    filedAt: input.command.issuedAt,
  };
  const decided = decidePlanFiling(entry, {
    plan,
    by: input.command.actorId,
    at: input.command.issuedAt,
    terms: input.terms,
  });
  if (!decided.accepted) return rejected(`insolvency:${decided.reason}`);
  const builder = eventBuilder(input.command);
  const fact: InsolvencyPlanFact = { plan, votingClosesAt: decided.value.votingClosesAt! };
  builder.push('InsolvencyPlanFiled', fact);
  return {
    status: 'accepted',
    events: builder.events,
    data: { planId: plan.planId, votingClosesAt: decided.value.votingClosesAt },
  };
}

export function handleInsolvencyVoteCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly caseId: string;
  readonly approve: boolean;
}): W3HandlerResult {
  const decided = decidePlanBallot(casesOf(input.projection)[input.caseId], {
    creditorId: input.command.actorId,
    approve: input.approve,
    at: input.command.issuedAt,
    holderOf: holderOfIn(input.projection),
  });
  if (!decided.accepted) return rejected(`insolvency:${decided.reason}`);
  const builder = eventBuilder(input.command);
  const fact: InsolvencyVotedFact = {
    caseId: input.caseId,
    votes: [],
    at: input.command.issuedAt,
    ballot: decided.value,
  };
  builder.push('InsolvencyVoted', fact);
  return {
    status: 'accepted',
    events: builder.events,
    data: { caseId: input.caseId, approve: input.approve },
  };
}

/** Close the vote (by anyone after the window; by the cadence at the window's end). */
export function insolvencyTallyFact(
  projection: WorldProjection,
  builder: ReturnType<typeof eventBuilder>,
  input: { readonly caseId: string; readonly at: number; readonly terms: InsolvencyProcedureTerms },
):
  | { readonly accepted: true; readonly path: string }
  | { readonly accepted: false; readonly reason: string } {
  const decided = decidePlanTally(casesOf(projection)[input.caseId], {
    at: input.at,
    terms: input.terms,
    holderOf: holderOfIn(projection),
  });
  if (!decided.accepted) return decided;
  const tally = decided.value.tally ?? [];
  const fact: InsolvencyVotedFact = {
    caseId: input.caseId,
    votes: tally.map((group) => ({ ...group })),
    at: input.at,
    final: { tally, path: decided.value.path! },
  };
  builder.push('InsolvencyVoted', fact, input.at);
  return { accepted: true, path: decided.value.path! };
}

export function handleInsolvencyTallyCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: InsolvencyProcedureTerms;
  readonly caseId: string;
}): W3HandlerResult {
  const builder = eventBuilder(input.command);
  const tallied = insolvencyTallyFact(input.projection, builder, {
    caseId: input.caseId,
    at: input.command.issuedAt,
    terms: input.terms,
  });
  if (!tallied.accepted) return rejected(`insolvency:${tallied.reason}`);
  return {
    status: 'accepted',
    events: builder.events,
    data: { caseId: input.caseId, path: tallied.path },
  };
}

export type LiquidationLotRequest =
  | {
      readonly commodity: string;
      readonly quantity: number;
      readonly startingPrice: number;
      readonly floorPrice: number;
    }
  | {
      /** A registered, lien-free property the debtor holds (W3.F: block Ⅱ's registry). */
      readonly propertyId: string;
      readonly startingPrice: number;
      readonly floorPrice: number;
    };

/** Start liquidation and list every requested lot of the debtor's goods on the ladder. */
export function handleInsolvencyLiquidateCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: InsolvencyProcedureTerms;
  readonly custodyTerms: CourtCustodyTerms;
  readonly caseId: string;
  readonly lots: readonly LiquidationLotRequest[];
}): W3HandlerResult {
  const entry = casesOf(input.projection)[input.caseId];
  if (entry !== undefined && !administratorMay(entry, input.command.actorId, 'liquidate'))
    return rejected('insolvency:not-the-administrator');
  if (input.lots.length === 0) return rejected('insolvency:no-lots');
  const decided = decideLiquidationStart(entry, {
    by: input.command.actorId,
    at: input.command.issuedAt,
    custodyBalance: partyBalance(input.projection, entry?.custodyId ?? ''),
    terms: input.terms,
  });
  if (!decided.accepted) return rejected(`insolvency:${decided.reason}`);
  const debtorId = decided.value.record.debtorId;
  const holder = input.projection.enterprises[debtorId] ?? input.projection.agents[debtorId];
  const requested = new Map<string, number>();
  const properties = new Set<string>();
  const registry = propertyRegistryOf(input.projection);
  for (const lot of input.lots) {
    if ('propertyId' in lot) {
      // A property lot: the debtor is its recorded holder, it carries no lien, it is listed once.
      const record = registry.records[lot.propertyId];
      if (record === undefined || record.holderId !== debtorId || properties.has(lot.propertyId))
        return rejected(`insolvency:lot-not-held:${lot.propertyId}`);
      if (record.liens.length > 0 && !lienedPropertyInEstate(input.projection, record))
        return rejected(`insolvency:property-lien-outstanding:${lot.propertyId}`);
      properties.add(lot.propertyId);
      continue;
    }
    requested.set(lot.commodity, (requested.get(lot.commodity) ?? 0) + lot.quantity);
  }
  for (const [commodity, quantity] of requested)
    if (!(quantity > 0) || (holder?.inventory[commodity] ?? 0) + 1e-9 < quantity)
      return rejected(`insolvency:lot-not-held:${commodity}`);
  const builder = eventBuilder(input.command);
  for (const [index, request] of input.lots.entries()) {
    const lotId = `${input.caseId}:lot:${entry!.auctionIds.length + index + 1}`;
    const isProperty = 'propertyId' in request;
    const lot: AuctionLot | undefined = isProperty
      ? undefined
      : {
          lotId,
          holderId: debtorId,
          commodity: request.commodity,
          quantity: request.quantity,
        };
    const listed = auctionListFact(builder, {
      terms: {
        version: 'court-custody-v1',
        auctionId: `auction:${lotId}`,
        custodyId: decided.value.custodyId!,
        // A property's asset id is the property itself, so a secured claim names it as its lot.
        assetKind: isProperty ? 'property' : 'goods',
        assetId: isProperty ? request.propertyId : lotId,
        startingPrice: request.startingPrice,
        floorPrice: request.floorPrice,
        stepBps: input.custodyTerms.auctionStepBps,
        listingWindowMs: input.custodyTerms.minimumListingWindowMs,
      },
      at: input.command.issuedAt,
      ...(lot === undefined ? {} : { lot }),
      caseId: input.caseId,
      ...(index === 0
        ? { startsLiquidation: { smallEstate: decided.value.smallEstate === true } }
        : {}),
    });
    if (!listed.accepted) return rejected(`insolvency:${listed.reason}`);
  }
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      caseId: input.caseId,
      auctions: input.lots.map(
        (_, index) => `auction:${input.caseId}:lot:${entry!.auctionIds.length + index + 1}`,
      ),
      smallEstate: decided.value.smallEstate === true,
    },
  };
}

/**
 * `insolvency-procedure-v2` (W4 block Ⅰ, D8; W3 base debt "liened property outside the estate"):
 * a property carrying exactly one mortgage lien is part of the estate and is sold inside the
 * procedure; the mortgage is settled in the sale's commit and its lender is paid as a secured claim
 * up to the realisation (the shortfall joins the ordinary tier). A v1 town never takes this path.
 */
export function lienedPropertyInEstate(
  projection: WorldProjection,
  record: { readonly liens: readonly { readonly kind: string; readonly lienId: string }[] },
): boolean {
  if (!insolvencyV2Active(projection)) return false;
  if (record.liens.length !== 1 || record.liens[0]!.kind !== 'mortgage') return false;
  const lienId = record.liens[0]!.lienId;
  return Object.values(mortgagesOf(projection).mortgages).some(
    (mortgage) => mortgage.lienId === lienId && mortgage.status !== 'settled',
  );
}

/** What each auction lot sold for; a withdrawn or unsold lot realized nothing. */
function lotRecoveries(
  projection: WorldProjection,
  entry: InsolvencyCase,
): ReadonlyMap<string, number> {
  const auctions = readW3InstitutionState(projection)?.auctions ?? {};
  const out = new Map<string, number>();
  for (const auctionId of entry.auctionIds) {
    const auction = auctions[auctionId];
    if (auction === undefined || auction.reading.status !== 'sold') continue;
    // A goods lot is named by its lot id; a property lot by the property it sold.
    if (auction.lot !== undefined) out.set(auction.lot.lotId, auction.reading.soldPrice ?? 0);
    else if (auction.terms.assetKind === 'property')
      out.set(auction.terms.assetId, auction.reading.soldPrice ?? 0);
  }
  return out;
}

/**
 * Distribute and close. Liquidation: every listed lot settled (sold or withdrawn), or a small or
 * voted liquidation with nothing to list. Reorganization: the voted plan. The administrator's fee
 * is never above its cap; the claims follow the waterfall; the residual goes to the owners
 * (liquidation) or back to the debtor (reorganization).
 */
export function handleInsolvencyDistributeCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: InsolvencyProcedureTerms;
  readonly caseId: string;
  readonly fee: number;
}): W3HandlerResult {
  let entry = casesOf(input.projection)[input.caseId];
  if (entry === undefined) return rejected('insolvency:unknown-case');
  if (!administratorMay(entry, input.command.actorId, 'distribute'))
    return rejected('insolvency:not-the-administrator');
  const auctions = readW3InstitutionState(input.projection)?.auctions ?? {};
  if (
    entry.record.status === 'claims-open' ||
    (entry.record.status === 'plan-voted' && entry.path === 'liquidation')
  ) {
    // A liquidation with nothing to auction distributes the custody cash directly.
    const started = decideLiquidationStart(entry, {
      by: input.command.actorId,
      at: input.command.issuedAt,
      custodyBalance: partyBalance(input.projection, entry.custodyId ?? ''),
      terms: input.terms,
    });
    if (!started.accepted) return rejected(`insolvency:${started.reason}`);
    entry = started.value;
  }
  const reorganizing = entry.record.status === 'plan-voted' && entry.path === 'reorganization';
  if (!reorganizing) {
    if (entry.record.status !== 'liquidating')
      return rejected('insolvency:not-ready-to-distribute');
    if (
      entry.auctionIds.some(
        (id) => !['sold', 'withdrawn'].includes(auctions[id]?.reading.status ?? ''),
      )
    )
      return rejected('insolvency:auctions-open');
  }
  const custodyId = entry.custodyId!;
  const estate = partyBalance(input.projection, custodyId);
  const cap = administratorFeeCap(estate, input.terms);
  if (!(Number.isSafeInteger(input.fee) && input.fee >= 0)) return rejected('insolvency:fee');
  if (input.fee > cap) return rejected('insolvency:fee-above-cap');
  const recoveries = lotRecoveries(input.projection, entry);
  const claims: WaterfallClaim[] = reorganizing
    ? reorganizationCashClaims(entry)
        .filter((line) => line.cashAmount > 0)
        .map(({ claim, cashAmount }) => ({
          claimId: claim.claimId,
          creditorId: claim.creditorId,
          tier: claim.tier,
          amount: cashAmount,
          ...(claim.tier === 'secured' ? { collateralRecovery: cashAmount } : {}),
        }))
    : admittedClaims(entry).map((claim) => ({
        claimId: claim.claimId,
        creditorId: claim.creditorId,
        tier: claim.tier,
        amount: claim.admittedAmount,
        ...(claim.tier === 'secured'
          ? {
              collateralRecovery: (claim.collateralLotIds ?? []).reduce(
                (sum, lotId) => sum + (recoveries.get(lotId) ?? 0),
                0,
              ),
            }
          : {}),
      }));
  // `insolvency-procedure-v2` (D8): the tax tier also reads `TaxClaimPort` (block Ⅱ's fiscal
  // ledger once bound); a claim the case already holds is never counted twice.
  const v2 = insolvencyV2Active(input.projection);
  if (v2 && !reorganizing) {
    const filed = new Set(claims.map((claim) => claim.claimId));
    const port = createW4PortBindings(input.projection, {}).taxClaims;
    for (const reading of port.outstandingTaxClaims(
      entry.record.debtorId,
      input.command.issuedAt,
    )) {
      const amount = Math.floor(reading.cents / 100);
      if (filed.has(reading.claimId) || amount <= 0) continue;
      claims.push({ claimId: reading.claimId, creditorId: 'treasury', tier: 'tax', amount });
    }
  }
  const result = allocateInsolvencyEstate({
    caseId: input.caseId,
    estate,
    fee: input.fee,
    claims,
    at: input.command.issuedAt,
  });
  const register = readW3InstitutionState(input.projection)?.claims;
  const creditorOf = new Map(claims.map((claim) => [claim.claimId, claim.creditorId]));
  const lines: { partyId: string; amount: number }[] = [];
  if (result.fee > 0) lines.push({ partyId: entry.administratorId!, amount: result.fee });
  for (const line of result.distribution?.lines ?? [])
    lines.push({
      partyId: registeredHolder(register, line.claimId, creditorOf.get(line.claimId)!),
      amount: line.amount,
    });
  const residualTo: { partyId: string; amount: number }[] = [];
  if (result.residual > 1e-9) {
    const debtorId = entry.record.debtorId;
    const enterprise = input.projection.enterprises[debtorId];
    if (reorganizing || enterprise === undefined)
      residualTo.push({ partyId: debtorId, amount: result.residual });
    else {
      // Liquidation: the residual goes to the owners by their shares (whole units, the fraction to
      // the first owner), never back to a closed entity.
      const shares = enterprise.ownershipShares ?? { [enterprise.ownerAgentId]: 1 };
      const owners = Object.keys(shares)
        .filter((id) => (shares[id] ?? 0) > 0 && knownParty(input.projection, id))
        .sort();
      const whole = Math.floor(result.residual);
      const units = owners.map((id) => Math.round((shares[id] ?? 0) * 1_000_000));
      const split = proRataWholeUnits(whole, units);
      owners.forEach((id, index) => {
        const amount = split[index]! + (index === 0 ? result.residual - whole : 0);
        if (amount > 1e-9) residualTo.push({ partyId: id, amount });
      });
      if (owners.length === 0) residualTo.push({ partyId: debtorId, amount: result.residual });
    }
  }
  for (const line of residualTo) lines.push(line);
  for (const line of lines)
    if (!knownParty(input.projection, line.partyId))
      return rejected(`insolvency:unknown-payee:${line.partyId}`);
  const transaction = transfer(
    input.projection,
    `${input.command.id}:insolvency-distribution`,
    'insolvency-distribution',
    custodyId,
    lines,
  );
  const builder = eventBuilder(input.command);
  const distribution = result.distribution ?? {
    version: INSOLVENCY_PROCEDURE_VERSION,
    caseId: input.caseId,
    realizedAmount: 0,
    lines: [],
    at: input.command.issuedAt,
  };
  const v2Marker = v2 ? { priorityVersion: 'v2' as const } : {};
  const fact: InsolvencyDistributionFact = {
    ...v2Marker,
    distribution,
    ...(transaction === undefined ? {} : { transactions: [transaction] }),
    fee: result.fee,
    administratorId: entry.administratorId!,
    residual: result.residual,
    residualTo,
    paidToClaims: result.paidToClaims,
    custodyId,
  };
  builder.push('InsolvencyDistributionRecorded', fact);
  const registeredClaims: ClaimRegisterEntry[] = [];
  if (reorganizing)
    for (const [index, line] of (entry.plan?.reorganizationLines ?? []).entries()) {
      if (line.treatment === 'reduce') continue;
      registeredClaims.push({
        claimId: `${line.treatment === 'equity' ? 'share' : 'receivable'}:${input.caseId}:${index + 1}`,
        kind: line.treatment === 'equity' ? 'share' : 'receivable',
        obligorId: entry.record.debtorId,
        originalCreditorId: line.creditorId,
        holderId: line.creditorId,
        face: line.amount,
        transferRestricted: false,
        createdAt: input.command.issuedAt,
      });
    }
  const closed: InsolvencyClosedFact = {
    caseId: input.caseId,
    outcome: reorganizing ? 'reorganized' : 'liquidated',
    at: input.command.issuedAt,
    restoredGrantIds: reorganizing ? entry.suspendedGrantIds : [],
    ...(reorganizing && entry.plan !== undefined ? { planId: entry.plan.planId } : {}),
    ...(registeredClaims.length === 0 ? {} : { registeredClaims }),
  };
  builder.push('InsolvencyClosed', closed);
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      caseId: input.caseId,
      outcome: closed.outcome,
      estate,
      fee: result.fee,
      paidToClaims: result.paidToClaims,
      residual: result.residual,
      lines: result.distribution?.lines ?? [],
    },
  };
}

/** The deadline cadence: lapse unaccepted filings at the court limit and close finished votes. */
export function insolvencyDeadlineFacts(
  projection: WorldProjection,
  builder: ReturnType<typeof eventBuilder>,
  input: { readonly now: number; readonly terms: InsolvencyProcedureTerms },
): number {
  let count = 0;
  const cases = casesOf(projection);
  for (const caseId of Object.keys(cases).sort()) {
    const entry = cases[caseId]!;
    if (entry.record.status === 'filed') {
      const limit = entry.record.filedAt + (input.terms.acceptanceWindowDays ?? 30) * DAY_MS;
      if (input.now >= limit) {
        const fact: InsolvencyClosedFact = {
          caseId,
          outcome: 'dismissed',
          at: limit,
          restoredGrantIds: [],
        };
        builder.push('InsolvencyClosed', fact, limit);
        count += 1;
      }
    } else if (
      entry.record.status === 'claims-open' &&
      entry.plan !== undefined &&
      entry.votingClosesAt !== undefined &&
      input.now >= entry.votingClosesAt
    ) {
      const tallied = insolvencyTallyFact(projection, builder, {
        caseId,
        at: entry.votingClosesAt,
        terms: input.terms,
      });
      if (tallied.accepted) count += 1;
    }
  }
  return count;
}
