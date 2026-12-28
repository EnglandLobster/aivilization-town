/**
 * Orchestration of transferable certificates (`certificates-v1`): issue, primary purchase and
 * secondary resale. Domain decisions are pure (`@aivilization/agreements`); this adapter checks
 * which account and firm `actorId` acts for, moves money by one balanced settlement event, and
 * moves firm equity on the firm's own ledger (`EnterprisePartnersChanged` with no cash moves).
 */
import { isStateOwnedEnterprise, managingPartnersOf } from '@aivilization/enterprise';
import { createEventEnvelope, refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  agreementSettlementEvent,
  enterprisePartyId,
  parseEnterprisePartyId,
  type WorldEvent,
} from '@aivilization/world';
import {
  buyFromIssuer,
  buyResale,
  issueCertificate,
  listResale,
  nextCertificateAskId,
  nextCertificateId,
  policyClaimsDue,
  repriceResale,
  reservedCollateralCents,
  withdrawResale,
  type AgreementsState,
  type CoverKind,
} from '@aivilization/agreements';
import { ToolRefusal } from '../arguments';
import {
  consentGate,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from '../featureOperations';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { applyOpenSocietyEffects } from '../state';
import { yuanText } from '../units/humanUnits';
import { agreementRulesOf, townRepresentativeOf } from './agreementPolicy';
import { mergeStepEffects, performObligation, withSecurityReleases } from './settlement';

export const CERTIFICATE_FEATURE_OPERATIONS = [
  'cert.issue',
  'cert.buy',
  'cert.list',
  'cert.reprice',
  'cert.unlist',
  'cert.buy-ask',
  'cert.claim',
] as const;
export type CertificateFeatureOperation = (typeof CERTIFICATE_FEATURE_OPERATIONS)[number];

const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({ kind: 'refused', reason });
const num = (p: Readonly<Record<string, unknown>>, k: string): number => {
  const v = p[k];
  if (typeof v !== 'number' || !Number.isSafeInteger(v))
    throw new ToolRefusal(refusal('cert:bad-terms', { field: k }));
  return v;
};
const str = (p: Readonly<Record<string, unknown>>, k: string): string => {
  const v = p[k];
  if (typeof v !== 'string' || v.trim() === '')
    throw new ToolRefusal(refusal('cert:bad-terms', { field: k }));
  return v;
};
const optStr = (p: Readonly<Record<string, unknown>>, k: string): string | undefined =>
  typeof p[k] === 'string' && (p[k] as string).trim() !== '' ? (p[k] as string).trim() : undefined;

const cashOfParty = (world: OpenSocietyState['world'], partyId: string): number =>
  partyId === 'public'
    ? (world.treasury ?? 0)
    : (world.enterprises[parseEnterprisePartyId(partyId) ?? '']?.balance ??
      world.agents[partyId]?.balance ??
      0);

function issuerFreeCash(
  state: OpenSocietyState,
  issuerId: string,
  at: number,
  exceptId?: string,
): number {
  if (state.agreements === undefined) return 0;
  return Math.max(
    0,
    cashOfParty(state.world, issuerId) -
      reservedCollateralCents(state.agreements, issuerId, at, exceptId),
  );
}

/** Exact integer basis points (of 10000) for each holder, sorted keys. */
export function sharesToBps(shares: Readonly<Record<string, number>>): Record<string, number> {
  const entries = Object.entries(shares)
    .filter(([, share]) => share > 0)
    .sort(([a], [b]) => a.localeCompare(b, 'en'));
  const whole = entries.reduce((sum, [, s]) => sum + s, 0);
  if (entries.length === 0 || !(whole > 0)) return {};
  const parts = entries.map(([id, s]) => {
    const exact = (s / whole) * 10_000;
    const floor = Math.floor(exact + 1e-9);
    return { id, bps: floor, rest: exact - floor };
  });
  let left = 10_000 - parts.reduce((sum, p) => sum + p.bps, 0);
  const order = [...parts].sort((a, b) => b.rest - a.rest || a.id.localeCompare(b.id, 'en'));
  for (let i = 0; i < order.length && left > 0; i += 1, left -= 1) {
    const target = order[i]!;
    target.bps += 1;
  }
  return Object.fromEntries(parts.map(({ id, bps }) => [id, bps]));
}

export const bpsToShares = (bps: Readonly<Record<string, number>>): Record<string, number> =>
  Object.fromEntries(
    Object.entries(bps)
      .filter(([, b]) => b > 0)
      .sort(([a], [b]) => a.localeCompare(b, 'en'))
      .map(([id, b]) => [id, b / 10_000]),
  );

/** Passive units dilute managing partners only, in proportion to their stakes; none drops to 0. */
export function diluteManagingBps(
  current: Readonly<Record<string, number>>,
  managingIds: readonly string[],
  takeBps: number,
  toId?: string,
): Record<string, number> | undefined {
  const pool = managingIds.reduce((sum, id) => sum + (current[id] ?? 0), 0);
  if (!(takeBps > 0) || takeBps >= pool) return undefined;
  const exact = managingIds.map((id) => {
    const cur = current[id] ?? 0;
    const share = (takeBps * cur) / pool;
    const d = Math.floor(share);
    return { id, cur, d, rest: share - d };
  });
  let left = takeBps - exact.reduce((sum, row) => sum + row.d, 0);
  const byRest = [...exact].sort((a, b) => b.rest - a.rest || a.id.localeCompare(b.id, 'en'));
  for (let i = 0; i < byRest.length && left > 0; i += 1, left -= 1) byRest[i]!.d += 1;
  if (exact.some((row) => row.cur - row.d < 1)) return undefined;
  const next = { ...current };
  for (const { id, cur, d } of exact) next[id] = cur - d;
  if (toId !== undefined) next[toId] = (next[toId] ?? 0) + takeBps;
  return next;
}

export function shiftBps(
  current: Readonly<Record<string, number>>,
  fromId: string,
  toId: string,
  moveBps: number,
): Record<string, number> | undefined {
  const from = current[fromId] ?? 0;
  if (from < moveBps || fromId === toId) return undefined;
  return { ...current, [fromId]: from - moveBps, [toId]: (current[toId] ?? 0) + moveBps };
}

function partnersEvent(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  requestId: string,
  enterpriseId: string,
  nextShares: Readonly<Record<string, number>>,
  sequence: number,
): WorldEvent {
  const firm = state.world.enterprises[enterpriseId]!;
  return createEventEnvelope({
    id: `${requestId}:shares`,
    simulationId: manifest.simulationId,
    type: 'EnterprisePartnersChanged',
    sequence,
    occurredAt: state.world.clock.now,
    payload: {
      enterpriseId,
      shares: nextShares,
      managerAgentId: firm.ownerAgentId,
      managingIds: managingPartnersOf(firm),
      ...(firm.soloLimit === undefined ? {} : { soloLimit: firm.soloLimit }),
      moves: [],
      profitTaken: 0,
    },
  }) as unknown as WorldEvent;
}

function moneyEvent(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  requestId: string,
  ref: string,
  from: string,
  to: string,
  amountCents: number,
  sequence: number,
): WorldEvent {
  const decided = agreementSettlementEvent({
    projection: state.world,
    ref,
    reason: 'firm-payment',
    transfers: [{ from, ...(to === 'public' ? {} : { to }), amount: amountCents, what: 'claim' }],
    requestId,
    simulationId: manifest.simulationId,
    nextSequence: sequence,
  });
  if (!decided.accepted) throw new ToolRefusal(decided.reason);
  return decided.event;
}

function issueOp(context: FeatureOperationContext): FeatureOperationOutcome {
  const { state, actorId, payload } = context;
  const agreements = state.agreements;
  if (agreements === undefined) return refuse('agreements-not-enabled');
  const kind = payload['kind'];
  if (kind !== 'bond' && kind !== 'share' && kind !== 'policy')
    return refuse(refusal('cert:bad-terms', { field: 'kind' }));
  const publicTown = payload['publicTown'] === true;
  const enterpriseId = optStr(payload, 'enterpriseId');
  let issuerId = actorId;
  let purpose: string | undefined;
  let billId: string | undefined;
  if (publicTown) {
    if (kind !== 'bond') return refuse(refusal('cert:bad-terms', { field: 'publicTown' }));
    if (townRepresentativeOf(state.world) !== actorId)
      return refuse(refusal('cert:town-mayor-only'));
    billId = optStr(payload, 'billId') ?? '';
    const proposal = state.world.publicGovernance?.authority.proposals[billId];
    if (
      proposal === undefined ||
      (proposal.status !== 'approved' && proposal.status !== 'executed')
    )
      return refuse(refusal('cert:bond-needs-vote', { billId }));
    const text = str(payload, 'text');
    const payPurpose = proposal.action.kind === 'pay' ? proposal.action.purpose : undefined;
    if (!(proposal.text.includes(text) || (payPurpose !== undefined && payPurpose.includes(text))))
      return refuse(refusal('cert:purpose-not-voted'));
    if (
      proposal.action.kind === 'pay' &&
      num(payload, 'unitsTotal') * num(payload, 'priceCents') > proposal.action.amount
    )
      return refuse(refusal('cert:bad-terms', { field: 'quantity' }));
    purpose = payPurpose ?? proposal.text;
    issuerId = 'public';
  } else if (enterpriseId !== undefined) {
    const firm = state.world.enterprises[enterpriseId];
    if (firm === undefined) return refuse(refusal('enterprise-closed'));
    if (isStateOwnedEnterprise(firm)) return refuse('state-owned-enterprise-has-no-partners');
    if (!managingPartnersOf(firm).includes(actorId))
      return refuse(refusal('enterprise-owner-only'));
    issuerId = enterprisePartyId(enterpriseId);
    const others = managingPartnersOf(firm).filter((id) => id !== actorId);
    if (others.length > 0) {
      const gate = consentGate(context, 'cert.issue', others, payload);
      if (!gate.ready) return gate.outcome;
    }
  }
  const decided = issueCertificate({
    state: agreements,
    at: state.world.clock.now,
    id: nextCertificateId(agreements.certificates),
    issuerId,
    kind,
    text: str(payload, 'text'),
    priceCents: num(payload, 'priceCents'),
    unitsTotal: num(payload, 'unitsTotal'),
    offerUntil: num(payload, 'offerUntil'),
    depositCents: num(payload, 'depositCents'),
    ...(payload['repayCents'] !== undefined ? { repayCents: num(payload, 'repayCents') } : {}),
    ...(payload['dueAt'] !== undefined ? { dueAt: num(payload, 'dueAt') } : {}),
    ...(enterpriseId !== undefined ? { enterpriseId } : {}),
    ...(payload['shareBps'] !== undefined ? { shareBps: num(payload, 'shareBps') } : {}),
    ...(payload['coverFor'] !== undefined
      ? { coverFor: str(payload, 'coverFor') as CoverKind }
      : {}),
    ...(payload['payoutCents'] !== undefined ? { payoutCents: num(payload, 'payoutCents') } : {}),
    ...(payload['coverUntil'] !== undefined ? { coverUntil: num(payload, 'coverUntil') } : {}),
    ...(purpose === undefined ? {} : { purpose }),
    ...(billId === undefined ? {} : { billId }),
  });
  if (!decided.ok) return refuse(decided.reason);
  if (kind === 'share' && enterpriseId !== undefined) {
    const firm = state.world.enterprises[enterpriseId]!;
    const bps = sharesToBps(firm.ownershipShares ?? { [String(firm.ownerAgentId)]: 1 });
    const offeredBps = decided.certificate.unitsTotal * decided.certificate.shareBps!;
    if (diluteManagingBps(bps, managingPartnersOf(firm), offeredBps) === undefined)
      return refuse(
        refusal('cert:share-pool-short', {
          needBps: offeredBps,
          haveBps: managingPartnersOf(firm).reduce((s, id) => s + (bps[id] ?? 0), 0),
        }),
      );
  }
  return {
    kind: 'commit',
    capability: 'cert.issue',
    effects: { agreementEvents: decided.events },
    data: { seriesId: decided.certificate.id },
  };
}

function buyOp(context: FeatureOperationContext): FeatureOperationOutcome {
  const { state, actorId, payload, requestId, manifest } = context;
  const agreements: AgreementsState | undefined = state.agreements;
  if (agreements === undefined) return refuse('agreements-not-enabled');
  const seriesId = str(payload, 'seriesId');
  const series = agreements.certificates?.series[seriesId];
  if (series === undefined) return refuse(refusal('cert:unknown'));
  const units = num(payload, 'units');
  const maxUnitPriceCents =
    payload['maxUnitPriceCents'] === undefined ? undefined : num(payload, 'maxUnitPriceCents');
  const rules = agreementRulesOf(context.definition, context.policies);
  const at = state.world.clock.now;
  const decided = buyFromIssuer({
    state: agreements,
    at,
    seriesId,
    buyerId: actorId,
    units,
    ...(maxUnitPriceCents === undefined ? {} : { maxUnitPriceCents }),
    graceMs: rules.graceMs,
    issuerFreeCashCents: issuerFreeCash(state, series.issuerId, at, series.id),
  });
  if (!decided.ok) return refuse(decided.reason);

  let nextBps: Record<string, number> | undefined;
  if (series.kind === 'share' && series.enterpriseId !== undefined) {
    const firm = state.world.enterprises[series.enterpriseId];
    if (firm === undefined || firm.status !== 'active') return refuse(refusal('enterprise-closed'));
    if (managingPartnersOf(firm).includes(actorId)) return refuse(refusal('cert:own-offer'));
    const bps = sharesToBps(firm.ownershipShares ?? { [String(firm.ownerAgentId)]: 1 });
    const moveBps = units * series.shareBps!;
    nextBps = diluteManagingBps(bps, managingPartnersOf(firm), moveBps, actorId);
    if (nextBps === undefined)
      return refuse(
        refusal('cert:share-pool-short', {
          needBps: moveBps,
          haveBps: managingPartnersOf(firm).reduce((s, id) => s + (bps[id] ?? 0), 0),
        }),
      );
  }
  try {
    const baseSeq = state.worldSequence + 1;
    const pay = moneyEvent(
      state,
      manifest,
      requestId,
      series.id,
      actorId,
      series.issuerId,
      decided.totalCents,
      baseSeq,
    );
    const worldEvents: WorldEvent[] = [pay];
    if (series.enterpriseId !== undefined && nextBps !== undefined)
      worldEvents.push(
        partnersEvent(
          state,
          manifest,
          requestId,
          series.enterpriseId,
          bpsToShares(nextBps),
          baseSeq + worldEvents.length,
        ),
      );
    return {
      kind: 'commit',
      capability: 'cert.buy',
      effects: { agreementEvents: decided.events, worldEvents },
      data: { seriesId: series.id, units, totalCents: decided.totalCents },
    };
  } catch (error) {
    if (error instanceof ToolRefusal) return refuse(error.refused);
    throw error;
  }
}

function buyAskOp(context: FeatureOperationContext): FeatureOperationOutcome {
  const { state, actorId, payload, requestId, manifest } = context;
  const agreements = state.agreements;
  if (agreements === undefined) return refuse('agreements-not-enabled');
  const askId = str(payload, 'askId');
  const units = num(payload, 'units');
  const maxUnitPriceCents =
    payload['maxUnitPriceCents'] === undefined ? undefined : num(payload, 'maxUnitPriceCents');
  const decided = buyResale({
    state: agreements,
    at: state.world.clock.now,
    askId,
    buyerId: actorId,
    units,
    ...(maxUnitPriceCents === undefined ? {} : { maxUnitPriceCents }),
  });
  if (!decided.ok) return refuse(decided.reason);
  const ask = agreements.certificates!.asks[askId]!;
  let nextBps: Record<string, number> | undefined;
  if (decided.series.kind === 'share' && decided.series.enterpriseId !== undefined) {
    const firm = state.world.enterprises[decided.series.enterpriseId];
    if (firm === undefined || firm.status !== 'active') return refuse(refusal('enterprise-closed'));
    const bps = sharesToBps(firm.ownershipShares ?? { [String(firm.ownerAgentId)]: 1 });
    nextBps = shiftBps(bps, ask.sellerId, actorId, units * decided.series.shareBps!);
    if (nextBps === undefined)
      return refuse(refusal('cert:units-short', { left: 0, asked: units }));
  }
  try {
    const baseSeq = state.worldSequence + 1;
    const pay = moneyEvent(
      state,
      manifest,
      requestId,
      askId,
      actorId,
      decided.sellerId,
      decided.totalCents,
      baseSeq,
    );
    const worldEvents: WorldEvent[] = [pay];
    if (decided.series.enterpriseId !== undefined && nextBps !== undefined)
      worldEvents.push(
        partnersEvent(
          state,
          manifest,
          requestId,
          decided.series.enterpriseId,
          bpsToShares(nextBps),
          baseSeq + worldEvents.length,
        ),
      );
    return {
      kind: 'commit',
      capability: 'cert.buy-ask',
      effects: { agreementEvents: decided.events, worldEvents },
      data: { askId, seriesId: decided.series.id, units, totalCents: decided.totalCents },
    };
  } catch (error) {
    if (error instanceof ToolRefusal) return refuse(error.refused);
    throw error;
  }
}

const simple =
  (
    op: 'list' | 'reprice' | 'unlist',
  ): ((context: FeatureOperationContext) => FeatureOperationOutcome) =>
  (context) => {
    const { state, actorId, payload } = context;
    const agreements = state.agreements;
    if (agreements === undefined) return refuse('agreements-not-enabled');
    if (op === 'list') {
      const result = listResale({
        state: agreements,
        at: state.world.clock.now,
        askId: nextCertificateAskId(agreements.certificates),
        seriesId: str(payload, 'seriesId'),
        sellerId: actorId,
        units: num(payload, 'units'),
        unitPriceCents: num(payload, 'unitPriceCents'),
      });
      if (!result.ok) return refuse(result.reason);
      return {
        kind: 'commit',
        capability: 'cert.list',
        effects: { agreementEvents: result.events },
        data: { askId: result.ask.id, seriesId: result.ask.seriesId },
      };
    }
    const result =
      op === 'reprice'
        ? repriceResale({
            state: agreements,
            askId: str(payload, 'askId'),
            sellerId: actorId,
            unitPriceCents: num(payload, 'unitPriceCents'),
          })
        : withdrawResale({
            state: agreements,
            at: state.world.clock.now,
            askId: str(payload, 'askId'),
            sellerId: actorId,
          });
    if (!result.ok) return refuse(result.reason);
    return {
      kind: 'commit',
      capability: `cert.${op}`,
      effects: { agreementEvents: result.events },
      data: { askId: str(payload, 'askId') },
    };
  };

function claimOp(context: FeatureOperationContext): FeatureOperationOutcome {
  const { state, actorId, payload, manifest, requestId } = context;
  const agreements = state.agreements;
  if (agreements === undefined) return refuse('agreements-not-enabled');
  const ref = str(payload, 'ref');
  const c = agreements.certificates;
  const series =
    c?.series[ref] ?? Object.values(c?.series ?? {}).find((s) => s.lots.some((l) => l.id === ref));
  if (series === undefined || series.kind !== 'policy') return refuse(refusal('cert:unknown'));
  const lotId = series.id === ref ? undefined : ref;
  const myLots = series.lots.filter(
    (l) => l.holderId === actorId && l.units > 0 && (lotId === undefined || l.id === lotId),
  );
  if (myLots.length === 0) return refuse(refusal('cert:not-holder'));
  const rules = agreementRulesOf(context.definition, context.policies);
  const at = state.world.clock.now;
  const due = policyClaimsDue({
    state: agreements,
    at,
    graceMs: rules.graceMs,
    seriesId: series.id,
    holderId: actorId,
    ...(lotId === undefined ? {} : { lotId }),
  });
  if (due.claimObligationIds.length === 0) {
    const matchingKind = (c?.lossFacts ?? []).filter(
      (loss) =>
        loss.kind === series.coverFor &&
        myLots.some((lot) => loss.subjectIds.includes(lot.holderId)),
    );
    if (matchingKind.length === 0)
      return refuse(
        refusal('cert:loss-not-verifiable', {
          issuerId: series.issuerId,
          amountCents: series.payoutCents! * myLots.reduce((s, l) => s + l.units, 0),
        }),
      );
    const inWindow = matchingKind.some((loss) =>
      myLots.some((lot) => loss.at >= lot.since && loss.at <= series.coverUntil!),
    );
    return refuse(refusal(inWindow ? 'cert:already-compensated' : 'cert:loss-not-covered'));
  }
  let effects: OpenSocietyEffects = { agreementEvents: due.events };
  let running = applyOpenSocietyEffects(state, effects);
  let paidCents = 0;
  let paidCount = 0;
  const ports = {
    policies: context.policies,
    performAct: (): never => {
      throw new ToolRefusal('no-act-in-obligation');
    },
  };
  for (const id of due.claimObligationIds) {
    const obligation = running.agreements?.obligations[id];
    if (obligation === undefined || obligation.status !== 'open') continue;
    try {
      const step = performObligation({
        state: running,
        manifest,
        ports,
        obligation,
        by: 'auto',
        graceMs: rules.graceMs,
        requestId: `${requestId}:claim:${id}`,
      });
      effects = mergeStepEffects(effects, step.effects);
      running = applyOpenSocietyEffects(running, step.effects);
      if (step.paid) {
        paidCount += 1;
        if (obligation.content.kind === 'money') paidCents += obligation.content.amountCents;
      }
    } catch (error) {
      if (!(error instanceof ToolRefusal)) throw error;
    }
  }
  effects = withSecurityReleases({ state, manifest, requestId, before: effects });
  const openCount = due.claimObligationIds.length - paidCount;
  const summary = `保单 ${series.id} 理赔：为账本里查到的损失开出 ${due.claimObligationIds.length} 笔赔付，当场付清 ${paidCount} 笔（共 ${yuanText(paidCents)}）${openCount === 0 ? '' : `；另有 ${openCount} 笔承保人眼下现金不够还没付，宽限期内镇子继续自动扣，过宽限仍付不出记违约，可拿义务编号起诉`}。自己的凭证与赔付见 query_table(topic="certificates", scope="mine")`;
  return {
    kind: 'commit',
    capability: 'cert.claim',
    effects,
    data: { seriesId: series.id, summary },
  };
}

const HANDLERS: Record<
  CertificateFeatureOperation,
  (context: FeatureOperationContext) => FeatureOperationOutcome
> = {
  'cert.issue': issueOp,
  'cert.buy': buyOp,
  'cert.list': simple('list'),
  'cert.reprice': simple('reprice'),
  'cert.unlist': simple('unlist'),
  'cert.buy-ask': buyAskOp,
  'cert.claim': claimOp,
};

export function runCertificateFeatureOperation(
  operation: CertificateFeatureOperation,
  context: FeatureOperationContext,
): FeatureOperationOutcome {
  try {
    return HANDLERS[operation](context);
  } catch (error) {
    if (error instanceof ToolRefusal) return refuse(error.refused);
    throw error;
  }
}
