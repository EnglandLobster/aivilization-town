/**
 * Transferable certificates (`certificates-v1`): bonds, passive shares and insurance policies as
 * series of one transferable promise. Pure decisions and small pure helpers over `AgreementsState`;
 * money moves in the caller's settlement event in the same commit as these agreement events.
 *
 * A bond unit is one money `Obligation` (`source.kind: 'certificate'`), so its maturity pays whoever
 * holds it then (`creditorId`), and an unpaid maturity after grace is the ordinary default fact.
 * Share and policy units are `lots` on the series; share fractions live on the firm's own ledger.
 * Policy payouts are money obligations of the series once a committed loss fact triggers them.
 */
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  type AgreementEvent,
  type AgreementsState,
  type Certificate,
  type CertificateAsk,
  type CertificateKind,
  type CertificateLot,
  type CoverKind,
  type Obligation,
  type VerifiableLoss,
} from './model';

export type CertDecision<T = object> =
  | ({ readonly ok: true } & T)
  | { readonly ok: false; readonly reason: RefusalReason };

const refuse = (reason: RefusalReason): { ok: false; reason: RefusalReason } => ({
  ok: false,
  reason,
});

export const MAX_CERTIFICATE_UNITS = 100;
export const MAX_CERTIFICATE_SHARE_BPS = 5_000;
export const MAX_SERIES_TRADES = 8;
const MAX_LOSS_FACTS = 500;

const COVER_KINDS: readonly CoverKind[] = ['fire', 'injury', 'illness', 'goods'];
const isPositiveInt = (n: number | undefined): n is number =>
  n !== undefined && Number.isSafeInteger(n) && n > 0;
const isNonNegativeInt = (n: number | undefined): n is number =>
  n !== undefined && Number.isSafeInteger(n) && n >= 0;

export function nextCertificateId(c: AgreementsState['certificates']): string {
  const series = c?.series ?? {};
  let n = Object.keys(series).length + 1;
  while (series[`K${n}`] !== undefined) n += 1;
  return `K${n}`;
}

export function nextCertificateAskId(c: AgreementsState['certificates']): string {
  const asks = c?.asks ?? {};
  let n = Object.keys(asks).length + 1;
  while (asks[`T${n}`] !== undefined) n += 1;
  return `T${n}`;
}

/** Every money obligation created for this series (bond units, or policy claim payouts), by id. */
export function seriesObligationsOf(state: AgreementsState, seriesId: string): Obligation[] {
  return Object.values(state.obligations)
    .filter(
      (o) =>
        o.source.kind === 'certificate' && o.source.id === seriesId && o.content.kind === 'money',
    )
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
}

/** Open or defaulted money obligations of a bond series (units still owed). */
export function openSeriesObligations(state: AgreementsState, seriesId: string): Obligation[] {
  return seriesObligationsOf(state, seriesId).filter(
    (o) => o.status === 'open' || o.status === 'defaulted',
  );
}

export function lockedAskObligationIds(c: AgreementsState['certificates']): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const ask of Object.values(c?.asks ?? {}))
    if (ask.status === 'open') for (const id of ask.obligationIds) ids.add(id);
  return ids;
}

/** Units of `series` held by `holderId` that are not already listed in an open resale ask. */
export function unlistedUnitsOf(
  state: AgreementsState,
  series: Certificate,
  holderId: string,
): number {
  if (series.kind === 'bond') {
    const locked = lockedAskObligationIds(state.certificates);
    return seriesObligationsOf(state, series.id).filter(
      (o) => o.status === 'open' && o.creditorId === holderId && !locked.has(o.id),
    ).length;
  }
  return series.lots.reduce((sum, lot) => (lot.holderId === holderId ? sum + lot.units : sum), 0);
}

/**
 * Cash collateral locked on `issuerId`'s account right now: a derived reserve (money never leaves
 * the issuer's account until paid), so locking moves nothing and releases itself once repaid or
 * expired. `issuerFreeCashCents` in decisions is the issuer's balance minus every other series'
 * reserve, so two series never promise the same cash as their collateral.
 */
