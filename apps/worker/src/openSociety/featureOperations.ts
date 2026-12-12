/**
 * The thirteen `feature.invoke` operations of integration batch 4 (W1 credit/land/reports and the
 * W2a directive, built stock, birth, presence, interrupt filter, utility and waste acts).
 *
 * Each operation calls the owning track's real handler over committed state and returns either a
 * refusal (a stable reason, never a silent success), a read, or the effects one ordinary commit
 * applies. Nothing here reads a clock beyond the world's own `clock.now`, draws randomness or
 * touches I/O; the runtime owns idempotence and the journal.
 *
 * Two-party acts (a sublease, a pregnancy, a licence) run only when the other party accepts: the
 * first party's call proposes an agreement (agreements-v1, gen2) whose one leg is the act, the
 * counterparty sees it in their brief and accepts it, and the acceptance performs the act through
 * the same handler. Neither party can consent for the other.
 */
import { createHash } from 'node:crypto';
import { proposeAgreement } from '@aivilization/agreements';
import { agreementRulesOf } from './agreements/agreementPolicy';
import { nextAgreementId } from './agreements/agreementIds';
import {
  createPresenceCapacityPort,
  type PresenceCapacityRequest,
  type PresenceServiceTerms,
} from '@aivilization/commerce';
import type { EmploymentAgreement } from '@aivilization/enterprise';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  EMERGENCY_CATEGORIES,
  type EmergencyCategory,
  type InterruptFilterPreferences,
} from '@aivilization/society';
import {
  builtStockLedgerOf,
  charterKernelWithCommitted,
  handleAgentIssueBilateralLoanCommand,
  handleAgentReleasePledgeCommand,
  handleAgentSignLeaseCommand,
  handleBilateralLoanRepayCommand,
  handleIssueDirectiveCommand,
  handlePresenceServiceReleaseCommand,
  handlePresenceServiceReserveCommand,
  insolvencyStayActiveFor,
  presenceProjectionOf,
  redirectToRegisteredHolder,
  utilityNetworkLedgerOf,
  wasteRemovalFact,
  wasteStockLedgerOf,
  type IssueDirectivePayload,
  type TownDefinition,
  type WorldEvent,
} from '@aivilization/world';
import { countyOpeningOfDefinition } from './countyV2Founding';
import { activePartnersOf } from './household/householdRegistry';
import { constructionComplete, landGrant } from './property/land';
import type { HouseholdRegistryState } from './household/householdTypes';
import {
  editInterruptFilterPreferences,
  interruptPreferencesOf,
} from './interrupts/interruptFilter';
import { lifeCourseV2PolicyOf } from './lifeCourseV2/policy';
import { startPregnancy } from './lifeCourseV2/service';
import { securedCreditV1PolicyOf } from './securedCreditV1';
import { ledgerStatementsFor } from './institutions/ledgerReports';
import type {
  FeatureConsent,
  OpenSocietyEffects,
  OpenSocietyManifest,
  OpenSocietyState,
} from './types';

/** The operations this module performs; the runtime dispatches the other fourteen itself. */
export const BATCH4_FEATURE_OPERATIONS = [
  'pledge.release',
  'loan.issue',
  'loan.repay',
  'lease.sign',
  'report.period',
  'directive.issue',
  'built-stock.complete',
  'birth.agree',
  'presence.reserve',
  'presence.release',
  'interrupt.preferences',
  'utility.connect',
  'waste.collect',
] as const;
export type Batch4FeatureOperation = (typeof BATCH4_FEATURE_OPERATIONS)[number];

export function isBatch4FeatureOperation(name: string): name is Batch4FeatureOperation {
  return (BATCH4_FEATURE_OPERATIONS as readonly string[]).includes(name);
}

export type FeatureOperationContext = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly definition: TownDefinition;
  readonly actorId: string;
  readonly requestId: string;
  readonly payload: Readonly<Record<string, unknown>>;
};

export type FeatureOperationOutcome =
  | { readonly kind: 'refused'; readonly reason: string }
  | { readonly kind: 'read'; readonly data: unknown }
  | {
      readonly kind: 'commit';
      readonly capability: string;
      readonly effects: OpenSocietyEffects;
      readonly data: unknown;
    };

const refuse = (reason: string): FeatureOperationOutcome => ({ kind: 'refused', reason });
const read = (data: unknown): FeatureOperationOutcome => ({ kind: 'read', data });
const commit = (
  capability: string,
  effects: OpenSocietyEffects,
  data: unknown,
): FeatureOperationOutcome => ({ kind: 'commit', capability, effects, data });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Canonical digest of the exact terms two parties consent to (key order does not matter). */
function termsDigest(value: unknown): string {
  const canonical = (input: unknown): unknown =>
    Array.isArray(input)
      ? input.map(canonical)
      : isRecord(input)
        ? Object.fromEntries(
            Object.keys(input)
              .sort()
              .map((key) => [key, canonical(input[key])]),
          )
        : input;
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex')
    .slice(0, 32);
}

