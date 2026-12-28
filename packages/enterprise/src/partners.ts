/**
 * Who a firm belongs to, and who decides for it.
 *
 * Every firm is held in shares by one or several people. One of them runs it day by day
 * (`ownerAgentId`), and may pay out up to `soloLimit` at a time on their own word; what is more, and
 * whatever changes the firm itself (its holders, their shares, who runs it, its end), everybody who
 * manages signs. A firm of one is the same thing with one signature. A purse several people
 * keep together is the same thing with a limit of 0: nobody in it acts alone.
 *
 * Shares say how a dividend, and the end of the firm are divided. Pure decisions and one
 * applier; whose signature was given is an argument.
 */
import { asAgentId, refusal, type AgentId, type RefusalReason } from '@aivilization/sim-core';
import type { Inventory } from '@aivilization/economy';
import { activePayrollReserveCents } from './earnedPayroll';
import {
  heldBySeveral,
  isStateOwnedEnterprise,
  normalizeEnterpriseState,
  type EnterpriseState,
} from './model';

/** As many as can sign one agreement. */
export const MAX_PARTNERS = 8;

type Held = Pick<EnterpriseState, 'ownerAgentId' | 'ownershipShares' | 'managingIds'>;

/** What one person holds of a firm, as a fraction of 1. */
export type Share = { readonly id: string; readonly share: number };

/** Everybody who holds a share, by ID. */
export const sharesOf = (e: Held): readonly Share[] =>
  Object.entries(e.ownershipShares ?? { [e.ownerAgentId]: 1 })
    .filter(([, share]) => share > 0)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([id, share]) => ({ id, share }));

/** Partners who run and sign for the firm; passive shareholders are not among them. */
export const managingPartnersOf = (e: Held): readonly string[] => {
  return e.managingIds;
};

/** Holders who only put money in and share profit and loss, with no say in running the firm. */
export const passiveShareholdersOf = (e: Held): readonly string[] => {
  const managing = new Set(managingPartnersOf(e));
  return holdersOf(e).filter((id) => !managing.has(id));
};

/** A share as people write it: in percent, to the hundredth. */
export const percentOf = (share: number): number => Math.round(share * 10_000) / 100;

export const holdersOf = (e: Held): readonly string[] => sharesOf(e).map(({ id }) => id);

export const shareOf = (e: Held, id: string): number => e.ownershipShares?.[id] ?? 0;

/** A whole number divided by shares into whole parts that come to it exactly, largest rest first. */
export function dividedBy(
  total: number,
  holders: readonly Share[],
): readonly { readonly id: string; readonly amount: number }[] {
  const whole = holders.reduce((sum, { share }) => sum + share, 0);
  const parts = holders.map(({ id, share }) => {
    const exact = (total * share) / whole;
    // A share that is a whole part but for the last bit of a float is that whole part.
    const amount = Math.floor(exact + 1e-6);
    return { id, amount, rest: exact - amount };
  });
  const left = total - parts.reduce((sum, { amount }) => sum + amount, 0);
  const first = new Set(
    [...parts]
      .sort((a, b) => b.rest - a.rest || (a.id < b.id ? -1 : 1))
      .slice(0, Math.max(0, Math.round(left)))
      .map(({ id }) => id),
  );
  return parts.map(({ id, amount }) => ({ id, amount: amount + (first.has(id) ? 1 : 0) }));
}

/**
 * Why `actorId` may not have this done on the signatures given (their own among them), or undefined.
 * `outCents` is a payment out of the firm, within the reach of whoever runs it; without it the
 * matter is the firm itself, and everybody's.
 */
