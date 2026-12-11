/**
 * `pledge-enforcement-v1` at the world boundary (W4 block Ⅰ, RFC W4 §1 D9; W3 base debt "a W1
 * pledge default has no enforcement point").
 *
 * - The day-end cadence only records the default fact: a W1 bilateral loan still owed at its due
 *   instant and secured by pledges gets one `BilateralLoanDefaulted` at that instant with no
 *   transfer (the W1 default clause no longer moves anything by itself).
 * - The secured party then enforces, by a method the town allows: an automatic title transfer (the
 *   W1 semantics: `PledgeDefaultTransferred`, plus the named goods moving from the holder
 *   `LocatedStockPort` names), or a judicial auction (the goods listed on the W3 ladder with their
 *   own custody account, released by the secured party). An accepted insolvency stays both.
 */
import {
  decidePledgeEnforcement,
  type BilateralLoanLedger,
  type PledgeEnforcementTerms,
  type PledgeLedger,
} from '@aivilization/credit';
import type { WorldProjection } from '../projection';
import { branchStock } from '@aivilization/enterprise';
import type { TownDefinition } from '../townDefinition';
import type { CourtCustodyTerms } from '../w3Terms';
import { readW4MetroState } from '../w4MetroApplier';
import { createW4PortBindings } from '../w4PortBindings';
import { w4BankingStateOf } from './banking';
import {
  auctionListFact,
  custodyOpenFacts,
  eventBuilder,
  rejected,
  type W3Command,
  type W3HandlerResult,
} from './custody';
import { insolvencyStayActiveFor } from './insolvency';

/** The default facts due by `now`: one per owed, pledge-secured loan, at its contract's due instant. */
export function pledgeDefaultFacts(
  builder: ReturnType<typeof eventBuilder>,
  input: { readonly loans: BilateralLoanLedger; readonly now: number },
): number {
  let count = 0;
  const due = Object.values(input.loans.loans)
    .filter(
      (loan) =>
        loan.status === 'active' &&
        loan.terms.contract.pledgeIds.length > 0 &&
        loan.terms.contract.dueAt <= input.now &&
        loan.principalOutstanding > 1e-9,
    )
    .sort(
      (a, b) =>
        a.terms.contract.dueAt - b.terms.contract.dueAt ||
        a.terms.contract.contractId.localeCompare(b.terms.contract.contractId),
    );
  for (const loan of due) {
    builder.push(
      'BilateralLoanDefaulted',
      {
        contractId: loan.terms.contract.contractId,
        at: loan.terms.contract.dueAt,
        missedMovements: loan.missedMovements,
        transfers: [],
      },
      loan.terms.contract.dueAt,
    );
    count += 1;
  }
  return count;
}

/** The contract a pledge secured, by its pledge ids (bindings are released at default). */
export function contractOfPledgeIn(loans: BilateralLoanLedger, pledgeId: string) {
  return Object.values(loans.loans).find((loan) =>
    loan.terms.contract.pledgeIds.includes(pledgeId),
  );
}

/** The stock a located holder `enterprise:<id>@<branchId>` keeps (the head's is the pool). */
function locatedHolderInventory(
  projection: WorldProjection,
  enterpriseId: string,
  holderId: string,
): Readonly<Record<string, number>> {
  const branchId = holderId.slice(holderId.indexOf('@') + 1);
  const network = readW4MetroState(projection)?.branches?.[enterpriseId];
  const pool = projection.enterprises[enterpriseId]?.inventory ?? {};
  return network === undefined ? pool : branchStock(network, branchId, pool);
}