export function reservedCollateralCents(
  state: AgreementsState,
  issuerId: string,
  at: number,
  exceptSeriesId?: string,
): number {
  let total = 0;
  for (const s of Object.values(state.certificates?.series ?? {})) {
    if (s.issuerId !== issuerId || s.status !== 'open' || s.depositCents <= 0) continue;
    if (exceptSeriesId !== undefined && s.id === exceptSeriesId) continue;
    if (s.kind === 'bond') {
      const owed = openSeriesObligations(state, s.id).reduce(
        (sum, o) => sum + (o.content.kind === 'money' ? o.content.amountCents : 0),
        0,
      );
      total += Math.round((s.depositCents * owed) / s.repayCents!);
    } else if (s.kind === 'policy' && s.coverUntil !== undefined && s.coverUntil >= at) {
      total += s.depositCents * s.unitsSold;
    }
  }
  return total;
}

export type IssueCertificateInput = {
  readonly state: AgreementsState;
  readonly at: number;
  readonly id: string;
  readonly issuerId: string;
  readonly kind: CertificateKind;
  readonly text: string;
  readonly priceCents: number;
  readonly unitsTotal: number;
  readonly offerUntil: number;
  readonly depositCents: number;
  readonly repayCents?: number;
  readonly dueAt?: number;
  readonly enterpriseId?: string;
  readonly shareBps?: number;
  readonly coverFor?: CoverKind;
  readonly payoutCents?: number;
  readonly coverUntil?: number;
  readonly purpose?: string;
  readonly billId?: string;
};

export function issueCertificate(
  input: IssueCertificateInput,
): CertDecision<{ certificate: Certificate; events: AgreementEvent[] }> {
  const { state, at, kind } = input;
  if (state.certificates?.series[input.id] !== undefined) return refuse('agreement:id-taken');
  if (typeof input.text !== 'string' || input.text.trim().length === 0 || input.text.length > 400)
    return refuse(refusal('cert:bad-terms', { field: 'text' }));
  if (!isPositiveInt(input.priceCents))
    return refuse(refusal('cert:bad-terms', { field: 'amount_yuan' }));
  if (!isPositiveInt(input.unitsTotal) || input.unitsTotal > MAX_CERTIFICATE_UNITS)
    return refuse(refusal('cert:bad-terms', { field: 'quantity' }));
  if (!Number.isSafeInteger(input.offerUntil) || input.offerUntil <= at)
    return refuse(refusal('cert:bad-terms', { field: 'expires_time' }));
  if (!isNonNegativeInt(input.depositCents))
    return refuse(refusal('cert:bad-terms', { field: 'deposit_yuan' }));
  if (kind === 'bond') {
    if (!isPositiveInt(input.repayCents))
      return refuse(refusal('cert:bad-terms', { field: 'repay_yuan' }));
    if (
      input.dueAt === undefined ||
      !Number.isSafeInteger(input.dueAt) ||
      input.dueAt <= input.offerUntil
    )
      return refuse(refusal('cert:bad-terms', { field: 'due_time' }));
  } else if (kind === 'share') {
    if (!isPositiveInt(input.shareBps) || input.enterpriseId === undefined)
      return refuse(refusal('cert:bad-terms', { field: 'share_percent' }));
    if (input.unitsTotal * input.shareBps > MAX_CERTIFICATE_SHARE_BPS)
      return refuse(refusal('cert:bad-terms', { field: 'share_percent' }));
  } else {
    if (input.coverFor === undefined || !COVER_KINDS.includes(input.coverFor))
      return refuse(refusal('cert:bad-terms', { field: 'cover_for' }));
    if (!isPositiveInt(input.payoutCents))
      return refuse(refusal('cert:bad-terms', { field: 'payout_yuan' }));
    if (
      input.coverUntil === undefined ||
      !Number.isSafeInteger(input.coverUntil) ||
      input.coverUntil < input.offerUntil ||
      input.coverUntil <= at
    )
      return refuse(refusal('cert:bad-terms', { field: 'until_time' }));
    if (!(input.depositCents > 0))
      return refuse(refusal('cert:bad-terms', { field: 'deposit_yuan' }));
  }
  const certificate: Certificate = {
    id: input.id,
    kind,
    issuerId: input.issuerId,
    text: input.text,
    priceCents: input.priceCents,
    unitsTotal: input.unitsTotal,
    unitsSold: 0,
    offerUntil: input.offerUntil,
    status: 'open',
    createdAt: at,
    depositCents: input.depositCents,
    ...(input.repayCents === undefined ? {} : { repayCents: input.repayCents }),
    ...(input.dueAt === undefined ? {} : { dueAt: input.dueAt }),
    ...(kind === 'share' && input.enterpriseId !== undefined
      ? { enterpriseId: input.enterpriseId }
      : {}),
    ...(input.shareBps === undefined ? {} : { shareBps: input.shareBps }),
    ...(input.coverFor === undefined ? {} : { coverFor: input.coverFor }),
    ...(input.payoutCents === undefined ? {} : { payoutCents: input.payoutCents }),
    ...(input.coverUntil === undefined ? {} : { coverUntil: input.coverUntil }),
    ...(input.purpose === undefined ? {} : { purpose: input.purpose }),
    ...(input.billId === undefined ? {} : { billId: input.billId }),
    claimCount: 0,
    lotCount: 0,
    lots: [],
    trades: [],
  };
  return {
    ok: true,
    certificate,
    events: [{ type: 'CertificateChanged', change: 'issued', certificate }],
  };
}