/** Envelopes for one commit's world events, numbered after the committed sequence. */
export function envelopes(
  context: FeatureOperationContext,
  facts: readonly { readonly type: string; readonly payload: unknown }[],
): WorldEvent[] {
  return facts.map(
    (fact, index) =>
      createEventEnvelope({
        id: `${context.requestId}:${fact.type}:${index}`,
        simulationId: context.manifest.simulationId,
        commandId: context.requestId,
        type: fact.type,
        occurredAt: context.state.world.clock.now,
        sequence: context.state.worldSequence + 1 + index,
        payload: fact.payload,
      }) as unknown as WorldEvent,
  );
}

/** Renumbers handler-built events after the committed sequence, keeping their content. */
export function sequenced(
  context: FeatureOperationContext,
  events: readonly WorldEvent[],
): WorldEvent[] {
  return events.map((event, index) => ({
    ...event,
    sequence: context.state.worldSequence + 1 + index,
  }));
}

/**
 * agreements-v1: the agreement whose acceptance is performing an institution's two-party act right
 * now (set by the settlement port around the act's own handler; everything here is synchronous).
 */
let agreedAct:
  | {
      readonly agreementId: string;
      readonly operation: string;
      readonly proposerId: string;
      readonly counterpartyId: string;
    }
  | undefined;

/**
 * The act port's runner (`agreements/actPort.ts` registers it on load): runs an operation as an
 * accepted agreement's act. The gate uses it to try a proposal before making it, so an offer that
 * could not be carried out now is refused with the institution's own reason instead of proposed.
 */
let agreedActRunner:
  | ((input: {
      readonly context: FeatureOperationContext;
      readonly operation: string;
      readonly counterpartyId: string;
    }) => FeatureOperationOutcome)
  | undefined;
export function registerAgreedActRunner(runner: NonNullable<typeof agreedActRunner>): void {
  agreedActRunner = runner;
}

/** Runs `perform` as the accepted agreement's act: its consent gate is open for exactly this act. */
export function withAgreedAct<T>(act: NonNullable<typeof agreedAct>, perform: () => T): T {
  const previous = agreedAct;
  agreedAct = act;
  try {
    return perform();
  } finally {
    agreedAct = previous;
  }
}

/** A short human line for an act leg: the operation and its arguments as the proposer wrote them. */
function actSummary(operation: string, payload: Readonly<Record<string, unknown>>): string {
  const args = JSON.stringify(payload);
  return `${operation} ${args.length > 300 ? `${args.slice(0, 299)}…` : args}`;
}

/**
 * The consent gate of a two-party act (gen2, agreements-v1). The first party's call does not
 * perform the act: it proposes an agreement whose one leg is this act with these arguments,
 * addressed to the counterparty, who sees it in their brief and answers with one `respond`.
 * Acceptance performs the act through this same handler, as its proposer; that is the only way
 * the gate opens. A town without agreements cannot perform two-party acts (generation 1's
 * byte-identical consent records are gone; gen-1 towns run at tag `society-gen1`).
 */
export function consentGate(
  context: FeatureOperationContext,
  operation: string,
  counterpartyId: string,
  terms: unknown,
):
  | { readonly ready: true; readonly own: FeatureConsent; readonly other: FeatureConsent }
  | { readonly ready: false; readonly outcome: FeatureOperationOutcome } {
  const digest = termsDigest(terms);
  const at = context.state.world.clock.now;
  const consent = (actorId: string, other: string): FeatureConsent => ({
    key: `${operation}:${digest}:${actorId}`,
    operation,
    actorId,
    counterpartyId: other,
    termsDigest: digest,
    at,
  });
  if (
    agreedAct !== undefined &&
    agreedAct.operation === operation &&
    agreedAct.proposerId === context.actorId &&
    agreedAct.counterpartyId === counterpartyId
  )
    return {
      ready: true,
      own: consent(context.actorId, counterpartyId),
      other: consent(counterpartyId, context.actorId),
    };
  const agreements = context.state.agreements;
  if (agreements === undefined)
    return { ready: false, outcome: refuse(`${operation}:needs-agreements`) };
  if (counterpartyId === context.actorId)
    return { ready: false, outcome: refuse(`${operation}:with-yourself`) };
  // Try the act as if accepted now: what could not be carried out is refused, not offered.
  const trial = agreedActRunner?.({ context, operation, counterpartyId });
  if (trial?.kind === 'refused') return { ready: false, outcome: trial };
  const summary = actSummary(operation, context.payload);
  const decided = proposeAgreement({
    state: agreements,
    rules: agreementRulesOf(context.definition, {}),
    id: nextAgreementId(agreements),
    at,
    proposerId: context.actorId,
    counterpartyId,
    text:
      typeof context.payload['note'] === 'string' && context.payload['note'].trim() !== ''
        ? context.payload['note']
        : summary,
    legs: [{ kind: 'act', by: context.actorId, operation, payload: context.payload, summary }],
  });
  if (!decided.ok) return { ready: false, outcome: refuse(decided.reason) };
  return {
    ready: false,
    outcome: commit(
      `feature.${operation}.propose`,
      { agreementEvents: decided.events },
      {
        status: 'proposed',
        agreement: decided.agreement.id,
        counterpartyId,
        note: 'They see it as an agreement in their brief; it is done when they accept.',
      },
    ),
  };
}

// --- W1: secured credit and land -------------------------------------------------------------