export function decisionProblem(input: {
  readonly enterprise: EnterpriseState;
  readonly actorId: string;
  readonly signedBy?: readonly string[];
  readonly outCents?: number;
}): RefusalReason | undefined {
  const { enterprise: e, actorId, outCents } = input;
  const runs = String(e.ownerAgentId) === actorId;
  if (isStateOwnedEnterprise(e)) return runs ? undefined : refusal('enterprise-owner-only');
  const holders = managingPartnersOf(e);
  if (!runs && !holders.includes(actorId)) return refusal('enterprise-owner-only');
  const signed = new Set([...(input.signedBy ?? []), actorId]);
  const waitingFor = holders.filter((id) => !signed.has(id));
  if (waitingFor.length === 0) return undefined;
  if (runs && outCents !== undefined && outCents <= (e.soloLimit ?? Infinity)) return undefined;
  return refusal('firm-needs-everybody', { waitingFor });
}

/** Whoever holds most; of equals, the first by ID. */
export const largestOf = (holders: readonly Share[]): Share =>
  [...holders].sort((a, b) => b.share - a.share || (a.id < b.id ? -1 : 1))[0]!;

export type PartnerChange = {
  readonly id: string;
  /** Their share from now on, as a fraction of 1; 0: they are out of it. */
  readonly share: number;
  /** Money they put in now. */
  readonly paysInCents: number;
  /** Money they take out now. */
  readonly takesCents: number;
};

export type EnterprisePartnersChanged = {
  readonly type: 'EnterprisePartnersChanged';
  readonly shares: Readonly<Record<string, number>>;
  readonly managerAgentId: AgentId;
  /** Who manages from now on (passive holders outside it). */
  readonly managingIds: readonly string[];
  /** What whoever runs it may pay out alone; absent: no limit. */
  readonly soloLimit?: number;
  readonly moves: readonly PartnerMove[];
  /** The part of the money taken out that was the firm's profit. */
  readonly profitTaken: number;
};

/** What one person puts into a firm or takes out of it as its holder. */
export type PartnerMove = {
  readonly agentId: AgentId;
  readonly paidIn: number;
  readonly takenOut: number;
  readonly goodsOut: Inventory;
};

type PartnersDecision =
  | { readonly status: 'accepted'; readonly event: EnterprisePartnersChanged }
  | { readonly status: 'rejected'; readonly reason: RefusalReason };

const rejected = (reason: RefusalReason): PartnersDecision => ({ status: 'rejected', reason });

/** Cash nobody has a claim on yet: what is owed for work, done or under way, is not the holders'. */
export const freeCash = (e: EnterpriseState): number =>
  Math.max(0, Math.floor(e.balance - (e.wageArrears ?? 0) - activePayrollReserveCents(e)));

const profitIn = (e: EnterpriseState, takenOut: number): number =>
  Math.min(takenOut, Math.max(0, Math.round(e.retainedEarnings ?? 0)));

const held = (rows: readonly Share[]) =>
  Object.fromEntries(rows.filter(({ share }) => share > 0).map(({ id, share }) => [id, share]));

/**
 * The holders sign who holds what from now on, who runs it and up to what alone, and what each puts
 * in or takes out. `rows` names everybody who holds a share before or after.
 */