const appendTrade = (certificate: Certificate, trade: Certificate['trades'][number]) =>
  [...certificate.trades, trade].slice(-MAX_SERIES_TRADES);

const appendLot = (
  lots: readonly CertificateLot[],
  seriesId: string,
  seq: number,
  holderId: string,
  units: number,
  at: number,
): CertificateLot[] => [...lots, { id: `${seriesId}.l${seq}`, holderId, units, since: at }];

function takeFromLots(
  lots: readonly CertificateLot[],
  holderId: string,
  units: number,
): CertificateLot[] {
  let left = units;
  const next: CertificateLot[] = [];
  for (const lot of lots) {
    if (lot.holderId !== holderId || left <= 0) {
      next.push(lot);
      continue;
    }
    const used = Math.min(lot.units, left);
    left -= used;
    if (lot.units > used) next.push({ ...lot, units: lot.units - used });
  }
  return next;
}

export type BuyFromIssuerInput = {
  readonly state: AgreementsState;
  readonly at: number;
  readonly seriesId: string;
  readonly buyerId: string;
  readonly units: number;
  readonly maxUnitPriceCents?: number;
  readonly graceMs: number;
  /** Issuer's cash not already earmarked as collateral of other series. */
  readonly issuerFreeCashCents: number;
};

export function buyFromIssuer(
  input: BuyFromIssuerInput,
): CertDecision<{ events: AgreementEvent[]; totalCents: number; series: Certificate }> {
  const { state, at, buyerId, units } = input;
  const series = state.certificates?.series[input.seriesId];
  if (series === undefined) return refuse(refusal('cert:unknown'));
  if (series.status !== 'open' || input.at >= series.offerUntil)
    return refuse(refusal('cert:offer-closed', { offerUntil: series.offerUntil }));
  if (!isPositiveInt(units) || series.unitsSold + units > series.unitsTotal)
    return refuse(
      refusal('cert:units-short', {
        left: Math.max(0, series.unitsTotal - series.unitsSold),
        asked: units,
      }),
    );
  if (buyerId === series.issuerId) return refuse(refusal('cert:own-offer'));
  if (input.maxUnitPriceCents !== undefined && series.priceCents > input.maxUnitPriceCents)
    return refuse(
      refusal('cert:price-above-cap', {
        priceCents: series.priceCents,
        maxCents: input.maxUnitPriceCents,
      }),
    );
  if (series.kind === 'policy' && series.coverUntil !== undefined && series.coverUntil <= at)
    return refuse(refusal('cert:offer-closed', { offerUntil: series.offerUntil }));
  if (series.depositCents > 0) {
    const needCents =
      series.kind === 'bond'
        ? series.depositCents * (openSeriesObligations(state, series.id).length + units)
        : series.depositCents * (series.unitsSold + units);
    if (needCents > input.issuerFreeCashCents)
      return refuse(
        refusal('cert:collateral-short', { needCents, freeCents: input.issuerFreeCashCents }),
      );
  }
  const totalCents = series.priceCents * units;
  const events: AgreementEvent[] = [];
  if (series.kind === 'bond') {
    for (let i = 0; i < units; i += 1) {
      const obligation: Obligation = {
        id: `${series.id}.u${series.unitsSold + i + 1}`,
        source: { kind: 'certificate', id: series.id },
        debtorId: series.issuerId,
        creditorId: buyerId,
        content: { kind: 'money', amountCents: series.repayCents! },
        dueAt: series.dueAt!,
        graceUntil: series.dueAt! + input.graceMs,
        status: 'open',
        createdAt: at,
      };
      events.push({ type: 'ObligationChanged', change: 'created', obligation });
    }
    const next: Certificate = {
      ...series,
      unitsSold: series.unitsSold + units,
      trades: appendTrade(series, {
        at,
        unitPriceCents: series.priceCents,
        units,
        kind: 'issue',
      }),
    };
    events.push({ type: 'CertificateChanged', change: 'bought', certificate: next });
    return { ok: true, events, totalCents, series: next };
  }
  const next: Certificate = {
    ...series,
    unitsSold: series.unitsSold + units,
    lotCount: series.lotCount + 1,
    lots: appendLot(series.lots, series.id, series.lotCount + 1, buyerId, units, at),
    trades: appendTrade(series, {
      at,
      unitPriceCents: series.priceCents,
      units,
      kind: 'issue',
    }),
  };
  events.push({ type: 'CertificateChanged', change: 'bought', certificate: next });
  return { ok: true, events, totalCents, series: next };
}

