/**
 * The `certificates` table: public bond/share (later policy) offerings, open resale asks, the
 * buyer's own holdings on each, the issuer's money, debts (in due order), wage arrears and firm
 * profit/loss, and the last few actual trades. Facts only: no valuation, no ranking, no advice.
 */
import { unlistedUnitsOf, type Certificate } from '@aivilization/agreements';
import {
  managingPartnersOf,
  percentOf,
  sharesOf,
  unpaidEarnedCents,
} from '@aivilization/enterprise';
import { portQuote } from '@aivilization/economy';
import { firmResults, parseEnterprisePartyId, TOWN_PARTY } from '@aivilization/world';
import { outsidePortOf } from '../../outside';
import { partyIdsFor } from '../../agreements/agreementPolicy';
import { centsToYuan, formatTownTime, residentNameOf } from '../selfHeal';
import { type AiQueryArgs, type AiQueryInput, dayMsOf } from './shared';

export function queryCertificates(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId, manifest } = input;
  const { world } = state;
  const ag = state.agreements;
  const now = world.clock.now;
  const dayMs = dayMsOf(input.policies);
  const c = ag?.certificates;
  const mine = partyIdsFor(state, actorId);

  const partyName = (partyId: string): string => {
    if (partyId === TOWN_PARTY) return '镇库（镇上公家）';
    const firmId = parseEnterprisePartyId(partyId);
    if (firmId !== undefined) return `${world.enterprises[firmId]?.name ?? firmId}（${partyId}）`;
    return world.agents[partyId] !== undefined ? residentNameOf(state, partyId, manifest) : partyId;
  };

  const openMoneyDebts = (debtorId: string) =>
    (ag?.openObligations ?? [])
      .map((id) => ag!.obligations[id]!)
      .filter(
        (o) =>
          o.debtorId === debtorId &&
          o.content.kind === 'money' &&
          (o.status === 'open' || o.status === 'defaulted'),
      )
      .sort((a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id, 'en'));

  const firmBlock = (enterpriseId: string) => {
    const firm = world.enterprises[enterpriseId];
    if (firm === undefined) return {};
    const port = outsidePortOf(state, manifest);
    const results =
      firm.status === 'active'
        ? firmResults(world, firm, (good) =>
            port === undefined ? undefined : portQuote(port, good, 'import', now)?.unitPrice,
          )
        : undefined;
    const wageOwed = Object.values(firm.earnedPayroll?.claims ?? {}).reduce(
      (sum, claim) => sum + unpaidEarnedCents(claim),
      0,
    );
    return {
      firmName: firm.name,
      firmStatus: firm.status,
      firmCashYuan: centsToYuan(firm.balance),
      ...(results === undefined
        ? {}
        : { recentProfitYuan: centsToYuan(results.profitCents), profitDays: results.days }),
      profitSoFarYuan: centsToYuan(Math.round(firm.retainedEarnings ?? 0)),
      dividendsPaidYuan: centsToYuan(firm.cumulativeDividends ?? 0),
      wageArrearsYuan: centsToYuan(wageOwed),
      owners: sharesOf(firm).map(({ id, share }) => ({
        id,
        name: residentNameOf(state, id, manifest),
        sharePercent: percentOf(share),
        ...(firm.managingIds === undefined
          ? {}
          : { managing: managingPartnersOf(firm).includes(id) }),
      })),
    };
  };

  const lockedFor = (s: Certificate): number => {
    if (s.depositCents <= 0) return 0;
    if (s.kind === 'bond') {
      const owed = (ag?.openObligations ?? [])
        .map((id) => ag!.obligations[id]!)
        .filter(
          (o) =>
            o.source.kind === 'certificate' &&
            o.source.id === s.id &&
            (o.status === 'open' || o.status === 'defaulted') &&
            o.content.kind === 'money',
        )
        .reduce((sum, o) => sum + (o.content.kind === 'money' ? o.content.amountCents : 0), 0);
      return Math.round((s.depositCents * owed) / s.repayCents!);
    }
    if (s.kind === 'policy' && s.coverUntil !== undefined && s.coverUntil > now)
      return s.depositCents * s.unitsSold;
    return 0;
  };

  const row = (s: Certificate) => {
    const bondsMine = (ag?.obligations !== undefined ? Object.values(ag.obligations) : []).filter(
      (o) =>
        s.kind === 'bond' &&
        o.source.kind === 'certificate' &&
        o.source.id === s.id &&
        (o.status === 'open' || o.status === 'defaulted') &&
        mine.includes(o.creditorId),
    );
    const lotsMine = s.lots.filter((lot) => mine.includes(lot.holderId));
    const yourUnits =
      s.kind === 'bond' ? bondsMine.length : lotsMine.reduce((sum, lot) => sum + lot.units, 0);
    const debts = openMoneyDebts(s.issuerId);
    const debtTotal = debts.reduce(
      (sum, o) => sum + (o.content.kind === 'money' ? o.content.amountCents : 0),
      0,
    );
    const issuerEnterpriseId = s.enterpriseId ?? parseEnterprisePartyId(s.issuerId) ?? undefined;
    return {
      id: s.id,
      kind: s.kind,
      issuerId: s.issuerId,
      issuerName: partyName(s.issuerId),
      text: s.text,
      ...(s.purpose === undefined ? {} : { purpose: s.purpose }),
      priceYuan: centsToYuan(s.priceCents),
      unitsTotal: s.unitsTotal,
      unitsSold: s.unitsSold,
      leftToBuy:
        s.status === 'open' && s.offerUntil > now ? Math.max(0, s.unitsTotal - s.unitsSold) : 0,
      offerUntil: formatTownTime(s.offerUntil, dayMs),
      status: s.status,
      depositPerUnitYuan: centsToYuan(s.depositCents),
      collateralLockedYuan: centsToYuan(lockedFor(s)),
      ...(s.kind === 'bond'
        ? {
            repayPerUnitYuan: centsToYuan(s.repayCents!),
            interestPerUnitYuan: centsToYuan(s.repayCents! - s.priceCents),
            dueAt: formatTownTime(s.dueAt!, dayMs),
          }
        : {}),
      ...(s.kind === 'share'
        ? {
            enterpriseId: s.enterpriseId,
            sharePercentPerUnit: percentOf(s.shareBps! / 10_000),
            totalOfferedPercent: percentOf((s.shareBps! * s.unitsTotal) / 10_000),
          }
        : {}),
      ...(s.kind === 'policy'
        ? {
            coverFor: s.coverFor,
            coverLabel:
              s.coverFor === 'fire'
                ? '火灾房屋损失'
                : s.coverFor === 'injury'
                  ? '工伤受伤'
                  : s.coverFor === 'illness'
                    ? '看病诊费'
                    : '货物损坏',
            payoutPerUnitYuan: centsToYuan(s.payoutCents!),
            coverUntil: formatTownTime(s.coverUntil!, dayMs),
          }
        : {}),
      issuerFacts: {
        cashYuan:
          s.issuerId === TOWN_PARTY
            ? centsToYuan(world.treasury ?? 0)
            : centsToYuan(
                world.enterprises[parseEnterprisePartyId(s.issuerId) ?? '']?.balance ??
                  world.agents[s.issuerId]?.balance ??
                  0,
              ),
        openDebtTotalYuan: centsToYuan(debtTotal),
        openDebtCount: debts.length,
        debtsByDueDate: debts.slice(0, 6).map((o) => ({
          ref: o.id,
          dueAt: formatTownTime(o.dueAt, dayMs),
          amountYuan: centsToYuan(o.content.kind === 'money' ? o.content.amountCents : 0),
          status: o.status,
          ...(s.dueAt === undefined ? {} : { dueBeforeOrWithThisBond: o.dueAt <= s.dueAt }),
        })),
        ...(issuerEnterpriseId === undefined ? {} : firmBlock(issuerEnterpriseId)),
      },
      yourUnits,
      ...(s.kind === 'bond' && bondsMine.length > 0
        ? { yourUnitRefs: bondsMine.map((o) => o.id) }
        : {}),
      ...(s.kind !== 'bond' && lotsMine.length > 0
        ? {
            yourLots: lotsMine.map((lot) => ({
              lotId: lot.id,
              units: lot.units,
              since: formatTownTime(lot.since, dayMs),
              lossesClaimed: lot.claimed?.length ?? 0,
            })),
          }
        : {}),
      recentTrades: [...s.trades]
        .slice(-5)
        .reverse()
        .map((t) => ({
          at: formatTownTime(t.at, dayMs),
          unitPriceYuan: centsToYuan(t.unitPriceCents),
          units: t.units,
          kind: t.kind,
        })),
    };
  };

  const filterText = (s: Certificate) => {
    if (args.filter === undefined) return true;
    const f = args.filter;
    return (
      s.id === f ||
      s.issuerId === f ||
      s.kind === f ||
      s.text.includes(f) ||
      (s.enterpriseId !== undefined &&
        (s.enterpriseId === f || (world.enterprises[s.enterpriseId]?.name ?? '').includes(f)))
    );
  };

  const seriesRows = Object.values(c?.series ?? {})
    .filter((s) => {
      if (!filterText(s)) return false;
      if (args.scope === 'open')
        return s.status === 'open' && s.offerUntil > now && s.unitsSold < s.unitsTotal;
      if (args.scope === 'mine') {
        const held = unlistedUnitsOf(ag!, s, actorId) > 0 || mine.includes(s.issuerId);
        const listed = Object.values(c?.asks ?? {}).some(
          (a) => a.seriesId === s.id && a.status === 'open' && mine.includes(a.sellerId),
        );
        return held || listed;
      }
      return true;
    })
    .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id, 'en'))
    .map(row);

  const openAsks = Object.values(c?.asks ?? {})
    .filter((a) => {
      if (a.status !== 'open') return false;
      if (args.scope === 'mine' && !mine.includes(a.sellerId)) return false;
      const s = c!.series[a.seriesId]!;
      return args.filter === undefined || a.id === args.filter || filterText(s);
    })
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id, 'en'))
    .map((a) => ({
      askId: a.id,
      seriesId: a.seriesId,
      kind: c!.series[a.seriesId]!.kind,
      sellerId: a.sellerId,
      sellerName: partyName(a.sellerId),
      units: a.units,
      unitPriceYuan: centsToYuan(a.unitPriceCents),
      listedAt: formatTownTime(a.createdAt, dayMs),
    }));

  return {
    topic: 'certificates',
    asOf: formatTownTime(now, dayMs),
    series: seriesRows,
    openAsks,
  };
}