export function decideChangePartners(input: {
  readonly enterprise: EnterpriseState;
  readonly rows: readonly PartnerChange[];
  readonly managerId: string;
  /** Who manages after; absent: every holder with a share manages. */
  readonly managingIds?: readonly string[];
  readonly soloLimit?: number;
  readonly signedBy: readonly string[];
}): PartnersDecision {
  const e = normalizeEnterpriseState(input.enterprise);
  const { rows, managerId, soloLimit } = input;
  if (e.status === 'closed') return rejected(refusal('enterprise is closed'));
  if (isStateOwnedEnterprise(e)) return rejected(refusal('state-owned-enterprise-has-no-partners'));
  const named = rows.map(({ id }) => id);
  if (new Set(named).size !== named.length) return rejected(refusal('partners:named-twice'));
  const holding = rows.filter(({ share }) => share > 0);
  const holdingIds = new Set(holding.map(({ id }) => id));
  const nextManaging =
    input.managingIds === undefined ? [...holdingIds] : [...new Set(input.managingIds)];
  if (nextManaging.some((id) => !holdingIds.has(id)))
    return rejected(refusal('partners:whoever-runs-it-holds-a-share', { personId: managerId }));
  const requiredSigners = [...managingPartnersOf(e), ...nextManaging];
  for (const id of passiveShareholdersOf(e)) {
    const row = rows.find((one) => one.id === id);
    if (
      !row ||
      row.share !== shareOf(e, id) ||
      row.takesCents ||
      row.paysInCents ||
      nextManaging.includes(id)
    )
      return rejected(refusal('partners:holder-left-out'));
  }
  const missing = [...new Set(requiredSigners)].filter((id) => !input.signedBy.includes(id));
  if (missing.length > 0)
    return rejected(refusal('firm-needs-everybody', { waitingFor: [...new Set(missing)] }));
  if (holdersOf(e).some((id) => !named.includes(id)))
    return rejected(refusal('partners:holder-left-out'));
  if (rows.some(({ share }) => !(share >= 0 && share <= 1))) return rejected('partners:share');
  const whole = rows.reduce((sum, { share }) => sum + share, 0);
  if (Math.abs(whole - 1) > 1e-9)
    return rejected(refusal('partners:shares-do-not-add-up', { percent: percentOf(whole) }));
  const limitCount = input.managingIds === undefined ? holding.length : nextManaging.length;
  if (limitCount > MAX_PARTNERS)
    return rejected(refusal('partners:too-many', { max: MAX_PARTNERS }));
  if (!holdingIds.has(managerId) || !nextManaging.includes(managerId))
    return rejected(refusal('partners:whoever-runs-it-holds-a-share', { personId: managerId }));
  if (soloLimit !== undefined && !(Number.isSafeInteger(soloLimit) && soloLimit >= 0))
    return rejected('partners:solo-limit');
  for (const { paysInCents, takesCents } of rows)
    for (const cents of [paysInCents, takesCents])
      if (!Number.isSafeInteger(cents) || cents < 0) return rejected('partners:amount');
  const paidIn = rows.reduce((sum, row) => sum + row.paysInCents, 0);
  const takenOut = rows.reduce((sum, row) => sum + row.takesCents, 0);
  if (takenOut > 0 && e.bankruptcy !== undefined && e.bankruptcy.phase !== 'done')
    return rejected(refusal('bankruptcy-in-progress', { caseId: e.bankruptcy.caseId }));
  if (takenOut > 0 && takenOut > freeCash(e) + paidIn)
    return rejected(refusal('partners:takes-above-cash', { cashCents: freeCash(e) + paidIn }));
  return {
    status: 'accepted',
    event: {
      type: 'EnterprisePartnersChanged',
      shares: held(rows),
      managerAgentId: asAgentId(managerId),
      managingIds: nextManaging,
      ...(soloLimit === undefined ? {} : { soloLimit }),
      moves: rows
        .filter((row) => row.paysInCents > 0 || row.takesCents > 0)
        .map((row) => ({
          agentId: asAgentId(row.id),
          paidIn: row.paysInCents,
          takenOut: row.takesCents,
          goodsOut: {},
        })),
      profitTaken: profitIn(e, Math.max(0, takenOut - paidIn)),
    },
  };
}

/**
 * One of several holders is gone from the town: their part of the free cash and of the goods is
 * theirs (their family's), the firm goes on with the others in the proportion they had, and if they
 * ran it, whoever holds most runs it. Undefined: there is nobody else to go on with it.
 */
