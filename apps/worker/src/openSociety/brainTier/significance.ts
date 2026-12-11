/**
 * Significant events (RFC W4 §4, the closed set frozen in `w4BrainTerms.ts`).
 *
 * `significantEventsOf` reads one commit: the committed state the commit starts from and the
 * effects it carries. It is a pure function of the journal (the same commit replayed from genesis
 * yields the same hits), so the operator ledger's history can be recomputed and compared (AC6).
 * Health below the threshold is a state predicate instead (`healthBelowThreshold`): the tier
 * function reads it on the committed state directly.
 *
 * A hit never changes what anyone may do. It only feeds the tier function (A for the window, no C
 * for the quiet days) and, for a tier-C resident, brings the next wake forward (AC5).
 */
import type { OpenAgentBrainTiersPolicy } from '@aivilization/agent-runtime';
import {
  readW4BankingState,
  w3PropertyStateOf,
  type W4SignificantEventKind,
} from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyState } from '../types';

export type SignificantHit = {
  readonly residentId: string;
  readonly event: W4SignificantEventKind;
};

type Loose = Readonly<Record<string, unknown>>;
const isRecord = (value: unknown): value is Loose =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const residentOf = (value: unknown): string | undefined =>
  isRecord(value) && value['kind'] === 'resident' ? str(value['id']) : undefined;

/** The resident who manages an enterprise: an explicit resident controller, else the owner. */
export function enterpriseControllerId(
  state: OpenSocietyState,
  enterpriseId: string,
): string | undefined {
  const enterprise = state.world.enterprises[enterpriseId] as unknown;
  if (!isRecord(enterprise)) return undefined;
  const control = enterprise['control'];
  const explicit = isRecord(control) ? residentOf(control['controller']) : undefined;
  return explicit ?? str(enterprise['ownerAgentId']);
}

/** Health below the policy's threshold: a state predicate, read on committed state. */
export function healthBelowThreshold(
  state: OpenSocietyState,
  residentId: string,
  policy: OpenAgentBrainTiersPolicy,
): boolean {
  const health = state.world.agents[residentId]?.physiology?.health;
  return typeof health === 'number' && health < policy.healthThreshold;
}

/**
 * Every significant event one commit carries, by resident, in detection order and without
 * duplicates. `before` is the committed state the commit starts from; residents who are not
 * residents of the town (an enterprise, the outside, a migrant) are left out.
 */
