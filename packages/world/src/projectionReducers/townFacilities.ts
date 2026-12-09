import { effectiveController, sameController } from '@aivilization/authority';
import { cowSet } from '../projectionDraft';
import {
  calculateCirculatingMoneyDelta,
  createMoneyTransfer,
  economicAccount,
} from '@aivilization/economy';
import { applyEnterpriseDomainEvent } from '@aivilization/enterprise';
import { premisesUseCharge, TOWN_FACILITIES_POLICY } from '@aivilization/premises';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';

/** Applies a posted-price payment after checking it is the price the building posted. */
export function applyTownFacilitiesProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'PremisesFacilityUsePaid') return undefined;
  const p = e.payload,
    b = w.premises?.buildings[p.buildingId],
    user = w.agents[p.userId];
  if (
    p.policyVersion !== TOWN_FACILITIES_POLICY.version ||
    !w.premises?.townFacilities ||
    !b ||
    !user ||
    b.locationId !== p.locationId ||
    user.locationId !== p.locationId ||
    p.station === 'workstations' ||
    b.blueprint.fixtures[p.station] <= 0 ||
    !sameController(effectiveController(b), p.payee) ||
    p.payee.kind === 'collective' ||
    p.pricePerHour !== b.access.usePricePerHour ||
    p.amount <= 0 ||
    p.amount !== premisesUseCharge(b, p.userId, p.durationSeconds) ||
    user.balance < p.amount
  )
    throw Error('invalid-facility-use-payment');
  const expected = createMoneyTransfer({
    transactionId: p.transaction.transactionId,
    reason: 'premises-facility-use',
    from: economicAccount('agent', p.userId),
    to: economicAccount(
      p.payee.kind === 'resident' ? 'agent' : p.payee.kind === 'public' ? 'treasury' : 'enterprise',
      p.payee.kind === 'public' ? 'public-treasury' : p.payee.id,
    ),
    amount: p.amount,
  });
  if (
    p.transaction.transactionId !== expected.transactionId ||
    p.transaction.reason !== expected.reason ||
    p.transaction.entries.length !== expected.entries.length ||
    p.transaction.entries.some(
      (x, i) =>
        x.amount !== expected.entries[i]!.amount ||
        x.account.accountId !== expected.entries[i]!.account.accountId ||
        x.account.sector !== expected.entries[i]!.account.sector,
    )
  )
    throw Error('facility-use-payment-proof-mismatch');
  const agents = cowSet('agents', w.agents, p.userId, {
    ...user,
    balance: user.balance - p.amount,
  });
  let { enterprises, treasury } = w;
  if (p.payee.kind === 'resident') {
    const payee = agents[p.payee.id];
    if (!payee || p.enterprise) throw Error('facility-use-payee-missing');
    agents[p.payee.id] = { ...payee, balance: payee.balance + p.amount };
  } else if (p.payee.kind === 'enterprise') {
    const enterprise = w.enterprises[p.payee.id];
    if (
      !enterprise ||
      p.enterprise?.type !== 'EnterpriseServiceSaleRecorded' ||
      p.enterprise.amount !== p.amount
    )
      throw Error('facility-use-payee-missing');
    enterprises = cowSet(
      'enterprises',
      w.enterprises,
      p.payee.id,
      applyEnterpriseDomainEvent(enterprise, p.enterprise),
    );
  } else {
    if (treasury === undefined || p.enterprise) throw Error('facility-use-payee-missing');
    treasury += p.amount;
  }
  return {
    ...w,
    agents,
    enterprises,
    ...(treasury === undefined ? {} : { treasury }),
    moneySupply: w.moneySupply + calculateCirculatingMoneyDelta(p.transaction),
  };
}
