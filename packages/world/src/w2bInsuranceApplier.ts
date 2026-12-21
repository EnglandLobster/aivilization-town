/**
 * The W2b insurance family (Track I1, RFC W2b §4 D7).
 *
 * The applier moves exactly the boundary flow the event carries: a premium leaves a domestic
 * account for the outside port and lowers `moneySupply`; a claim enters from the port and raises
 * it. A domestic account is an agent, an enterprise or the public treasury; an id the applier
 * cannot place is refused rather than silently skipped, so the money supply can never disagree
 * with the committed flow.
 */
import type { InsuranceBopFlow } from './w2bEvents';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';

type SignedFlow = { readonly flow: InsuranceBopFlow; readonly sign: -1 | 1 };

function readFlow(flow: InsuranceBopFlow): InsuranceBopFlow {
  if (flow.category !== 'insurance-premium' && flow.category !== 'insurance-claim')
    throw new Error(`invalid-insurance-bop-flow:category:${String(flow.category)}`);
  if (!Number.isFinite(flow.amount) || flow.amount < 0)
    throw new Error('invalid-insurance-bop-flow:amount');
  return flow;
}

function treasuryId(accountId: string): string | undefined {
  if (accountId === 'treasury' || accountId === 'public-treasury') return accountId;
  if (accountId.startsWith('treasury:')) return accountId;
  return undefined;
}

function creditOrDebit(
  projection: WorldProjection,
  accountId: string,
  amount: number,
  direction: 'credit' | 'debit',
): WorldProjection {
  const signed = direction === 'credit' ? amount : -amount;
  if (treasuryId(accountId) !== undefined) {
    const balance = (projection.treasury ?? 0) + signed;
    if (balance < 0) throw new Error(`insurance-treasury-negative:${accountId}`);
    return { ...projection, treasury: balance };
  }
  const [prefix, ...rest] = accountId.split(':');
  const bare = rest.join(':');
  const agentId =
    prefix === 'agent' ? bare : projection.agents[accountId] === undefined ? undefined : accountId;
  if (agentId !== undefined) {
    const agent = projection.agents[agentId];
    if (agent === undefined) throw new Error(`insurance-unknown-agent:${agentId}`);
    const balance = agent.balance + signed;
    if (balance < 0) throw new Error(`insurance-agent-negative:${agentId}`);
    return {
      ...projection,
      agents: { ...projection.agents, [agentId]: { ...agent, balance } },
    };
  }
  const enterpriseId =
    prefix === 'enterprise'
      ? bare
      : projection.enterprises[accountId] === undefined
        ? undefined
        : accountId;
  if (enterpriseId !== undefined) {
    const enterprise = projection.enterprises[enterpriseId];
    if (enterprise === undefined) throw new Error(`insurance-unknown-enterprise:${enterpriseId}`);
    const balance = enterprise.balance + signed;
    if (balance < 0) throw new Error(`insurance-enterprise-negative:${enterpriseId}`);
    return {
      ...projection,
      enterprises: {
        ...projection.enterprises,
        [enterpriseId]: { ...enterprise, balance },
      },
    };
  }
  throw new Error(`insurance-unsupported-account:${accountId}`);
}

function applyFlow(projection: WorldProjection, signed: SignedFlow): WorldProjection {
  const flow = signed.flow;
  const domesticId = signed.sign === -1 ? flow.fromId : flow.toId;
  const outsideId = signed.sign === -1 ? flow.toId : flow.fromId;
  if (!outsideId.startsWith('outside:'))
    throw new Error(`insurance-flow-not-boundary:${outsideId}`);
  const moved = creditOrDebit(
    projection,
    domesticId,
    flow.amount,
    signed.sign === -1 ? 'debit' : 'credit',
  );
  return { ...moved, moneySupply: moved.moneySupply + signed.sign * flow.amount };
}

export function applyW2bInsuranceEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type === 'InsurancePolicyIssued') {
    const payload = event.payload;
    const flow = readFlow(payload.bopFlow);
    if (flow.category !== 'insurance-premium')
      throw new Error('invalid-insurance-policy:flow-category');
    if (payload.premium !== flow.amount) throw new Error('invalid-insurance-policy:premium');
    return applyFlow(projection, { flow, sign: -1 });
  }
  if (event.type === 'InsuranceClaimSettled') {
    const payload = event.payload;
    const flow = readFlow(payload.bopFlow);
    if (flow.category !== 'insurance-claim')
      throw new Error('invalid-insurance-claim:flow-category');
    if (payload.amount !== flow.amount) throw new Error('invalid-insurance-claim:amount');
    if (flow.claimId === undefined) throw new Error('invalid-insurance-claim:flow-claim');
    return applyFlow(projection, { flow, sign: 1 });
  }
  // A refusal moved no money and is an honest fact of its own; it owns no projection state.
  if (event.type === 'InsuranceClaimRefused') return projection;
  return undefined;
}

registerWorldEventApplier(applyW2bInsuranceEvent);
