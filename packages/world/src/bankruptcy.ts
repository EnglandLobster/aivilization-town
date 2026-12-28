/**
 * World projection appliers for firm bankruptcy (`firm-bankruptcy-v1`): bankruptcy case records
 * live on the enterprise (`EnterpriseState.bankruptcy`) and fold from committed world events.
 * Liquidation closes the firm's payroll claims with their exact paid amounts (remainder written
 * off in the books, not left as arrears), closes the enterprise through the enterprise domain
 * applier, releases staff jobs and takes its offers off the market.
 */
import { FIRM_BANKRUPTCY_VERSION, type FirmBankruptcy } from '@aivilization/enterprise';
import { applyEnterpriseDomainEvent } from '@aivilization/enterprise';
import { registerWorldEventApplier } from './applierRegistry';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { cowSet } from './projectionDraft';

export type EnterpriseBankruptcyChangedPayload = {
  readonly version: typeof FIRM_BANKRUPTCY_VERSION;
  readonly enterpriseId: string;
  readonly bankruptcy: FirmBankruptcy;
  readonly notice?: 'opened' | 'restructured';
};

export type EnterpriseLiquidatedPayload = {
  readonly version: typeof FIRM_BANKRUPTCY_VERSION;
  readonly enterpriseId: string;
  readonly closedAt: number;
  readonly bankruptcy: FirmBankruptcy;
  readonly wagePaidByClaimId: Readonly<Record<string, number>>;
};

function applyBankruptcyChanged(
  w: WorldProjection,
  p: EnterpriseBankruptcyChangedPayload,
): WorldProjection {
  const firm = w.enterprises[p.enterpriseId];
  if (firm === undefined || p.version !== FIRM_BANKRUPTCY_VERSION)
    throw new Error('bankruptcy-event-firm-missing');
  if (
    firm.bankruptcy !== undefined &&
    firm.bankruptcy.phase !== 'done' &&
    firm.bankruptcy.caseId !== p.bankruptcy.caseId
  )
    throw new Error('bankruptcy-case-id-changed');
  const updated = { ...firm, bankruptcy: structuredClone(p.bankruptcy) };
  return {
    ...w,
    enterprises: cowSet('enterprises', w.enterprises, p.enterpriseId, updated),
  };
}

function applyEnterpriseLiquidated(
  w: WorldProjection,
  p: EnterpriseLiquidatedPayload,
): WorldProjection {
  const firm = w.enterprises[p.enterpriseId];
  if (
    firm === undefined ||
    (firm.status !== 'active' && firm.status !== 'closed') ||
    p.version !== FIRM_BANKRUPTCY_VERSION ||
    p.bankruptcy.phase !== 'done' ||
    p.bankruptcy.outcome !== 'liquidated' ||
    p.bankruptcy.liquidation === undefined
  )
    throw new Error('enterprise-liquidation-precondition');
  const employeeIds = [...firm.employeeAgentIds];
  const payroll = firm.earnedPayroll;
  let paidExtraTotal = 0;
  let withPayroll = {
    ...firm,
    sectorTaxArrearsCents: 0,
    bankruptcy: structuredClone(p.bankruptcy),
  };
  if (payroll !== undefined) {
    const claims: Record<string, (typeof payroll.claims)[string]> = {};
    for (const [id, claim] of Object.entries(payroll.claims)) {
      const extraPaid = Math.max(0, Math.floor(p.wagePaidByClaimId[id] ?? 0));
      const paidCents = claim.paidCents + extraPaid;
      const oldWritten = claim.writtenOffCents ?? 0;
      if (paidCents > claim.earnedCents || paidCents + oldWritten > claim.earnedCents)
        throw new Error('liquidation-wage-overpaid');
      const leftUnpaid = claim.earnedCents - paidCents - oldWritten;
      const writtenOffCents = oldWritten + leftUnpaid;
      paidExtraTotal += extraPaid;
      const { writtenOffCents: _old, ...rest } = claim;
      void _old;
      const nextClaim = {
        ...rest,
        paidCents,
        status: 'ended' as const,
        ...(writtenOffCents > 0 ? { writtenOffCents } : {}),
      };
      const changed =
        extraPaid > 0 ||
        leftUnpaid > 0 ||
        claim.status !== 'ended' ||
        writtenOffCents !== oldWritten;
      claims[id] = (
        changed ? { ...nextClaim, revision: claim.revision + 1 } : nextClaim
      ) as (typeof payroll.claims)[string];
    }
    withPayroll = {
      ...withPayroll,
      earnedPayroll: { ...payroll, claims },
      wageArrears: 0,
      cumulativeWages: (firm.cumulativeWages ?? 0) + paidExtraTotal,
    };
  }
  const closed =
    withPayroll.status === 'closed'
      ? withPayroll
      : applyEnterpriseDomainEvent(withPayroll, {
          type: 'EnterpriseClosed',
          closedAt: p.closedAt,
        });
  let next: WorldProjection = {
    ...w,
    enterprises: cowSet('enterprises', w.enterprises, p.enterpriseId, closed),
  };
  for (const workerId of employeeIds) {
    const agent = next.agents[workerId];
    if (agent !== undefined && agent.job !== null)
      next = {
        ...next,
        agents: cowSet('agents', next.agents, workerId, { ...agent, job: null }),
      };
  }
  const offers = next.residentCommerce?.offers;
  if (offers !== undefined) {
    const nextOffers: Record<string, (typeof offers)[string]> = { ...offers };
    let changedOffers = false;
    for (const [offerId, offer] of Object.entries(offers)) {
      if (offer.sellerAccount?.id === p.enterpriseId && offer.active) {
        nextOffers[offerId] = { ...offer, active: false };
        changedOffers = true;
      }
    }
    if (changedOffers && next.residentCommerce !== undefined)
      next = {
        ...next,
        residentCommerce: { ...next.residentCommerce, offers: nextOffers },
      };
  }
  const labor = next.residentLabor;
  if (labor?.process !== undefined) {
    const dropSessions = new Set(
      Object.values(labor.process.sessions)
        .filter((session) => session.enterpriseId === p.enterpriseId && session.status === 'active')
        .map((session) => session.id),
    );
    if (dropSessions.size > 0) {
      const sessions = Object.fromEntries(
        Object.entries(labor.process.sessions).filter(([id]) => !dropSessions.has(id)),
      );
      const activeByActor = Object.fromEntries(
        Object.entries(labor.process.activeByActor).filter(
          ([, sessionId]) => !dropSessions.has(sessionId),
        ),
      );
      next = {
        ...next,
        residentLabor: {
          ...labor,
          process: { ...labor.process, sessions, activeByActor },
        },
      };
    }
  }
  if (next.socialInsurance?.firmArrearsCents[p.enterpriseId]) {
    const firmArrearsCents = { ...next.socialInsurance.firmArrearsCents };
    delete firmArrearsCents[p.enterpriseId];
    next = { ...next, socialInsurance: { ...next.socialInsurance, firmArrearsCents } };
  }
  return next;
}

export function applyBankruptcyWorldEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type === 'EnterpriseBankruptcyChanged')
    return applyBankruptcyChanged(projection, event.payload);
  if (event.type === 'EnterpriseLiquidated')
    return applyEnterpriseLiquidated(projection, event.payload);
  return undefined;
}

registerWorldEventApplier(applyBankruptcyWorldEvent);