export function listResale(input: {
  readonly state: AgreementsState;
  readonly at: number;
  readonly askId: string;
  readonly seriesId: string;
  readonly sellerId: string;
  readonly units: number;
  readonly unitPriceCents: number;
}): CertDecision<{ events: AgreementEvent[]; ask: CertificateAsk }> {
  const { state, at, sellerId, units, unitPriceCents } = input;
  const c = state.certificates;
  const series = c?.series[input.seriesId];
  if (series === undefined) return refuse(refusal('cert:unknown'));
  if (!isPositiveInt(units)) return refuse(refusal('cert:units-short', { left: 0, asked: units }));
  if (!isPositiveInt(unitPriceCents))
    return refuse(refusal('cert:bad-terms', { field: 'unit_price_yuan' }));
  if (series.kind === 'policy' && series.coverUntil !== undefined && series.coverUntil <= at)
    return refuse(refusal('cert:offer-closed', { offerUntil: series.coverUntil }));
  if (series.kind === 'bond') {
    const locked = lockedAskObligationIds(c);
    const available = seriesObligationsOf(state, series.id).filter(
      (o) => o.status === 'open' && o.creditorId === sellerId && !locked.has(o.id),
    );
    if (units > available.length)
      return refuse(refusal('cert:units-short', { left: available.length, asked: units }));
    const chosen = available.slice(0, units).map((o) => o.id);
    const ask: CertificateAsk = {
      id: input.askId,
      seriesId: series.id,
      sellerId,
      units,
      unitPriceCents,
      obligationIds: chosen,
      createdAt: at,
      status: 'open',
    };
    return { ok: true, events: [{ type: 'CertificateAskChanged', change: 'listed', ask }], ask };
  }
  const held = unlistedUnitsOf(state, series, sellerId);
  if (units > held) return refuse(refusal('cert:units-short', { left: held, asked: units }));
  const lots = takeFromLots(series.lots, sellerId, units);
  const nextSeries: Certificate = { ...series, lots };
  const ask: CertificateAsk = {
    id: input.askId,
    seriesId: series.id,
    sellerId,
    units,
    unitPriceCents,
    obligationIds: [],
    createdAt: at,
    status: 'open',
  };
  return {
    ok: true,
    events: [
      { type: 'CertificateChanged', change: 'listed', certificate: nextSeries },
      { type: 'CertificateAskChanged', change: 'listed', ask },
    ],
    ask,
  };
}

export function repriceResale(input: {
  readonly state: AgreementsState;
  readonly askId: string;
  readonly sellerId: string;
  readonly unitPriceCents: number;
}): CertDecision<{ events: AgreementEvent[] }> {
  const ask = input.state.certificates?.asks[input.askId];
  if (ask === undefined) return refuse(refusal('cert:unknown'));
  if (ask.sellerId !== input.sellerId) return refuse(refusal('cert:not-seller'));
  if (ask.status !== 'open') return refuse(refusal('cert:ask-closed'));
  if (!isPositiveInt(input.unitPriceCents))
    return refuse(refusal('cert:bad-terms', { field: 'unit_price_yuan' }));
  return {
    ok: true,
    events: [
      {
        type: 'CertificateAskChanged',
        change: 'repriced',
        ask: { ...ask, unitPriceCents: input.unitPriceCents },
      },
    ],
  };
}