export function significantEventsOf(input: {
  readonly before: OpenSocietyState;
  readonly effects: OpenSocietyEffects;
  readonly policy: OpenAgentBrainTiersPolicy;
}): SignificantHit[] {
  const { before, effects, policy } = input;
  const hits: SignificantHit[] = [];
  const seen = new Set<string>();
  const hit = (residentId: string | undefined, event: W4SignificantEventKind) => {
    if (residentId === undefined || before.residents[residentId] === undefined) return;
    const key = `${residentId}|${event}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push({ residentId, event });
  };
  const ownerOrController = (id: string | undefined, event: W4SignificantEventKind) => {
    if (id === undefined) return;
    if (before.residents[id] !== undefined) hit(id, event);
    else hit(enterpriseControllerId(before, id), event);
  };
  const cashOf = (id: string): number => before.world.agents[id]?.balance ?? 0;
  const largeTrade = (id: string | undefined, amount: number | undefined) => {
    if (id === undefined || amount === undefined) return;
    const cash = cashOf(id);
    if (Math.abs(amount) * 10_000 >= policy.largeTradeShareBps * Math.max(cash, 0))
      if (Math.abs(amount) > 0) hit(id, 'large-trade');
  };

  // Named messages, offers and summons: what asks this resident in particular for an answer.
  for (const e of effects.informationEvents ?? [])
    if (e.type === 'MessageSent') hit(e.message.recipientId, 'named-message-offer-or-summons');
  for (const e of effects.collaborationEvents ?? [])
    if (e.type === 'ProposalChanged' && e.proposal.status === 'open') {
      const earlier = before.collaboration?.proposals[e.proposal.id];
      if (earlier?.termsRevision === e.proposal.termsRevision) continue;
      for (const id of e.proposal.participants)
        if (e.proposal.consents[id] !== true) hit(id, 'named-message-offer-or-summons');
    }
  for (const e of effects.communicationEvents ?? [])
    if (
      e.type === 'GroupInvitationChanged' &&
      e.invitation.kind === 'invite' &&
      e.invitation.status === 'pending' &&
      before.communication?.invitations[e.invitation.id] === undefined
    )
      hit(e.invitation.residentId, 'named-message-offer-or-summons');

  for (const event of effects.worldEvents ?? []) {
    const p = event.payload as unknown as Loose;
    switch (event.type) {
      case 'ResidentCourtCommitted': {
        const inner = isRecord(p['event']) ? p['event'] : undefined;
        if (inner?.['type'] === 'CourtCaseFiled' && isRecord(inner['case']))
          hit(str(inner['case']['respondentId']), 'named-message-offer-or-summons');
        break;
      }
      case 'ResidentCommerceCommitted':
        for (const c of Array.isArray(p['events']) ? (p['events'] as unknown[]) : []) {
          if (!isRecord(c)) continue;
          if (c['type'] === 'OrderChanged' && isRecord(c['order'])) {
            const order = c['order'];
            const status = str(order['status']);
            if (status === 'settled' || status === 'completed') {
              const total = num(order['total']) ?? num(order['price']);
              largeTrade(str(order['buyerId']), total);
              largeTrade(str(order['sellerId']), total);
            } else if (status !== 'cancelled' && status !== 'refunded') {
              const earlier = before.world.residentCommerce?.orders?.[str(order['id']) ?? ''];
              if (earlier === undefined)
                hit(str(order['sellerId']), 'named-message-offer-or-summons');
            }
          } else if (
            c['type'] === 'PaymentRequestChanged' &&
            isRecord(c['request']) &&
            c['request']['closed'] !== true &&
            before.world.residentCommerce?.requests[str(c['request']['id']) ?? ''] === undefined
          )
            for (const id of Array.isArray(c['request']['payers'])
              ? (c['request']['payers'] as unknown[])
              : [])
              hit(str(id), 'named-message-offer-or-summons');
        }
        break;
      case 'TradeExecuted':
        largeTrade(str(p['agentId']), num(p['currencyQuantity']));
        break;
      // Insolvency of the resident or of an entity the resident controls.
      case 'InsolvencyAccepted':
        if (isRecord(p['record']))
          ownerOrController(str(p['record']['debtorId']), 'own-insolvency-accepted');
        break;
      case 'EnterpriseInsolvencyStarted':
      case 'EnterpriseBankruptcyDeclared':
        ownerOrController(str(p['enterpriseId']), 'own-insolvency-accepted');
        break;
      case 'EnterpriseEmployeeLeft':
      case 'EnterpriseEmployeeLaidOff':
        hit(str(p['agentId']), 'employment-ended');
        break;
      // Public life: a seat whose election is decided, a candidacy, a notice about the person.
      case 'PublicOfficesSettled': {
        const settlement = isRecord(p['settlement']) ? p['settlement'] : undefined;
        for (const election of Array.isArray(settlement?.['elections'])
          ? (settlement['elections'] as unknown[])
          : []) {
          if (!isRecord(election)) continue;
          hit(str(election['winnerId']), 'notice-concerning-self');
          for (const row of Array.isArray(election['tally'])
            ? (election['tally'] as unknown[])
            : [])
            if (isRecord(row)) hit(str(row['candidateId']), 'election-opened');
        }
        for (const vacated of Array.isArray(settlement?.['vacated'])
          ? (settlement['vacated'] as unknown[])
          : [])
          if (isRecord(vacated)) hit(str(vacated['holderId']), 'notice-concerning-self');
        for (const seated of Array.isArray(settlement?.['seated'])
          ? (settlement['seated'] as unknown[])
          : [])
          if (isRecord(seated)) hit(str(seated['residentId']), 'notice-concerning-self');
        break;
      }
      case 'ResidentPublicGovernanceCommitted':
        for (const g of Array.isArray(p['events']) ? (p['events'] as unknown[]) : []) {
          if (!isRecord(g)) continue;
          if (g['type'] === 'PublicOfficeCandidacyChanged' && g['candidacy'] !== null)
            hit(str(g['actorId']), 'became-candidate');
          if (g['type'] === 'PublicOfficerRemoved')
            hit(str(g['holderId']), 'notice-concerning-self');
        }
        break;
      case 'LossRecorded':
        if (isRecord(p['loss']))
          ownerOrController(str(p['loss']['subjectId']), 'own-property-loss');
        break;
      case 'MortgageDefaulted': {
        const mortgage = mortgageBorrower(before, str(p['mortgageId']));
        ownerOrController(mortgage, 'own-mortgage-default');
        break;
      }
      case 'LoanDefaulted':
        hit(str(p['borrowerAgentId']), 'own-mortgage-default');
        break;
      // W4 block Ⅰ/Ⅱ facts (payload shapes frozen in Wave 0).
      case 'BankPaymentRefused':
        ownerOrController(str(p['holderId']), 'deposit-bank-refused-or-in-resolution');
        break;
      case 'BankResolutionFiled':
        // Every depositor of the bank as it stood before the filing (W4.F depositor reading).
        for (const holderId of depositorsOf(
          before,
          isRecord(p['resolution']) ? str(p['resolution']['bankId']) : undefined,
        ))
          ownerOrController(holderId, 'deposit-bank-refused-or-in-resolution');
        break;
      case 'BankDepositsAssumed':
        for (const account of Array.isArray(p['accounts']) ? (p['accounts'] as unknown[]) : [])
          if (isRecord(account))
            ownerOrController(str(account['holderId']), 'deposit-bank-refused-or-in-resolution');
        break;
      case 'TaxArrearsRecorded':
        ownerOrController(str(p['taxpayerId']), 'own-tax-arrears');
        break;
      default:
        break;
    }
  }
  return hits;
}

/** The holders of a commercial bank's demand and term deposits, in a stable order. */
function depositorsOf(state: OpenSocietyState, bankId: string | undefined): readonly string[] {
  if (bankId === undefined) return [];
  const ledger = readW4BankingState(state.world)?.banks[bankId]?.ledger;
  if (ledger === undefined) return [];
  const holders = new Set<string>();
  for (const account of Object.values(ledger.deposits))
    if (account.balanceCents > 0) holders.add(account.holderId);
  for (const term of Object.values(ledger.termDeposits))
    if (term.principalCents > 0) holders.add(term.holderId);
  return [...holders].sort();
}

/**
 * The borrower of a W3 mortgage: the world's property sidecar keeps the ledger (`terms.borrowerId`,
 * W4.F correction); older states that kept a W3 family copy are still read as a fallback.
 */
function mortgageBorrower(state: OpenSocietyState, mortgageId: string | undefined) {
  if (mortgageId === undefined) return undefined;
  const record = w3PropertyStateOf(state.world).mortgages?.mortgages[mortgageId];
  if (record !== undefined) return record.terms.borrowerId;
  const families = state.w3?.families as Readonly<Record<string, unknown>> | undefined;
  for (const family of Object.values(families ?? {})) {
    if (!isRecord(family)) continue;
    const mortgages = family['mortgages'];
    if (!isRecord(mortgages)) continue;
    const mortgage = mortgages[mortgageId];
    if (isRecord(mortgage)) return str(mortgage['borrowerId']);
  }
  return undefined;
}
