/**
 * `court-custody-v1` world handlers and the block Ⅰ application-edge helpers (RFC W3 §4 D4).
 *
 * A handler turns one decided step into the facts one commit applies. It owns no rule: the custody
 * ledger and the auction ladder decide in `authority`; this edge only names the accounts, builds
 * the balanced transactions and the envelopes. The helpers below (accounts, balances, sitting
 * office holders, the electorate, envelopes) are shared by the other five block Ⅰ handler files.
 */
import {
  custodyIdFor,
  decideCustodyDeposit,
  decideCustodyRelease,
  listJudicialAuction,
  openCustodyAccount,
  sellJudicialAuction,
  settleAuctionWindows,
  type CustodyAllocationLine,
  type CustodySubjectKind,
  type JudicialAuctionTerms,
} from '@aivilization/authority';
import {
  constitutionHoldersOf,
  openingConstitution,
  type ConstitutionTerms,
} from '@aivilization/governance';
import {
  createAccountingTransaction,
  economicAccount,
  type AccountingTransaction,
  type EconomicAccount,
} from '@aivilization/economy';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import {
  readW3InstitutionState,
  type AuctionListedFact,
  type AuctionLot,
  type AuctionSoldFact,
  type CustodyMovedFact,
  type CustodyOpenedFact,
} from '../w3InstitutionSidecar';

export type W3Command = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId: string;
  readonly nextSequence: number;
};

export type W3HandlerResult<TData = Readonly<Record<string, unknown>>> =
  | { readonly status: 'accepted'; readonly events: readonly WorldEvent[]; readonly data: TData }
  | { readonly status: 'rejected'; readonly reason: string };

export const rejected = (
  reason: string,
): { readonly status: 'rejected'; readonly reason: string } => ({
  status: 'rejected',
  reason,
});

/** A releaser token: any judge sitting at the release (custody of public deposits). */
export const JUDGE_RELEASER = 'role:judge';

/** The treasury's id as a party; outside parties start with `outside:`. */
export const TREASURY_PARTY_ID = 'treasury';

/** Builds envelopes numbered after the committed sequence, in call order. */
export function eventBuilder(command: W3Command) {
  const events: WorldEvent[] = [];
  return {
    events,
    push<TPayload>(type: string, payload: TPayload, occurredAt = command.issuedAt): void {
      events.push(
        // eslint-disable-next-line no-restricted-syntax -- envelope boundary: the payload is a frozen W3 or W2a fact the registered applier validates
        createEventEnvelope({
          id: `${command.id}:${type}:${events.length}`,
          simulationId: command.simulationId,
          commandId: command.id,
          type,
          occurredAt,
          sequence: command.nextSequence + events.length,
          payload,
        }) as unknown as WorldEvent,
      );
    },
  };
}

/** The economic account a party id names (resident, enterprise, treasury, custody or outside). */
/** The party id of a commercial bank's vault (`local-commercial-bank-v1`, W4.F). */
export const COMMERCIAL_BANK_PARTY_PREFIX = 'bank:';

type ProjectionWithBanks = WorldProjection & {
  readonly w4Banking?: { readonly banks: Readonly<Record<string, unknown>> };
};

export function partyAccount(projection: WorldProjection, partyId: string): EconomicAccount {
  if (partyId === TREASURY_PARTY_ID) return economicAccount('treasury', 'public-treasury');
  if (partyId.startsWith('custody:')) return economicAccount('estate', partyId);
  if (partyId.startsWith('outside:')) return economicAccount('external', partyId);
  if (projection.agents[partyId] !== undefined) return economicAccount('agent', partyId);
  if (projection.enterprises[partyId] !== undefined) return economicAccount('enterprise', partyId);
  // W4.F: a commercial bank's vault `bank:<bankId>` (an M0 account) holds and is paid municipal
  // bonds; every older town has no commercial bank, so this branch never matches there.
  if (partyId.startsWith(COMMERCIAL_BANK_PARTY_PREFIX)) {
    const bankId = partyId.slice(COMMERCIAL_BANK_PARTY_PREFIX.length);
    if ((projection as ProjectionWithBanks).w4Banking?.banks[bankId] !== undefined)
      return economicAccount('bank', bankId);
  }
  throw new Error(`w3-unknown-party:${partyId}`);
}

/** True when the id names a party the projection can pay or debit. */
export function knownParty(projection: WorldProjection, partyId: string): boolean {
  return (
    partyId === TREASURY_PARTY_ID ||
    projection.agents[partyId] !== undefined ||
    projection.enterprises[partyId] !== undefined
  );
}

