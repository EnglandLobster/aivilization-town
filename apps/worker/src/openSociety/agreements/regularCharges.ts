/**
 * What is paid again and again without anybody's hand in it: rents and other payments of an
 * agreement, water and electricity, the trade tax, a bank loan, a pension. One reading of all of
 * them: what stretch of time a payment is for, how often it comes, when the next one is, and how it
 * ends. Who pays or gets one reads it with the payment (`toldResults.ts`), and all of theirs in one
 * list before any has fallen due (`query_table(topic="ledger")`).
 */
import type { Agreement, AgreementsState, Obligation } from '@aivilization/agreements';
import {
  enterprisePartyId,
  isPiped,
  meteredUnitPriceNow,
  parseEnterprisePartyId,
  sectorTaxScheduleOf,
  stateOwnedSupplierForCarrier,
  TOWN_PARTY,
  utilityNetworkLedgerOf,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { RENT_A_PLACE } from '../housing/rentingCatalog';
import { shopRentNow, townShopLeases } from '../housing/townLeases';
import { householdPayerOf } from '../fiscal/cadences';
import { residentIdentity } from '../residentIdentity';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { remittanceText } from '../ledger/ledger';
import { timeText } from '../units/humanUnits';
import { partyIdsFor } from './agreementPolicy';

const DAY_MS = 86_400_000;
const MONTH_MS = 30 * DAY_MS;

/** One payment among others like it. */
export type Recurring = {
  /** The time it is for, where it is for a time. */
  readonly covers?: { readonly from: number; readonly to: number };
  readonly everyMs: number;
  /** Absent: this was the last. */
  readonly nextAt?: number;
};

/** The dates one side of an agreement pays the other, deposits left out, in order. */
function payDates({ legs, decidedAt }: Agreement, from: string, to: string): readonly number[] {
  return legs
    .flatMap((leg) =>
      leg.kind === 'pay' && leg.from === from && leg.to === to && leg.deposit === undefined
        ? Array.from(
            { length: leg.repeat?.count ?? 1 },
            (_, i) => (leg.due ?? decidedAt ?? 0) + i * (leg.repeat?.everyMs ?? 0),
          )
        : [],
    )
    .sort((a, b) => a - b);
}

/** What an agreed payment is one of; undefined: it is paid once. */
export function recurringOf(
  state: AgreementsState | undefined,
  { source, debtorId, creditorId, dueAt }: Obligation,
): Recurring | undefined {
  const agreement = source.kind === 'agreement' ? state?.agreements[source.id] : undefined;
  if (agreement === undefined) return undefined;
  const dates = payDates(agreement, debtorId, creditorId);
  // A shop of the town's is let on when its lease ends, and the rent goes on (`townLeases.ts`).
  const goesOn = agreement.templateId === 'rent' && agreement.proposerId === TOWN_PARTY;
  if (dates.length < 2 && !goesOn) return undefined;
  const inForce = agreement.status === 'accepted';
  const later = dates.find((at) => at > dueAt);
  const written = goesOn
    ? MONTH_MS
    : agreement.legs.flatMap((leg) => {
        const everyMs =
          leg.kind === 'act' && leg.operation === RENT_A_PLACE
            ? (leg.payload as { readonly everyMs?: number }).everyMs
            : leg.kind === 'pay' && leg.from === debtorId
              ? leg.repeat?.everyMs
              : undefined;
        return everyMs === undefined ? [] : [everyMs];
      })[0];
  const everyMs = written ?? (later === undefined ? dueAt - dates.at(-2)! : later - dueAt);
  if (!(everyMs > 0)) return undefined;
  const nextAt = !inForce ? undefined : (later ?? (goesOn ? dueAt + everyMs : undefined));
  return {
    everyMs,
    ...(agreement.templateId === 'rent' ? { covers: { from: dueAt, to: dueAt + everyMs } } : {}),
    ...(nextAt === undefined ? {} : { nextAt }),
  };
}

export const utilityPeriodMs = (w: WorldProjection): number =>
  (utilityNetworkLedgerOf(w)?.law.periodDays ?? 30) * DAY_MS;

const meteredText = (w: WorldProjection, carrier: string): string => {
  const cents = meteredUnitPriceNow(w, carrier);
  return `按表上用了多少收${cents === undefined ? '' : `，现在每份 ${cents / 100} 元`}`;
};

/** What a station's new price means for the meters it supplies; undefined for any other good. */
export function meterPriceNote(
  w: WorldProjection,
  enterpriseId: string,
  commodity: string,
): string | undefined {
  if (stateOwnedSupplierForCarrier(w, commodity)?.enterpriseId !== enterpriseId) return undefined;
  if (!isPiped(w, commodity)) return undefined;
  const everyMs = utilityPeriodMs(w);
  const nextAt = (Math.floor(w.clock.now / everyMs) + 1) * everyMs;
  return `各家${commodity}表也按这个价收：下次 ${timeText(nextAt, DAY_MS)} 结账，这一期用的都按结账时的价`;
}

/** What a payment of the clock's own is one of. */
export function recurringEvent(w: WorldProjection, event: WorldEvent): Recurring | undefined {
  const past = (at: number, everyMs: number): Recurring => ({
    covers: { from: at - everyMs, to: at },
    everyMs,
    nextAt: at + everyMs,
  });
  const at = event.occurredAt;
  switch (event.type) {
    case 'NetworkUsageBilled':
      return past(at, utilityPeriodMs(w));
    case 'SectorTaxCharged':
      return past(event.payload.at, MONTH_MS);
    case 'DefinitionTransferPosted':
      return event.payload.kind === 'remittance'
        ? { everyMs: MONTH_MS, nextAt: event.payload.at + MONTH_MS }
        : undefined;
    case 'LoanInstallmentCollected':
      return {
        everyMs: DAY_MS,
        ...(event.payload.status === 'active' ? { nextAt: event.payload.settledAt + DAY_MS } : {}),
      };
    default:
      return undefined;
  }
}

/** "，算的是第 5 天 09:00 到第 35 天 09:00；每 30 天一次，下次第 35 天 09:00". */
export function recurringText(one: Recurring | undefined, day: number): string {
  if (one === undefined) return '';
  const { covers, everyMs, nextAt } = one;
  const often = Math.round((everyMs / day) * 100) / 100;
  return `${covers === undefined ? '' : `，算的是 ${timeText(covers.from, day)} 到 ${timeText(covers.to, day)}`}；每 ${often} 天一次，${nextAt === undefined ? '这是最后一次' : `下次 ${timeText(nextAt, day)}`}`;
}

const GIVE_BACK =
  '随时可退：propose_agreement(template="end", to_person="镇上", text="<为什么>")，铺子当场交还';

/** Something somebody pays or gets regularly, before it falls due again. */
export type RegularPayment = {
  readonly what: string;
  /** Whose account it goes out of or into: themselves, or a firm of theirs. */
  readonly accountId: string;
  readonly direction: 'out' | 'in';
  /** Absent: it goes by use, or by sales. */
  readonly amountCents?: number;
  readonly basis?: string;
  readonly everyDays: number;
  readonly nextAt: number;
  readonly ref?: string;
  readonly ends?: string;
};

export function regularPayments(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
): readonly RegularPayment[] {
  const { world, agreements } = state;
  const { now } = world.clock;
  const displayOf = (id: string) => residentIdentity(state, manifest, id)?.displayName ?? id;
  const mine = partyIdsFor(state, actorId).filter((id) => id !== TOWN_PARTY);
  const out: RegularPayment[] = [];
  for (const id of agreements?.openObligations ?? []) {
    const one = agreements!.obligations[id]!;
    if (one.status !== 'open' || one.dueAt <= now) continue;
    const owes = mine.includes(one.debtorId);
    if (one.content.kind === 'wages' && (owes || mine.includes(one.creditorId))) {
      const { enterpriseId, everyMs, until } = one.content;
      out.push({
        what: owes ? `${displayOf(one.creditorId)}的工钱` : '工钱',
        accountId: owes ? enterprisePartyId(enterpriseId) : actorId,
        direction: owes ? 'out' : 'in',
        basis: '干完活就付，发薪日补齐还没付的',
        everyDays: Math.round((everyMs / DAY_MS) * 100) / 100,
        nextAt: one.dueAt,
        ref: one.source.id,
        ends: `合同到 ${timeText(until, DAY_MS)}`,
      });
      continue;
    }
    if (one.content.kind !== 'money') continue;
    const term = recurringOf(agreements, one);
    if (term === undefined || (!owes && !mine.includes(one.creditorId))) continue;
    const { templateId, id: ref } = agreements!.agreements[one.source.id]!;
    out.push({
      what: templateId === 'rent' ? '租金' : '约定的付款',
      accountId: owes ? one.debtorId : one.creditorId,
      direction: owes ? 'out' : 'in',
      amountCents: one.content.amountCents,
      everyDays: Math.round((term.everyMs / DAY_MS) * 100) / 100,
      nextAt: one.dueAt,
      ref,
      ends:
        templateId === 'rent'
          ? one.creditorId === TOWN_PARTY
            ? GIVE_BACK
            : `不租了：propose_agreement(template="end", to_person="${owes ? one.creditorId : one.debtorId}", text="<为什么>")，对方签了才算`
          : '付完约定的次数为止',
    });
  }
  // Nothing more is due under it, and it goes on when it ends, at what the shop goes for then.
  for (const { agreement, right, enterpriseId, placeId } of townShopLeases(state)) {
    const accountId = enterprisePartyId(enterpriseId);
    if (!mine.includes(accountId) || out.some(({ ref }) => ref === agreement.id)) continue;
    if (townShopLeases(state).some((one) => one.placeId === placeId && one.right.from >= right.to))
      continue;
    const rentCents = shopRentNow(world, manifest.townDefinition, placeId);
    out.push({
      what: '租金',
      accountId,
      direction: 'out',
      ...(rentCents === undefined ? {} : { amountCents: rentCents }),
      basis: '这份租约到期，按当时行情续；现在行情是这个数',
      everyDays: 30,
      nextAt: right.to,
      ref: agreement.id,
      ends: GIVE_BACK,
    });
  }
  const following = (everyMs: number) => (Math.floor(now / everyMs) + 1) * everyMs;
  const definition = manifest.townDefinition;
  const firms = mine.flatMap((id) => {
    const firm = world.enterprises[parseEnterprisePartyId(id) ?? ''];
    return firm === undefined ? [] : [firm];
  });
  const network = utilityNetworkLedgerOf(world);
  const everyMs = utilityPeriodMs(world);
  for (const { accountId, customerKind, activeAt, carrier } of Object.values(
    network?.connections ?? {},
  )) {
    if (activeAt === undefined || definition === undefined) continue;
    const firm = firms.find(({ enterpriseId }) => enterpriseId === accountId);
    const theirs =
      firm !== undefined ||
      (customerKind === 'household' &&
        householdPayerOf(world, state, definition, accountId) === actorId);
    if (theirs)
      out.push({
        what: `${carrier}费`,
        accountId: firm === undefined ? actorId : enterprisePartyId(firm.enterpriseId),
        direction: 'out',
        basis: meteredText(world, carrier),
        everyDays: everyMs / DAY_MS,
        nextAt: following(everyMs),
      });
  }
  const seed = definition?.w2?.sectorTax ?? definition?.w1?.sectorTax;
  if (seed !== undefined)
    for (const { industryTag, enterpriseId, status } of firms) {
      const line = sectorTaxScheduleOf(world, seed).items.find(
        (item) => item.industryTag === industryTag,
      );
      if (status !== 'active' || line === undefined || line.rate <= 0) continue;
      out.push({
        what: '行业税',
        accountId: enterprisePartyId(enterpriseId),
        direction: 'out',
        basis: `30 天营业额超过 ${(line.threshold ?? 0) / 100} 元的部分收百分之 ${Math.round(line.rate * 1000) / 10}`,
        everyDays: 30,
        nextAt: following(MONTH_MS),
      });
    }
  for (const loan of Object.values(world.bank?.loans ?? {}))
    if (loan.status === 'active' && String(loan.borrowerAgentId) === actorId)
      out.push({
        what: '银行贷款',
        accountId: actorId,
        direction: 'out',
        basis: `欠的本金摊到剩下的 ${loan.termDays} 天，加当天利息`,
        everyDays: 1,
        nextAt: following(DAY_MS),
        ref: String(loan.loanId),
        ends: '还清为止',
      });
  for (const rule of definition?.w1?.transfers?.rules ?? [])
    if (rule.kind === 'remittance' && rule.recipientResidentId === actorId)
      out.push({
        what: remittanceText(rule.sender),
        accountId: actorId,
        direction: 'in',
        amountCents: rule.fixedAmount ?? 0,
        everyDays: 30,
        nextAt: following(MONTH_MS),
      });
  const retired = state.lifeCourse?.retirements[actorId];
  if (retired !== undefined && retired.pensionElsewhere !== true)
    out.push({
      what: '养老金',
      accountId: actorId,
      direction: 'in',
      everyDays: 30,
      nextAt: retired.retiredAt + (Math.floor((now - retired.retiredAt) / MONTH_MS) + 1) * MONTH_MS,
    });
  return out.sort((a, b) => a.nextAt - b.nextAt);
}