export function partnerGone(
  enterprise: EnterpriseState,
  id: string,
  reserved?: number,
): EnterprisePartnersChanged | undefined {
  const e = normalizeEnterpriseState(enterprise);
  if (e.status === 'closed' || isStateOwnedEnterprise(e) || !heldBySeveral(e)) return undefined;
  const share = shareOf(e, id);
  if (!(share > 0)) return undefined;
  const others = sharesOf(e).filter((one) => one.id !== id);
  const leftManaging = managingPartnersOf(e).filter((one) => one !== id);
  // A passive holder's fixed units must not change when another holder exits.
  const pool = others.filter((one) => leftManaging.includes(one.id));
  const theirs = (pool.length ? pool : others).reduce((sum, one) => sum + one.share, 0);
  const rows = others.map((one) =>
    pool.length && !leftManaging.includes(one.id)
      ? one
      : { id: one.id, share: one.share + (share * one.share) / theirs },
  );
  const managingAfter = leftManaging.length > 0 ? leftManaging : rows.map(({ id: one }) => one);
  const most = largestOf(rows.filter((one) => managingAfter.includes(one.id)));
  const takenOut = Math.floor(Math.max(0, freeCash(e) - (reserved ?? 0)) * share + 1e-6);
  const goodsOut =
    reserved !== undefined
      ? {}
      : Object.fromEntries(
          Object.entries(e.inventory)
            .map(([good, units]) => [good, Math.floor(units * share + 1e-6)] as const)
            .filter(([, units]) => units > 0),
        );
  const moved = takenOut > 0 || Object.keys(goodsOut).length > 0;
  return {
    type: 'EnterprisePartnersChanged',
    shares: held(rows),
    managerAgentId: String(e.ownerAgentId) === id ? asAgentId(most.id) : e.ownerAgentId,
    managingIds: managingAfter,
    ...(e.soloLimit === undefined ? {} : { soloLimit: e.soloLimit }),
    moves: moved ? [{ agentId: asAgentId(id), paidIn: 0, takenOut, goodsOut }] : [],
    profitTaken: Math.floor(profitIn(e, Math.round(e.balance)) * share),
  };
}

/**
 * Whoever held a firm alone is gone and people work there: it goes on as it stands, with its cash,
 * goods, staff and debts, with these holders in equal shares; the first of them runs it.
 */
export function firmInherited(heirIds: readonly string[]): EnterprisePartnersChanged {
  return {
    type: 'EnterprisePartnersChanged',
    shares: Object.fromEntries(heirIds.map((id) => [id, 1 / heirIds.length])),
    managerAgentId: asAgentId(heirIds[0]!),
    managingIds: heirIds,
    moves: [],
    profitTaken: 0,
  };
}

/** Rebuilds what the change says: who holds it, who runs it, what went in and out. */
export function applyPartnersChanged(
  e: EnterpriseState,
  event: EnterprisePartnersChanged,
): EnterpriseState {
  const inventory: Record<string, number> = { ...e.inventory };
  let balance = e.balance;
  for (const { paidIn, takenOut, goodsOut } of event.moves) {
    balance += paidIn - takenOut;
    for (const [good, units] of Object.entries(goodsOut)) {
      const left = (inventory[good] ?? 0) - units;
      if (left < 0) throw new Error(`enterprise inventory cannot become negative for ${good}`);
      if (left === 0) delete inventory[good];
      else inventory[good] = left;
    }
  }
  if (balance < 0) throw new Error('enterprise-partners-take-more-than-there-is');
  const { soloLimit: _before, ...rest } = e;
  void _before;
  return normalizeEnterpriseState({
    ...rest,
    balance,
    inventory,
    ownerAgentId: event.managerAgentId,
    ownershipShares: event.shares,
    managingIds: event.managingIds,
    ...(event.soloLimit === undefined ? {} : { soloLimit: event.soloLimit }),
    retainedEarnings: (e.retainedEarnings ?? 0) - event.profitTaken,
    ...(event.profitTaken === 0
      ? {}
      : { cumulativeHanded: (e.cumulativeHanded ?? 0) - event.profitTaken }),
  });
}

/** Everybody who holds a share or runs it: the people its affairs are the affairs of. */
export const insidersOf = (e: Held): readonly string[] => [
  ...new Set([String(e.ownerAgentId), ...holdersOf(e)]),
];