/** A party's spendable balance (custody from the sidecar; outside parties are unbounded). */
export function partyBalance(projection: WorldProjection, partyId: string): number {
  if (partyId === TREASURY_PARTY_ID) return projection.treasury ?? 0;
  if (partyId.startsWith('custody:'))
    return readW3InstitutionState(projection)?.custody?.[partyId]?.balance ?? 0;
  if (partyId.startsWith('outside:')) return Number.POSITIVE_INFINITY;
  return projection.agents[partyId]?.balance ?? projection.enterprises[partyId]?.balance ?? 0;
}

/** One balanced transaction: a payer debited, payees credited (zero lines dropped). */
export function transfer(
  projection: WorldProjection,
  transactionId: string,
  reason: string,
  fromId: string,
  lines: readonly { readonly partyId: string; readonly amount: number }[],
): AccountingTransaction | undefined {
  const paid = lines.filter((line) => line.amount > 1e-9);
  if (paid.length === 0) return undefined;
  const total = paid.reduce((sum, line) => sum + line.amount, 0);
  const entries = new Map<string, { account: EconomicAccount; amount: number }>();
  const add = (partyId: string, amount: number) => {
    const account = partyAccount(projection, partyId);
    const current = entries.get(account.accountId);
    entries.set(account.accountId, { account, amount: (current?.amount ?? 0) + amount });
  };
  add(fromId, -total);
  for (const line of paid) add(line.partyId, line.amount);
  const kept = [...entries.values()].filter((entry) => Math.abs(entry.amount) > 1e-9);
  if (kept.length < 2) return undefined;
  return createAccountingTransaction({ transactionId, reason, entries: kept });
}

/** Residents who hold a public act now: constitution appointments and elected office seats. */
export function sittingHoldersOf(
  projection: WorldProjection,
  act: string,
  at: number,
  constitutionTerms?: ConstitutionTerms,
): readonly string[] {
  const constitution =
    readW3InstitutionState(projection)?.constitution ??
    (constitutionTerms === undefined ? undefined : openingConstitution(constitutionTerms));
  const holders = new Set(constitutionHoldersOf(constitution, act, at));
  const offices = projection.publicGovernance?.authority.offices;
  for (const office of offices?.offices ?? []) {
    const direct = (office.actions as readonly string[]).includes(act);
    const constitutional = constitution?.components[`office-${office.id}`];
    const bridged =
      constitutional?.kind === 'office' &&
      (constitutional.publicActs as readonly string[]).includes(act);
    if (!direct && !bridged) continue;
    const holder = offices?.seats[office.id]?.holder;
    if (holder !== undefined && holder.since <= at && at < holder.until)
      holders.add(holder.residentId);
  }
  return [...holders].filter((id) => projection.agents[id] !== undefined).sort();
}

export function isSittingJudge(projection: WorldProjection, actorId: string, at: number): boolean {
  return sittingHoldersOf(projection, 'rule-case', at).includes(actorId);
}

/**
 * The electorate: under a live electorate rule every resident still in town (so a naturalized
 * migrant votes, W3 §4 D13), else the public grant's residents still in town, else every agent.
 */
export function electorateOf(projection: WorldProjection): ReadonlySet<string> {
  const authority = projection.publicGovernance?.authority;
  const listed =
    authority?.procedure.electorateRule === undefined ? authority?.grant.residents : undefined;
  const ids = listed ?? Object.keys(projection.agents);
  return new Set(ids.filter((id) => projection.agents[id] !== undefined));
}

// --- custody ---------------------------------------------------------------------------------