function pledgeRelease(context: FeatureOperationContext): FeatureOperationOutcome {
  const w1 = context.state.w1;
  if (w1 === undefined) return refuse('w1-not-enabled');
  const pledgeId = context.payload['pledgeId'];
  if (!isName(pledgeId)) return refuse('pledge:pledgeId');
  const pledge = w1.pledges.pledges[pledgeId];
  if (pledge === undefined) return refuse(`pledge:unknown:${pledgeId}`);
  // The lien protects the lender, so the lender may give it up; the debtor may only withdraw a
  // lien no contract relies on yet (a bound lien ends with its contract, never by hand).
  const bound = (w1.pledges.bindings ?? {})[pledgeId] !== undefined;
  const reason =
    pledge.lenderId === context.actorId
      ? ('manual' as const)
      : pledge.debtorId === context.actorId && !bound
        ? ('cancelled' as const)
        : undefined;
  if (reason === undefined) return refuse('pledge:release-not-authorized');
  const at = context.state.world.clock.now;
  const result = handleAgentReleasePledgeCommand({ ledger: w1.pledges, pledgeId, at, reason });
  if (!result.accepted) return refuse(result.reason);
  const events = envelopes(
    context,
    result.events.flatMap((event) =>
      event.type === 'PledgeReleased'
        ? [
            {
              type: 'PledgeReleased',
              payload: {
                pledgeId: event.pledge.pledgeId,
                assetId: event.pledge.assetId,
                assetKind: event.pledge.assetKind,
                debtorId: event.pledge.debtorId,
                lenderId: event.pledge.lenderId,
                value: event.pledge.value,
                at: event.pledge.registeredAt,
                releasedAt: event.at,
                reason: event.reason,
              },
            },
          ]
        : [],
    ),
  );
  return commit('feature.pledge-release', { worldEvents: events }, { pledgeId, reason });
}

function loanIssue(context: FeatureOperationContext): FeatureOperationOutcome {
  const w1 = context.state.w1;
  if (w1 === undefined) return refuse('w1-not-enabled');
  const policy = securedCreditV1PolicyOf(context.definition);
  if (policy === undefined) return refuse('feature-not-defined');
  const contract = context.payload['contract'];
  const due = context.payload['due'];
  if (!isRecord(contract) || !isRecord(due)) return refuse('bilateral-loan:shape');
  const lenderId = contract['lenderId'];
  const borrowerId = contract['borrowerId'];
  const contractId = contract['contractId'];
  if (!isName(lenderId) || !isName(borrowerId) || !isName(contractId))
    return refuse('bilateral-loan:parties');
  if (lenderId === borrowerId) return refuse('bilateral-loan:self-dealing');
  if (context.actorId !== lenderId && context.actorId !== borrowerId)
    return refuse('bilateral-loan:caller-not-a-party');
  for (const partyId of [lenderId, borrowerId])
    if (context.state.world.agents[partyId] === undefined)
      return refuse(`bilateral-loan:unknown-party:${partyId}`);
  const counterpartyId = context.actorId === lenderId ? borrowerId : lenderId;
  const gate = consentGate(context, 'loan.issue', counterpartyId, { contract, due });
  if (!gate.ready) return gate.outcome;
  const lender = gate.own.actorId === lenderId ? gate.own : gate.other;
  const borrower = gate.own.actorId === borrowerId ? gate.own : gate.other;
  const at = context.state.world.clock.now;
  const result = handleAgentIssueBilateralLoanCommand({
    command: {
      id: context.requestId,
      issuedAt: at,
      payload: {
        contract,
        due,
        consent: {
          version: 'exact-revision-consent-v1',
          agreementId: contractId,
          revision: 1,
          partyIds: [lenderId, borrowerId],
          consentedAt: [lender.at, borrower.at],
        },
      },
    },
    ledger: w1.loans,
    pledges: w1.pledges,
    policy,
    lenderBalance: context.state.world.agents[lenderId]!.balance,
  });
  if (!result.accepted) return refuse(result.reason);
  const issued = result.events.find((event) => event.type === 'BilateralLoanIssued');
  if (issued === undefined || issued.type !== 'BilateralLoanIssued')
    return refuse('bilateral-loan:not-issued');
  const terms = issued.loan.terms;
  const events = envelopes(context, [
    {
      type: 'BilateralLoanIssued',
      payload: {
        contract: terms.contract,
        due: terms.due,
        consent: terms.consent,
        issuedAt: issued.loan.issuedAt,
        ...(result.transaction === undefined ? {} : { transaction: result.transaction }),
      },
    },
  ]);
  return commit(
    'feature.loan-issue',
    { worldEvents: events },
    { contractId, principal: terms.contract.principal, lenderId, borrowerId },
  );
}