/** `pledge.enforce`: the secured party enforces a defaulted pledge by an allowed method. */
export function handlePledgeEnforceCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: PledgeEnforcementTerms;
  readonly custody?: Pick<CourtCustodyTerms, 'auctionStepBps' | 'minimumListingWindowMs'>;
  readonly pledges: PledgeLedger;
  readonly loans: BilateralLoanLedger;
  readonly pledgeId: string;
  readonly method: string;
  readonly lines?: readonly { readonly commodity: string; readonly quantity: number }[];
  /** Where the goods sit, when the pledgor is an enterprise (`LocatedStockPort`). */
  readonly placeId?: string;
  /** The town definition the real port bindings read (W4.F; branch terms locate stock). */
  readonly definition?: Pick<TownDefinition, 'w4'>;
}): W3HandlerResult {
  const { projection, command } = input;
  const pledge = input.pledges.pledges[input.pledgeId];
  if (w4BankingStateOf(projection).pledgeEnforcements[input.pledgeId] !== undefined)
    return rejected('pledge:already-enforced');
  const loan = contractOfPledgeIn(input.loans, input.pledgeId);
  const decided = decidePledgeEnforcement({
    terms: input.terms,
    pledgeActive: pledge !== undefined && pledge.status === 'active',
    securedPartyId: pledge?.lenderId,
    actorId: command.actorId,
    method: input.method,
    defaultedAt: loan?.status === 'defaulted' ? loan.terms.contract.dueAt : undefined,
    pledgorUnderStay: pledge !== undefined && insolvencyStayActiveFor(projection, pledge.debtorId),
    at: command.issuedAt,
  });
  if (!decided.accepted) return rejected(decided.reason);
  const pledgorId = pledge!.debtorId;
  const holderId =
    projection.enterprises[pledgorId] !== undefined
      ? createW4PortBindings(projection, input.definition ?? {}).locatedStock.stockHolderOf(
          pledgorId,
          input.placeId ?? '',
        )
      : pledgorId;
  const lines = (input.lines ?? []).filter((line) => line.quantity > 0);
  const holderInventory = holderId.includes('@')
    ? locatedHolderInventory(projection, pledgorId, holderId)
    : (projection.enterprises[pledgorId]?.inventory ??
      projection.agents[pledgorId]?.inventory ??
      {});
  for (const line of lines)
    if ((holderInventory[line.commodity] ?? 0) + 1e-9 < line.quantity)
      return rejected(`pledge:goods-not-held:${line.commodity}`);
  const builder = eventBuilder(command);
  const base = {
    pledgeId: input.pledgeId,
    securedPartyId: pledge!.lenderId,
    pledgorId,
    method: input.method as 'automatic-transfer' | 'judicial-auction',
    defaultFactId: `loan-default:${loan!.terms.contract.contractId}`,
    holderId,
    ...(lines.length === 0 ? {} : { lines: lines.map((line) => ({ ...line })) }),
    at: command.issuedAt,
    contractId: loan!.terms.contract.contractId,
  };
  if (input.method === 'automatic-transfer') {
    builder.push('PledgeEnforced', base);
    builder.push('PledgeDefaultTransferred', {
      version: 'secured-credit-v1',
      contractId: loan!.terms.contract.contractId,
      pledgeId: input.pledgeId,
      assetId: pledge!.assetId,
      fromId: pledgorId,
      toId: pledge!.lenderId,
      at: command.issuedAt,
      assetKind: pledge!.assetKind,
    });
    return {
      status: 'accepted',
      events: builder.events,
      data: { pledgeId: input.pledgeId, method: input.method, holderId },
    };
  }
  // A judicial auction sells named goods on the W3 ladder; the price waits in its custody account.
  if (lines.length !== 1) return rejected('pledge:auction-needs-one-goods-line');
  const auctionId = `auction:pledge:${input.pledgeId}`;
  const opened = custodyOpenFacts(projection, builder, {
    command,
    subjectKind: 'procedure',
    subjectId: auctionId,
    releaserIds: [pledge!.lenderId],
  });
  if (!opened.accepted) return rejected(opened.reason);
  const start = Math.max(1, Math.round(pledge!.value * 100) / 100);
  const listed = auctionListFact(builder, {
    terms: {
      version: 'court-custody-v1',
      auctionId,
      custodyId: opened.custodyId,
      assetKind: 'goods',
      assetId: `${auctionId}:lot`,
      startingPrice: start,
      floorPrice: Math.max(0.01, Math.round(start * 10) / 100),
      stepBps: input.custody?.auctionStepBps ?? 1_000,
      listingWindowMs: input.custody?.minimumListingWindowMs ?? 7 * 86_400_000,
    },
    at: command.issuedAt,
    lot: {
      lotId: `${auctionId}:lot`,
      holderId: pledgorId,
      commodity: lines[0]!.commodity,
      quantity: lines[0]!.quantity,
    },
  });
  if (!listed.accepted) return rejected(listed.reason);
  builder.push('PledgeEnforced', { ...base, auctionId });
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      pledgeId: input.pledgeId,
      method: input.method,
      auctionId,
      custodyId: opened.custodyId,
    },
  };
}