/** Open a custody account for a subject and (optionally) fund it from named payers. */
export function custodyOpenFacts(
  projection: WorldProjection,
  builder: ReturnType<typeof eventBuilder>,
  input: {
    readonly command: W3Command;
    readonly subjectKind: CustodySubjectKind;
    readonly subjectId: string;
    readonly releaserIds: readonly string[];
    readonly deposits?: readonly {
      readonly payerId: string;
      readonly amount: number;
      readonly extra?: Partial<CustodyMovedFact>;
    }[];
  },
):
  | { readonly accepted: true; readonly custodyId: string }
  | { readonly accepted: false; readonly reason: string } {
  const ledger = readW3InstitutionState(projection)?.custody ?? {};
  const opened = openCustodyAccount(ledger, {
    subjectKind: input.subjectKind,
    subjectId: input.subjectId,
    releaserIds: input.releaserIds,
    at: input.command.issuedAt,
  });
  if (!opened.accepted) return opened;
  const custodyId = opened.value.account.custodyId;
  const fact: CustodyOpenedFact = {
    account: opened.value.account,
    releaserIds: opened.value.releaserIds,
  };
  builder.push('CustodyOpened', fact);
  let balance = 0;
  for (const [index, deposit] of (input.deposits ?? []).entries()) {
    if (deposit.amount <= 0) continue;
    const decided = decideCustodyDeposit(
      { ...ledger, [custodyId]: { ...opened.value, balance } },
      {
        custodyId,
        amount: deposit.amount,
        payerBalance: partyBalance(projection, deposit.payerId),
      },
    );
    if (!decided.accepted) return decided;
    balance = decided.value.balanceAfter;
    const transaction = transfer(
      projection,
      `${input.command.id}:custody-deposit:${index}`,
      'custody-deposit',
      deposit.payerId,
      [{ partyId: custodyId, amount: deposit.amount }],
    )!;
    const moved: CustodyMovedFact = {
      ...deposit.extra,
      custodyId,
      fromId: deposit.payerId,
      amount: deposit.amount,
      transaction,
      at: input.command.issuedAt,
    };
    builder.push('CustodyDeposited', moved);
  }
  return { accepted: true, custodyId };
}

/** The custody id a subject's account has (whether or not it is open yet). */
export function custodyOf(subjectKind: CustodySubjectKind, subjectId: string): string {
  return custodyIdFor(subjectKind, subjectId);
}

/** Release part or all of a custody balance to payees, by a releaser or a procedure. */
export function custodyReleaseFact(
  projection: WorldProjection,
  builder: ReturnType<typeof eventBuilder>,
  input: {
    readonly command: W3Command;
    readonly custodyId: string;
    readonly by: string;
    readonly allocation: readonly CustodyAllocationLine[];
    readonly procedural?: boolean;
    readonly close?: boolean;
    readonly extra?: Partial<CustodyMovedFact>;
    /** Balance the account will hold when this release runs (earlier facts of the same commit). */
    readonly balanceOverride?: number;
  },
):
  | { readonly accepted: true; readonly total: number }
  | { readonly accepted: false; readonly reason: string } {
  const ledger = readW3InstitutionState(projection)?.custody ?? {};
  const record = ledger[input.custodyId];
  const view =
    record === undefined || input.balanceOverride === undefined
      ? ledger
      : { ...ledger, [input.custodyId]: { ...record, balance: input.balanceOverride } };
  // `role:judge` names whichever judge sits when the release is decided (a public deposit).
  const judgeReleases =
    record?.releaserIds.includes(JUDGE_RELEASER) === true &&
    isSittingJudge(projection, input.by, input.command.issuedAt);
  const decided = decideCustodyRelease(view, {
    custodyId: input.custodyId,
    by: input.by,
    allocation: input.allocation,
    ...(input.procedural === true || judgeReleases ? { procedural: true } : {}),
  });
  if (!decided.accepted) return decided;
  const transaction = transfer(
    projection,
    `${input.command.id}:custody-release:${builder.events.length}`,
    'custody-release',
    input.custodyId,
    input.allocation,
  )!;
  const fact: CustodyMovedFact = {
    ...input.extra,
    custodyId: input.custodyId,
    fromId: input.by,
    amount: decided.value.total,
    transaction,
    allocation: input.allocation.map((line) => ({ ...line })),
    ...(input.close === true ? { closes: true as const } : {}),
    at: input.command.issuedAt,
  };
  builder.push('CustodyWithdrawn', fact);
  return { accepted: true, total: decided.value.total };
}