function loanRepay(context: FeatureOperationContext): FeatureOperationOutcome {
  const w1 = context.state.w1;
  if (w1 === undefined) return refuse('w1-not-enabled');
  const policy = securedCreditV1PolicyOf(context.definition);
  if (policy === undefined) return refuse('feature-not-defined');
  const contractId = context.payload['contractId'];
  const amount = context.payload['amount'];
  if (!isName(contractId)) return refuse('bilateral-loan:contractId');
  if (!isPositive(amount)) return refuse('bilateral-loan:amount');
  const loan = w1.loans.loans[contractId];
  if (loan === undefined) return refuse(`bilateral-loan:unknown:${contractId}`);
  // Only the borrower pays a loan back, from their own balance.
  if (loan.terms.contract.borrowerId !== context.actorId)
    return refuse('bilateral-loan:caller-not-borrower');
  // W3 insolvency: an accepted case stays every individual payment by the debtor.
  if (insolvencyStayActiveFor(context.state.world, context.actorId))
    return refuse('bilateral-loan:insolvency-stay');
  const result = handleBilateralLoanRepayCommand({
    ledger: w1.loans,
    pledges: w1.pledges,
    contractId,
    at: context.state.world.clock.now,
    amount,
    payerBalance: context.state.world.agents[context.actorId]?.balance ?? 0,
    policy,
    transactionId: `${context.requestId}:repayment`,
  });
  if (!result.accepted) return refuse(result.reason);
  const facts: { type: string; payload: unknown }[] = [];
  for (const event of result.events)
    if (event.type === 'BilateralLoanPaid')
      facts.push({
        type: 'BilateralLoanPaid',
        payload: {
          contractId: event.contractId,
          at: event.at,
          amount: event.amount,
          interestPaid: event.interestPaid,
          principalPaid: event.principalPaid,
          status: event.status,
          releasedPledgeIds: event.releasedPledgeIds,
          // W3 assignable claims: an assigned receivable pays its registered holder only.
          ...(result.transaction === undefined
            ? {}
            : {
                transaction: redirectToRegisteredHolder(
                  context.state.world,
                  result.transaction,
                  `loan:${contractId}`,
                  loan.terms.contract.lenderId,
                )!,
              }),
        },
      });
  if (facts.length === 0) return refuse('bilateral-loan:no-payment');
  // A full payoff releases every lien of the contract in the same commit.
  for (const event of result.pledgeEvents)
    if (event.type === 'PledgeReleased')
      facts.push({
        type: 'PledgeReleased',
        payload: {
          pledgeId: event.pledge.pledgeId,
          assetId: event.pledge.assetId,
          assetKind: event.pledge.assetKind,
          debtorId: event.pledge.debtorId,
          lenderId: event.pledge.lenderId,
          value: event.pledge.value,
          at: event.pledge.registeredAt,
          releasedAt: event.at,
          reason: event.reason,
          ...(event.contractId === undefined ? {} : { contractId: event.contractId }),
        },
      });
  const paid = facts[0]!.payload as { status: string; amount: number };
  return commit(
    'feature.loan-repay',
    { worldEvents: envelopes(context, facts) },
    { contractId, amount: paid.amount, status: paid.status },
  );
}

function leaseSign(context: FeatureOperationContext): FeatureOperationOutcome {
  const w1 = context.state.w1;
  if (w1 === undefined) return refuse('w1-not-enabled');
  const p = context.payload;
  const parentLeaseId = p['parentLeaseId'];
  const from = p['from'];
  const lesseeId = p['lesseeId'];
  if (!isTime(from)) return refuse('lease:term');
  if (!isName(lesseeId)) return refuse('lease:lesseeId');
  // The due schedule is the one the committed lease fact records (monthly from the start), so the
  // terms decided here are exactly the terms a replay folds.
  const due = { version: 'due-schedule-v1', cadence: 'monthly', firstDueAt: from, graceMs: 0 };
  const command = {
    leaseId: p['leaseId'],
    parcelId: p['parcelId'],
    lessorId: p['lessorId'],
    lesseeId,
    use: p['use'],
    from,
    to: p['to'],
    rentPerPeriod: p['rentPerPeriod'],
    due,
    ...(isName(parentLeaseId) ? { parentLeaseId } : {}),
    ...(p['premium'] === undefined ? {} : { premium: p['premium'] }),
  };
  if (!isName(parentLeaseId)) {
    // A public grant: the grantee asks for itself and pays any premium; the town must publish a
    // grant policy for its parcels.
    if (command.lessorId !== 'public') return refuse('lease:not-current-holder');
    if (lesseeId !== context.actorId) return refuse('lease:grantee-must-be-caller');
    // W3 block Ⅱ: a town that publishes a land-grant policy grants through one of its methods.
    if (context.definition.w3?.landGrant !== undefined)
      return landGrant({
        ...context,
        payload: { parcelId: p['parcelId'], offer: p['premium'], granteeId: lesseeId },
      });
    return refuse('lease:grant-policy-required');
  }
  const parent = w1.leases.leases[parentLeaseId];
  if (parent === undefined) return refuse(`lease:unknown-parent:${parentLeaseId}`);
  if (command.lessorId !== parent.lesseeId) return refuse('lease:not-current-holder');
  // The holder signs in person, or through its owner when the holder is an enterprise.
  const holderActorId =
    context.state.world.enterprises[parent.lesseeId]?.ownerAgentId ?? parent.lesseeId;
  if (context.actorId !== holderActorId && context.actorId !== lesseeId)
    return refuse('lease:caller-not-a-party');
  if (context.state.world.agents[lesseeId] === undefined)
    return refuse(`lease:unknown-lessee:${lesseeId}`);
  if (lesseeId === holderActorId) return refuse('lease:self-dealing');
  const counterpartyId = context.actorId === holderActorId ? lesseeId : holderActorId;
  const gate = consentGate(context, 'lease.sign', counterpartyId, command);
  if (!gate.ready) return gate.outcome;
  const result = handleAgentSignLeaseCommand({
    command: { id: context.requestId, issuedAt: context.state.world.clock.now, payload: command },
    ledger: w1.leases,
    treasuryAccountId: 'treasury',
  });
  if (!result.accepted) return refuse(result.reason);
  const facts = result.events.flatMap((event) =>
    event.type === 'LeaseSigned'
      ? [
          {
            type: 'LeaseSigned',
            payload: {
              leaseId: event.lease.leaseId,
              parcelId: event.lease.parcelId,
              lessorId: event.lease.lessorId,
              lesseeId: event.lease.lesseeId,
              use: event.lease.use,
              from: event.lease.from,
              to: event.lease.to,
              rentPerPeriod: event.lease.rentPerPeriod,
              parentLeaseId,
              at: event.at,
            },
          },
        ]
      : [],
  );
  return commit(
    'feature.lease-sign',
    {
      worldEvents: envelopes(context, facts),
    },
    { leaseId: command.leaseId, parentLeaseId },
  );
}