export function withdrawResale(input: {
  readonly state: AgreementsState;
  readonly at: number;
  readonly askId: string;
  readonly sellerId: string;
}): CertDecision<{ events: AgreementEvent[] }> {
  const { state, at, sellerId, askId } = input;
  const ask = state.certificates?.asks[askId];
  if (ask === undefined) return refuse(refusal('cert:unknown'));
  if (ask.sellerId !== sellerId) return refuse(refusal('cert:not-seller'));
  if (ask.status !== 'open') return refuse(refusal('cert:ask-closed'));
  const series = state.certificates!.series[ask.seriesId]!;
  const closedAsk: CertificateAsk = { ...ask, status: 'withdrawn' };
  if (series.kind === 'bond')
    return {
      ok: true,
      events: [{ type: 'CertificateAskChanged', change: 'withdrawn', ask: closedAsk }],
    };
  const nextSeries: Certificate = {
    ...series,
    lotCount: series.lotCount + 1,
    lots: appendLot(series.lots, series.id, series.lotCount + 1, sellerId, ask.units, at),
  };
  return {
    ok: true,
    events: [
      { type: 'CertificateChanged', change: 'withdrawn', certificate: nextSeries },
      { type: 'CertificateAskChanged', change: 'withdrawn', ask: closedAsk },
    ],
  };
}

export function buyResale(input: {
  readonly state: AgreementsState;
  readonly at: number;
  readonly askId: string;
  readonly buyerId: string;
  readonly units: number;
  readonly maxUnitPriceCents?: number;
}): CertDecision<{
  events: AgreementEvent[];
  totalCents: number;
  sellerId: string;
  series: Certificate;
}> {
  const { state, at, buyerId, units } = input;
  const ask = state.certificates?.asks[input.askId];
  if (ask === undefined) return refuse(refusal('cert:unknown'));
  if (ask.status !== 'open') return refuse(refusal('cert:ask-closed'));
  if (ask.sellerId === buyerId) return refuse(refusal('cert:own-offer'));
  if (!isPositiveInt(units) || units > ask.units)
    return refuse(refusal('cert:units-short', { left: ask.units, asked: units }));
  if (input.maxUnitPriceCents !== undefined && ask.unitPriceCents > input.maxUnitPriceCents)
    return refuse(
      refusal('cert:price-above-cap', {
        priceCents: ask.unitPriceCents,
        maxCents: input.maxUnitPriceCents,
      }),
    );
  const series = state.certificates!.series[ask.seriesId]!;
  const totalCents = ask.unitPriceCents * units;
  const leftUnits = ask.units - units;
  let nextAsk: CertificateAsk = {
    ...ask,
    units: leftUnits,
    status: leftUnits === 0 ? 'filled' : 'open',
  };
  const events: AgreementEvent[] = [];
  if (series.kind === 'bond') {
    const movingIds = ask.obligationIds.slice(0, units);
    for (const id of movingIds) {
      const o = state.obligations[id]!;
      events.push({
        type: 'ObligationChanged',
        change: 'passed',
        fromId: ask.sellerId,
        obligation: { ...o, creditorId: buyerId },
      });
    }
    nextAsk = { ...nextAsk, obligationIds: ask.obligationIds.slice(units) };
  }
  const nextSeries: Certificate = {
    ...series,
    ...(series.kind === 'bond'
      ? {}
      : {
          lotCount: series.lotCount + 1,
          lots: appendLot(series.lots, series.id, series.lotCount + 1, buyerId, units, at),
        }),
    trades: appendTrade(series, {
      at,
      unitPriceCents: ask.unitPriceCents,
      units,
      kind: 'resale',
    }),
  };
  events.push({ type: 'CertificateChanged', change: 'resold', certificate: nextSeries });
  events.push({
    type: 'CertificateAskChanged',
    change: leftUnits === 0 ? 'filled' : 'bought',
    ask: nextAsk,
  });
  return { ok: true, events, totalCents, sellerId: ask.sellerId, series: nextSeries };
}