/** `custody.release`: a named releaser divides an account's balance. */
export function handleCustodyReleaseCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly custodyId: string;
  readonly allocation: readonly CustodyAllocationLine[];
  readonly close: boolean;
  /** Optional court custody fee rate (bps) routed to treasury out of the released total. */
  readonly custodyFeeBps?: number;
}): W3HandlerResult {
  for (const line of input.allocation)
    if (!knownParty(input.projection, line.partyId)) return rejected('custody:unknown-payee');
  const feeBps = input.custodyFeeBps ?? 0;
  let allocation: CustodyAllocationLine[] = input.allocation.map((line) => ({ ...line }));
  let custodyFee = 0;
  if (feeBps > 0 && allocation.length > 0) {
    const adjusted: CustodyAllocationLine[] = [];
    for (const line of allocation) {
      if (line.partyId === TREASURY_PARTY_ID) {
        adjusted.push(line);
        continue;
      }
      const lineFee = Math.floor((line.amount * feeBps) / 10_000);
      custodyFee += lineFee;
      const net = line.amount - lineFee;
      if (net > 0) adjusted.push({ partyId: line.partyId, amount: net });
    }
    if (custodyFee > 0) adjusted.push({ partyId: TREASURY_PARTY_ID, amount: custodyFee });
    allocation = adjusted;
  }
  const builder = eventBuilder(input.command);
  const released = custodyReleaseFact(input.projection, builder, {
    command: input.command,
    custodyId: input.custodyId,
    by: input.command.actorId,
    allocation,
    close: input.close,
  });
  if (!released.accepted) return rejected(released.reason);
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      custodyId: input.custodyId,
      released: released.total,
      ...(custodyFee > 0 ? { custodyFee } : {}),
    },
  };
}

// --- judicial auctions -----------------------------------------------------------------------

/** List one lot on the ladder (the first listing of a liquidation carries the case transition). */
export function auctionListFact(
  builder: ReturnType<typeof eventBuilder>,
  input: {
    readonly terms: JudicialAuctionTerms;
    readonly at: number;
    readonly lot?: AuctionLot;
    readonly caseId?: string;
    readonly startsLiquidation?: { readonly smallEstate: boolean };
  },
): { readonly accepted: true } | { readonly accepted: false; readonly reason: string } {
  const listed = listJudicialAuction(input.terms, input.at);
  if (!listed.accepted) return listed;
  const fact: AuctionListedFact = {
    terms: input.terms,
    at: input.at,
    reading: listed.value,
    ...(input.lot === undefined ? {} : { lot: input.lot }),
    ...(input.caseId === undefined ? {} : { caseId: input.caseId }),
    ...(input.startsLiquidation === undefined
      ? {}
      : { startsLiquidation: input.startsLiquidation }),
  };
  builder.push('JudicialAuctionListed', fact);
  return { accepted: true };
}

/** `auction.buy`: a buyer pays the current ask into custody and receives the lot. */
export function handleAuctionBuyCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly auctionId: string;
  readonly bid: number;
}): W3HandlerResult {
  const auction = readW3InstitutionState(input.projection)?.auctions?.[input.auctionId];
  if (auction === undefined) return rejected('auction:unknown');
  const buyerId = input.command.actorId;
  if (auction.lot !== undefined && auction.lot.holderId === buyerId)
    return rejected('auction:holder-cannot-buy');
  const sold = sellJudicialAuction(auction.terms, auction.reading, {
    bid: input.bid,
    at: input.command.issuedAt,
  });
  if (!sold.accepted) return rejected(sold.reason);
  const price = sold.value.soldPrice!;
  if (partyBalance(input.projection, buyerId) + 1e-9 < price)
    return rejected('auction:buyer-insufficient-funds');
  const builder = eventBuilder(input.command);
  const fact: AuctionSoldFact = {
    auctionId: input.auctionId,
    reading: sold.value,
    buyerId,
    transaction: transfer(
      input.projection,
      `${input.command.id}:auction-sale`,
      'judicial-auction-sale',
      buyerId,
      [{ partyId: auction.terms.custodyId, amount: price }],
    )!,
    at: input.command.issuedAt,
  };
  builder.push('JudicialAuctionSold', fact);
  return {
    status: 'accepted',
    events: builder.events,
    data: { auctionId: input.auctionId, price },
  };
}

/**
 * The auction-ladder cadence: every open ladder whose windows ended by `now` steps down (or is
 * withdrawn at the floor) one window at a time, each step at its own boundary instant.
 */
export function auctionLadderFacts(
  projection: WorldProjection,
  builder: ReturnType<typeof eventBuilder>,
  now: number,
): number {
  const auctions = readW3InstitutionState(projection)?.auctions ?? {};
  let count = 0;
  for (const auctionId of Object.keys(auctions).sort()) {
    const auction = auctions[auctionId]!;
    for (const reading of settleAuctionWindows(auction.terms, auction.reading, now)) {
      if (reading.status === 'withdrawn') {
        const fact: AuctionSoldFact = { auctionId, reading, at: reading.listedAt };
        builder.push('JudicialAuctionSold', fact, reading.listedAt);
      } else {
        const fact: AuctionListedFact = { terms: auction.terms, at: reading.listedAt, reading };
        builder.push('JudicialAuctionLowered', fact, reading.listedAt);
      }
      count += 1;
    }
  }
  return count;
}