// --- W2a: employment directive ---------------------------------------------------------------

function directiveIssue(context: FeatureOperationContext): FeatureOperationOutcome {
  const w2 = context.definition.w2;
  if (w2 === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  const enterpriseId = p['enterpriseId'];
  const workerId = p['workerId'];
  const directiveId = p['directiveId'];
  if (!isName(enterpriseId) || !isName(workerId) || !isName(directiveId))
    return refuse('invalid-directive-command');
  const world = context.state.world;
  const enterprise = world.enterprises[enterpriseId];
  if (enterprise === undefined) return refuse(`directive-unknown-enterprise:${enterpriseId}`);
  // The agreement is the committed employment: the worker must be on the enterprise's payroll.
  // Its written scope is the town's contract scope (the definition's `directiveScope`).
  if (!enterprise.employeeAgentIds.includes(workerId as never))
    return refuse('directive-worker-not-employed');
  const agreement: EmploymentAgreement = {
    agreementId: `employment:${enterpriseId}:${workerId}`,
    enterpriseId,
    workerId,
    occupation: enterprise.occupationName,
    wageOffer: enterprise.employeeWageOffers?.[workerId] ?? enterprise.jobPosting?.wageOffer ?? 0,
    revision: 1,
    status: 'active',
    directiveScope: w2.directiveScope,
  };
  if (
    (world as { w2aDirectives?: { directives: Record<string, unknown> } }).w2aDirectives
      ?.directives[directiveId] !== undefined
  )
    return refuse(`directive-duplicate:${directiveId}`);
  const now = world.clock.now;
  const result = handleIssueDirectiveCommand({
    command: {
      id: context.requestId,
      simulationId: context.manifest.simulationId,
      actorId: context.actorId,
      issuedAt: now,
      payload: {
        managerRoleId: p['managerRoleId'],
        enterpriseId,
        directiveId,
        workerId,
        agreementId: agreement.agreementId,
        occupation: p['occupation'] ?? agreement.occupation,
        industryTag: p['industryTag'],
        weekday: p['weekday'],
        startMinute: p['startMinute'],
        endMinute: p['endMinute'],
        locationId: p['locationId'],
        overtimeMs: p['overtimeMs'] ?? 0,
        from: p['from'],
        until: p['until'],
      } as IssueDirectivePayload,
    },
    kernel: charterKernelWithCommitted(w2.charter, world),
    agreement,
    nextSequence: context.state.worldSequence + 1,
  });
  if (result.status !== 'accepted') return refuse(result.reason);
  const events = sequenced(context, result.events);
  const issued = events[0]?.type === 'DirectiveIssued';
  return commit(
    'feature.directive-issue',
    { worldEvents: events },
    {
      directiveId,
      outcome: issued ? 'issued' : 'returned-to-worker',
      ...(issued ? {} : { reason: (events[0]?.payload as { reason?: string }).reason }),
    },
  );
}

// --- W2a: built stock, utilities, waste, reports -----------------------------------------------

function builtStockComplete(context: FeatureOperationContext): FeatureOperationOutcome {
  const processId = context.payload['processId'];
  if (!isName(processId)) return refuse('built-stock:processId');
  // W3 block Ⅱ: a town with the construction ledger completes its committed process here.
  if (context.definition.w3?.constructionLedger !== undefined) return constructionComplete(context);
  if (builtStockLedgerOf(context.state.world) === undefined)
    return refuse('built-stock-not-enabled');
  // A completion consumes a committed construction process (opened, worked to its required
  // hours, materials consumed). This runtime commits no construction process yet, so no process
  // can be completed from here; a payload-described process would be an invented one.
  return refuse(`built-stock-process-not-committed:${processId}`);
}

function utilityConnect(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.w2?.utilityNetwork;
  if (terms === undefined) return refuse('feature-not-defined');
  const accounts = ownAccounts(context);
  const ledger = utilityNetworkLedgerOf(context.state.world);
  const own = terms.connections
    .filter((connection) => accounts.has(connection.accountId))
    .map((connection) => ({
      ...connection,
      active: ledger?.connections[connection.connectionId]?.activeAt !== undefined,
    }));
  const connectionId = context.payload['connectionId'];
  if (connectionId === undefined) return read({ connections: own });
  if (!isName(connectionId)) return refuse('utility:connectionId');
  if (!own.some((connection) => connection.connectionId === connectionId))
    return refuse('utility:connection-not-yours');
  // Opening activates the written connection in the network ledger, which a town has only when
  // its definition carries the network law (tariffs, depreciation, period).
  if (ledger === undefined) return refuse('utility-network-law-not-defined');
  const connection = ledger.connections[connectionId];
  if (connection === undefined) return refuse(`utility:unknown-connection:${connectionId}`);
  if (connection.activeAt !== undefined) return refuse('utility:already-open');
  return commit(
    'feature.utility-connect',
    {
      worldEvents: envelopes(context, [
        {
          type: 'NetworkConnectionOpened',
          payload: {
            connectionId,
            at: context.state.world.clock.now,
            change: 'connection-opened',
            carrier: connection.carrier,
            mode: connection.mode,
          },
        },
      ]),
    },
    { connectionId },
  );
}

/** The caller's own accounts: themselves, their household and the enterprises they own. */
function ownAccounts(context: FeatureOperationContext): ReadonlySet<string> {
  const accounts = new Set<string>([context.actorId]);
  // A county-v3 town has the v2 opening under the v3 id (W3 block Ⅲ utility-law wiring).
  const opening = countyOpeningOfDefinition(context.definition);
  const household = opening?.residents.find(
    (resident) => resident.id === context.actorId,
  )?.householdId;
  if (household !== undefined) accounts.add(household);
  for (const enterprise of Object.values(context.state.world.enterprises))
    if (enterprise.ownerAgentId === context.actorId) accounts.add(enterprise.enterpriseId);
  return accounts;
}

function wasteCollect(context: FeatureOperationContext): FeatureOperationOutcome {
  const world = context.state.world;
  const ledger = wasteStockLedgerOf(world);
  if (ledger === undefined) return refuse('waste-stock-not-enabled');
  const agent = world.agents[context.actorId];
  const locationId = context.payload['locationId'] ?? agent?.locationId;
  if (!isName(locationId)) return refuse('waste:locationId');
  // Collection is physical work: the collector stands at the pile.
  if (agent?.locationId !== locationId) return refuse('waste:collector-not-present');
  const piles = ledger.stocks[locationId] ?? {};
  const commodity = context.payload['commodity'] ?? Object.keys(piles).sort()[0];
  if (!isName(commodity)) return refuse('waste:nothing-to-collect');
  const pile = piles[commodity]?.quantity ?? 0;
  if (pile <= 0) return refuse('waste:nothing-to-collect');
  const requested = context.payload['quantity'];
  if (requested !== undefined && !isPositive(requested)) return refuse('waste:quantity');
  const quantity = Math.min(pile, requested ?? pile);
  const at = world.clock.now;
  let fact;
  try {
    fact = wasteRemovalFact(world, { change: 'collected', locationId, at, commodity, quantity });
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error));
  }
  return commit(
    'feature.waste-collect',
    {
      worldEvents: envelopes(context, [
        {
          type: 'WasteCollected',
          payload: { locationId, at, change: 'collected', commodity, quantity: fact.quantity },
        },
      ]),
    },
    { locationId, commodity, quantity: fact.quantity, remaining: pile - fact.quantity },
  );
}