export function withVerifiableLosses(
  state: AgreementsState,
  facts: readonly VerifiableLoss[],
): AgreementsState {
  const c = state.certificates;
  if (c === undefined || facts.length === 0) return state;
  const seen = new Set(c.lossFacts.map((one) => one.id));
  const fresh = facts.filter((one) => !seen.has(one.id) && one.amountCents > 0);
  if (fresh.length === 0) return state;
  const all = [...c.lossFacts, ...fresh].sort(
    (a, b) => a.at - b.at || a.id.localeCompare(b.id, 'en'),
  );
  return {
    ...state,
    certificates: { ...c, lossFacts: all.slice(-MAX_LOSS_FACTS) },
  };
}

/**
 * Verifiable policy claims: for each policy lot, every committed loss of its kind that happened
 * after the holder acquired these units (`lot.since`) and within cover (`coverUntil`), for a subject
 * on the loss's ledger record, is claimed at most once per lot, and never pays past what is left of
 * the loss after all other policies' claims on the same loss. Each claim is a money obligation due
 * now (`debtorId: issuerId`, `creditorId: holderId`), so ordinary settlement pays it and ordinary
 * grace records a default when the insurer cannot pay. Pure: returns events only.
 */
export function policyClaimsDue(input: {
  readonly state: AgreementsState;
  readonly at: number;
  readonly graceMs: number;
  readonly seriesId?: string;
  readonly holderId?: string;
  readonly lotId?: string;
}): {
  readonly events: AgreementEvent[];
  readonly claimObligationIds: readonly string[];
  readonly claimedCents: number;
} {
  const c = input.state.certificates;
  if (c === undefined) return { events: [], claimObligationIds: [], claimedCents: 0 };
  const paid = { ...c.lossPaidCents };
  const losses = [...c.lossFacts].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id, 'en'));
  const seriesList = Object.values(c.series)
    .filter((s) => s.kind === 'policy' && (input.seriesId === undefined || s.id === input.seriesId))
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
  const events: AgreementEvent[] = [];
  const claimObligationIds: string[] = [];
  let claimedCents = 0;
  for (const s of seriesList) {
    if (s.coverFor === undefined || s.payoutCents === undefined || s.coverUntil === undefined)
      continue;
    let lots = s.lots;
    let claimCount = s.claimCount;
    for (const lot of s.lots) {
      if (lot.units <= 0) continue;
      if (input.holderId !== undefined && lot.holderId !== input.holderId) continue;
      if (input.lotId !== undefined && lot.id !== input.lotId) continue;
      for (const loss of losses) {
        if (loss.kind !== s.coverFor) continue;
        if (loss.at < lot.since || loss.at > s.coverUntil) continue;
        if (!loss.subjectIds.includes(lot.holderId)) continue;
        const currentLot = lots.find((l) => l.id === lot.id)!;
        if (currentLot.claimed?.includes(loss.id) === true) continue;
        const before = paid[loss.id] ?? 0;
        const leftLoss = loss.amountCents - before;
        if (leftLoss <= 0) continue;
        const amountCents = Math.min(s.payoutCents * lot.units, leftLoss);
        if (amountCents <= 0) continue;
        claimCount += 1;
        let obId = `${s.id}.c${claimCount}`;
        while (input.state.obligations[obId] !== undefined) {
          claimCount += 1;
          obId = `${s.id}.c${claimCount}`;
        }
        lots = lots.map((l) =>
          l.id === lot.id ? { ...l, claimed: [...(l.claimed ?? []), loss.id] } : l,
        );
        paid[loss.id] = before + amountCents;
        claimedCents += amountCents;
        claimObligationIds.push(obId);
        const obligation: Obligation = {
          id: obId,
          source: { kind: 'certificate', id: s.id },
          debtorId: s.issuerId,
          creditorId: lot.holderId,
          content: { kind: 'money', amountCents },
          dueAt: input.at,
          graceUntil: input.at + input.graceMs,
          status: 'open',
          createdAt: input.at,
          lossId: loss.id,
        };
        events.push({ type: 'ObligationChanged', change: 'created', obligation });
        events.push({
          type: 'CertificateClaimRecorded',
          certificate: { ...s, lots, claimCount },
          lossId: loss.id,
          totalForLossCents: before + amountCents,
        });
      }
    }
  }
  return { events, claimObligationIds, claimedCents };
}