function reportPeriod(context: FeatureOperationContext): FeatureOperationOutcome {
  const enterpriseIds = context.payload['enterpriseIds'];
  if (
    enterpriseIds !== undefined &&
    (!Array.isArray(enterpriseIds) || !enterpriseIds.every(isName))
  )
    return refuse('report-period:enterprise-ids');
  for (const id of enterpriseIds ?? []) {
    const enterprise = context.state.world.enterprises[id];
    if (enterprise === undefined || enterprise.ownerAgentId !== context.actorId)
      return refuse(`report-not-authorized:enterprise:${id}`);
  }
  // A statement is a fold of committed accounting entries (revenue, wages, input cost …). A town
  // with the W3 enterprise ledger folds it from its committed double entries; elsewhere no entry
  // ledger exists, so a closed period would be an empty statement presented as a real one.
  const statements = ledgerStatementsFor(context, enterpriseIds ?? []);
  if (statements !== undefined) return read({ statements });
  return refuse('report-entry-ledger-not-committed');
}

// --- W2a: birth, presence, interrupt filter ----------------------------------------------------

/** Registered couples: the town's household registry, or the couples its opening registered. */
function partnerRegistry(context: FeatureOperationContext): HouseholdRegistryState {
  if (context.state.households !== undefined) return context.state.households;
  const partnerships: Record<string, HouseholdRegistryState['partnerships'][string]> = {};
  for (const household of countyOpeningOfDefinition(context.definition)?.households ?? []) {
    if (household.partnerIds === undefined) continue;
    const [first, second] = [...household.partnerIds].sort();
    const id = `opening-${household.householdId}`;
    partnerships[id] = {
      id,
      memberIds: [first!, second!],
      since: 0,
      revision: 1,
      status: 'active',
    };
  }
  return { version: 'household-registry-v1', partnerships, proposals: {}, kin: {}, agreements: {} };
}

function birthAgree(context: FeatureOperationContext): FeatureOperationOutcome {
  const lifeCourse = context.state.lifeCourse;
  if (lifeCourse === undefined) return refuse('life-course-not-enabled');
  const policy = lifeCourseV2PolicyOf(context.definition);
  if (policy === undefined) return refuse('feature-not-defined');
  const partnerId = context.payload['partnerId'];
  const carryingPartnerId = context.payload['carryingPartnerId'];
  if (!isName(partnerId) || partnerId === context.actorId) return refuse('birth:partnerId');
  if (!isName(carryingPartnerId) || ![context.actorId, partnerId].includes(carryingPartnerId))
    return refuse('birth:carryingPartnerId');
  const registry = partnerRegistry(context);
  if (!activePartnersOf(registry, context.actorId).includes(partnerId))
    return refuse('birth-partners-not-registered');
  const partnerIds = [context.actorId, partnerId].sort() as [string, string];
  const householdId =
    countyOpeningOfDefinition(context.definition)?.households.find(
      (household) =>
        household.partnerIds !== undefined &&
        [...household.partnerIds].sort().join('|') === partnerIds.join('|'),
    )?.householdId ?? `household:${partnerIds.join('+')}`;
  if (
    Object.values(lifeCourse.pregnancies).some(
      (pregnancy) =>
        pregnancy.status === 'expecting' && pregnancy.carryingPartnerId === carryingPartnerId,
    )
  )
    return refuse('birth:already-expecting');
  const gate = consentGate(context, 'birth.agree', partnerId, {
    partnerIds,
    carryingPartnerId,
    householdId,
  });
  if (!gate.ready) return gate.outcome;
  const consents = [gate.own, gate.other]
    .sort((left, right) => left.actorId.localeCompare(right.actorId, 'en'))
    .map((consent) => ({
      consentId: consent.key,
      residentId: consent.actorId,
      at: consent.at,
      decision: 'consent' as const,
    }));
  const result = startPregnancy({
    policy,
    state: lifeCourse,
    registry,
    command: {
      householdId,
      partnerIds,
      carryingPartnerId,
      consents,
      at: context.state.world.clock.now,
      pregnancyId: `pregnancy-${context.requestId}`,
      simulationId: context.manifest.simulationId,
      requestId: `${context.requestId}:pregnancy`,
      nextSequence: context.state.worldSequence + 1,
    },
  });
  if (!result.accepted) return refuse(result.reason);
  const payload = result.event.payload as { pregnancyId: string; dueAt: number };
  return commit(
    'feature.birth-agree',
    {
      worldEvents: sequenced(context, [result.event]),
    },
    { pregnancyId: payload.pregnancyId, dueAt: payload.dueAt, partnerIds, carryingPartnerId },
  );
}

/** A capacity port holding every committed, unreleased reservation's sold slot. */
function committedPresencePort(
  context: FeatureOperationContext,
  services: readonly PresenceServiceTerms[],
) {
  const ledger = presenceProjectionOf(context.state.world);
  const held: PresenceCapacityRequest[] = [];
  for (const record of Object.values(ledger?.reservations ?? {})) {
    if (record.status !== 'reserved') continue;
    const service = services.find((entry) => entry.serviceId === record.serviceId);
    held.push({
      sessionId: `${record.reservationId}:slot`,
      processId: record.processId ?? service?.processId ?? record.serviceId,
      stationId: record.serviceId,
      actorId: record.customerId,
      slot: record.slotIndex,
      from: record.from,
      to: record.to,
    });
  }
  return createPresenceCapacityPort(held);
}

function presenceReserve(context: FeatureOperationContext): FeatureOperationOutcome {
  const catalog = context.definition.w2?.presenceService;
  if (catalog === undefined) return refuse('feature-not-defined');
  if (presenceProjectionOf(context.state.world) === undefined)
    return refuse('presence-service-not-enabled');
  const serviceId = context.payload['serviceId'];
  const service = catalog.services.find((entry) => entry.serviceId === serviceId);
  if (service === undefined) return refuse(`presence:unknown-service:${String(serviceId)}`);
  const now = context.state.world.clock.now;
  const from = context.payload['from'] ?? now;
  if (!isTime(from) || from < now) return refuse('presence:from-in-past');
  const to = from + service.slotDurationMs;
  const requestedSlot = context.payload['slotIndex'];
  if (requestedSlot !== undefined && !Number.isSafeInteger(requestedSlot))
    return refuse('presence:slotIndex');
  // The seat or bed pool is the service itself; a resident reserves only their own presence (no
  // kitchen or staff lane: those belong to the seller's own work).
  const candidates =
    requestedSlot === undefined
      ? Array.from({ length: service.capacity }, (_, index) => index)
      : [requestedSlot as number];
  let last = 'presence:no-free-slot';
  for (const slotIndex of candidates) {
    const result = handlePresenceServiceReserveCommand({
      command: {
        id: context.requestId,
        simulationId: context.manifest.simulationId,
        issuedAt: now,
        actorId: context.actorId,
        order: {
          reservationId: `presence-${context.requestId}`,
          service,
          customerId: context.actorId,
          slotIndex,
          seatStationId: service.serviceId,
          from,
          to,
          companionLanes: [],
        },
      },
      projection: context.state.world,
      port: committedPresencePort(context, catalog.services),
      nextSequence: context.state.worldSequence + 1,
    });
    if (result.status === 'accepted')
      return commit(
        'feature.presence-reserve',
        { worldEvents: sequenced(context, [result.event]) },
        {
          reservationId: result.fact.reservationId,
          serviceId: service.serviceId,
          slotKind: service.slotKind,
          slotIndex,
          from,
          to,
          price: service.price,
        },
      );
    last = result.reason;
    // A busy customer cannot take another slot of the same interval either.
    if (result.reason === 'presence-customer-busy') break;
  }
  return refuse(last);
}

function presenceRelease(context: FeatureOperationContext): FeatureOperationOutcome {
  const catalog = context.definition.w2?.presenceService;
  if (catalog === undefined) return refuse('feature-not-defined');
  const ledger = presenceProjectionOf(context.state.world);
  if (ledger === undefined) return refuse('presence-service-not-enabled');
  const reservationId = context.payload['reservationId'];
  if (!isName(reservationId)) return refuse('presence:reservationId');
  const record = ledger.reservations[reservationId];
  if (record === undefined) return refuse(`presence-unknown-reservation:${reservationId}`);
  // Only the customer releases their own reservation from here.
  if (record.customerId !== context.actorId) return refuse('presence:release-not-authorized');
  const result = handlePresenceServiceReleaseCommand({
    command: {
      id: context.requestId,
      simulationId: context.manifest.simulationId,
      issuedAt: context.state.world.clock.now,
      actorId: context.actorId,
      reservationId,
      reason: 'customer-released',
    },
    projection: context.state.world,
    port: committedPresencePort(context, catalog.services),
    nextSequence: context.state.worldSequence + 1,
  });
  if (result.status !== 'accepted') return refuse(result.reason);
  return commit(
    'feature.presence-release',
    { worldEvents: sequenced(context, [result.event]) },
    { reservationId },
  );
}

const isEmergencyCategory = (value: unknown): value is EmergencyCategory =>
  (EMERGENCY_CATEGORIES as readonly unknown[]).includes(value);

function interruptPreferences(context: FeatureOperationContext): FeatureOperationOutcome {
  const seed = context.definition.w2?.interruptFilter;
  if (seed === undefined) return refuse('feature-not-defined');
  const current: InterruptFilterPreferences = interruptPreferencesOf(
    context.manifest.policy.interrupts,
    context.actorId,
    context.state.interruptPreferences,
  ) ??
    (seed.residentId === context.actorId ? seed : undefined) ?? {
      version: seed.version,
      residentId: context.actorId,
      exceptionIds: [],
      emergencyCategories: [...EMERGENCY_CATEGORIES],
      revision: 1,
    };
  const p = context.payload;
  const lists = [
    'addExceptionIds',
    'removeExceptionIds',
    'addEmergencyCategories',
    'removeEmergencyCategories',
  ] as const;
  if (lists.every((key) => p[key] === undefined))
    return read({ preferences: current, emergencyCategories: EMERGENCY_CATEGORIES });
  for (const key of lists)
    if (p[key] !== undefined && (!Array.isArray(p[key]) || !(p[key] as unknown[]).every(isName)))
      return refuse(`interrupt-preferences:${key}`);
  for (const key of ['addEmergencyCategories', 'removeEmergencyCategories'] as const)
    if (!((p[key] ?? []) as unknown[]).every(isEmergencyCategory))
      return refuse('interrupt-preferences:unknown-emergency-category');
  for (const id of (p['addExceptionIds'] ?? []) as string[])
    if (context.state.world.agents[id] === undefined)
      return refuse(`interrupt-preferences:unknown-person:${id}`);
  let next: InterruptFilterPreferences;
  try {
    next = editInterruptFilterPreferences(current, {
      addExceptionIds: (p['addExceptionIds'] ?? []) as string[],
      removeExceptionIds: (p['removeExceptionIds'] ?? []) as string[],
      addEmergencyCategories: (p['addEmergencyCategories'] ?? []) as EmergencyCategory[],
      removeEmergencyCategories: (p['removeEmergencyCategories'] ?? []) as EmergencyCategory[],
    });
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error));
  }
  return commit(
    'feature.interrupt-preferences',
    { interruptPreferences: [next] },
    { preferences: next },
  );
}

const OPERATIONS: Readonly<
  Record<Batch4FeatureOperation, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'pledge.release': pledgeRelease,
  'loan.issue': loanIssue,
  'loan.repay': loanRepay,
  'lease.sign': leaseSign,
  'report.period': reportPeriod,
  'directive.issue': directiveIssue,
  'built-stock.complete': builtStockComplete,
  'birth.agree': birthAgree,
  'presence.reserve': presenceReserve,
  'presence.release': presenceRelease,
  'interrupt.preferences': interruptPreferences,
  'utility.connect': utilityConnect,
  'waste.collect': wasteCollect,
};

/** Runs one batch-4 operation; the caller has already checked that its mechanism is enabled. */
export function runBatch4FeatureOperation(
  operation: Batch4FeatureOperation,
  context: FeatureOperationContext,
): FeatureOperationOutcome {
  return OPERATIONS[operation](context);
}
