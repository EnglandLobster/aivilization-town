/**
 * Custody, judicial auction, assignable claim, covenant and enterprise-ledger operations
 * (RFC W3 §4 D4, D8; §6 ledger base debt).
 *
 * Two-party acts (an assignment, a covenant) use the same consent gate as every feature act: each
 * side's call records its consent to the exact terms, the second matching call performs the act.
 */
import {
  decideJournalPosting,
  foldBalanceSheet,
  foldIncomeStatement,
  type JournalEntry,
} from '@aivilization/enterprise';
import {
  assertRestrictiveCovenant,
  covenantActive,
  type RestrictiveCovenant,
  type RestrictiveCovenantKind,
} from '@aivilization/authority';
import {
  handleJudicialAuctionBuy,
  handleClaimAssignCommand,
  handleCovenantBreachCommand,
  handleCovenantEnforceCommand,
  handleCovenantRegisterCommand,
  handleCovenantReliefCommand,
  handleCustodyReleaseCommand,
  readW3InstitutionState,
  type W3InstitutionState,
} from '@aivilization/world';
import {
  consentGate,
  consumed,
  envelopes,
  sequenced,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from '../featureOperations';
import {
  isAmount,
  isName,
  isPositive,
  isRecord,
  names,
  outcomeOf,
  read,
  refuse,
  w3Command,
  w3Of,
} from './context';

const DAY_MS = 86_400_000;

function sidecar(context: FeatureOperationContext): W3InstitutionState {
  return readW3InstitutionState(context.state.world) ?? {};
}

// --- custody and auctions --------------------------------------------------------------------

export function custodyRead(context: FeatureOperationContext): FeatureOperationOutcome {
  if (w3Of(context)?.custody === undefined) return refuse('feature-not-defined');
  const custody = sidecar(context).custody ?? {};
  const custodyId = context.payload['custodyId'];
  if (isName(custodyId)) {
    const record = custody[custodyId];
    return record === undefined ? refuse('custody:unknown') : read(record);
  }
  return read({
    accounts: Object.values(custody).map((record) => ({
      custodyId: record.account.custodyId,
      subject: `${record.account.subjectKind}:${record.account.subjectId}`,
      balance: record.balance,
      inMoneySupply: record.account.inCirculation,
      closed: record.closedAt !== undefined,
    })),
    auctions: Object.values(sidecar(context).auctions ?? {}).map((auction) => ({
      ...auction.reading,
      lot: auction.lot ?? null,
    })),
  });
}

export function custodyRelease(context: FeatureOperationContext): FeatureOperationOutcome {
  if (w3Of(context)?.custody === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['custodyId'])) return refuse('custody:custodyId');
  if (
    !Array.isArray(p['allocation']) ||
    !p['allocation'].every(
      (line) => isRecord(line) && isName(line['partyId']) && isPositive(line['amount']),
    )
  )
    return refuse('custody:allocation');
  return outcomeOf(
    context,
    'feature.custody-release',
    handleCustodyReleaseCommand({
      command: w3Command(context),
      projection: context.state.world,
      custodyId: p['custodyId'],
      allocation: (p['allocation'] as Record<string, unknown>[]).map((line) => ({
        partyId: line['partyId'] as string,
        amount: line['amount'] as number,
      })),
      close: p['close'] === true,
    }),
  );
}

export function auctionBuy(context: FeatureOperationContext): FeatureOperationOutcome {
  if (w3Of(context)?.custody === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['auctionId'])) return refuse('auction:auctionId');
  if (!isPositive(p['bid'])) return refuse('auction:bid');
  return outcomeOf(
    context,
    'feature.auction-buy',
    handleJudicialAuctionBuy({
      command: w3Command(context),
      projection: context.state.world,
      auctionId: p['auctionId'],
      bid: p['bid'],
    }),
  );
}

// --- assignable claims -----------------------------------------------------------------------

/** True when an active transfer-restriction covenant binds the right. */
function transferRestricted(context: FeatureOperationContext, claimId: string): boolean {
  const now = context.state.world.clock.now;
  return Object.values(sidecar(context).covenants ?? {}).some(
    (record) =>
      record.covenant.kind === 'transfer-restriction' &&
      record.covenant.subjectId === claimId &&
      covenantActive(record.covenant, now),
  );
}

/** A right not yet in the register, resolved from committed facts (loan or insolvency claim). */
function unregisteredRight(context: FeatureOperationContext, claimId: string) {
  const restricted = transferRestricted(context, claimId);
  if (claimId.startsWith('loan:')) {
    const loan = context.state.w1?.loans.loans[claimId.slice('loan:'.length)];
    if (loan === undefined || loan.status === 'repaid') return undefined;
    return {
      claimId,
      kind: 'receivable' as const,
      obligorId: loan.terms.contract.borrowerId,
      originalCreditorId: loan.terms.contract.lenderId,
      face: loan.principalOutstanding,
      transferRestricted: restricted,
    };
  }
  for (const entry of Object.values(sidecar(context).insolvency ?? {})) {
    const claim = entry.claims[claimId];
    if (claim !== undefined)
      return {
        claimId,
        kind: 'receivable' as const,
        obligorId: entry.record.debtorId,
        originalCreditorId: claim.creditorId,
        face: claim.admittedAmount > 0 ? claim.admittedAmount : claim.amount,
        transferRestricted: restricted,
      };
  }
  return undefined;
}

export function claimAssign(context: FeatureOperationContext): FeatureOperationOutcome {
  if (w3Of(context)?.claims === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['claimId'])) return refuse('claims:claimId');
  if (!isAmount(p['price'])) return refuse('claims:price');
  const assignorId = p['assigneeId'] !== undefined ? context.actorId : p['assignorId'];
  const assigneeId = p['assigneeId'] !== undefined ? p['assigneeId'] : context.actorId;
  if (!isName(assignorId) || !isName(assigneeId) || assignorId === assigneeId)
    return refuse('claims:parties');
  const counterpartyId = context.actorId === assignorId ? assigneeId : assignorId;
  if (context.state.world.agents[counterpartyId] === undefined)
    return refuse('claims:unknown-counterparty');
  const registered = sidecar(context).claims?.entries[p['claimId']];
  const right = registered === undefined ? unregisteredRight(context, p['claimId']) : undefined;
  if (registered === undefined && right === undefined) return refuse('claims:unknown-claim');
  if (
    (registered?.transferRestricted ?? right?.transferRestricted) === true ||
    transferRestricted(context, p['claimId'])
  )
    return refuse('claims:transfer-restricted');
  const agreed = { claimId: p['claimId'], assignorId, assigneeId, price: p['price'] };
  const gate = consentGate(context, 'claim.assign', counterpartyId, agreed);
  if (!gate.ready) return gate.outcome;
  const result = handleClaimAssignCommand({
    command: w3Command(context),
    projection: context.state.world,
    assignmentId: `assignment:${gate.other.termsDigest}`,
    claimId: p['claimId'],
    assignorId,
    assigneeId,
    price: p['price'],
    ...(right === undefined ? {} : { unregistered: right }),
  });
  if (result.status === 'rejected') return refuse(result.reason);
  return {
    kind: 'commit',
    capability: 'feature.claim-assign',
    effects: {
      worldEvents: sequenced(context, result.events),
      featureConsents: consumed(gate.own, gate.other, context.state),
    },
    data: result.data,
  };
}

export function claimRead(context: FeatureOperationContext): FeatureOperationOutcome {
  if (w3Of(context)?.claims === undefined) return refuse('feature-not-defined');
  const register = sidecar(context).claims;
  const claimId = context.payload['claimId'];
  if (isName(claimId)) {
    const entry = register?.entries[claimId];
    return entry === undefined ? refuse('claims:unknown-claim') : read(entry);
  }
  const mine = Object.values(register?.entries ?? {}).filter(
    (entry) => entry.holderId === context.actorId || entry.obligorId === context.actorId,
  );
  return read({ claims: mine });
}

// --- covenants -------------------------------------------------------------------------------

const KINDS: readonly RestrictiveCovenantKind[] = [
  'non-compete',
  'confidentiality',
  'exclusivity',
  'non-solicitation',
  'transfer-restriction',
];

export function covenantRegister(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = w3Of(context)?.covenants;
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!KINDS.includes(p['kind'] as RestrictiveCovenantKind)) return refuse('covenant:kind');
  if (!isName(p['counterpartyId']) || context.state.world.agents[p['counterpartyId']] === undefined)
    return refuse('covenant:unknown-counterparty');
  const restrictedId = p['restrictedPartyId'];
  if (restrictedId !== context.actorId && restrictedId !== p['counterpartyId'])
    return refuse('covenant:restricted-party-must-be-a-party');
  const beneficiaryId = restrictedId === context.actorId ? p['counterpartyId'] : context.actorId;
  if (!isName(p['adjudicatorId'])) return refuse('covenant:adjudicatorId');
  if (!isAmount(p['damagesCap'])) return refuse('covenant:damagesCap');
  if (
    !(typeof p['termDays'] === 'number' && Number.isSafeInteger(p['termDays']) && p['termDays'] > 0)
  )
    return refuse('covenant:termDays');
  const scope = p['scope'];
  if (scope !== undefined && !isRecord(scope)) return refuse('covenant:scope');
  const scopeValue: Record<string, readonly string[]> = {};
  for (const field of ['occupationTags', 'districtIds', 'productFamilies'] as const) {
    const listed = names(scope?.[field]);
    if (listed === undefined) return refuse('covenant:scope');
    if (listed.length > 0) scopeValue[field] = listed;
  }
  if (p['subjectId'] !== undefined && !isName(p['subjectId'])) return refuse('covenant:subjectId');
  if (p['compensationPerMonth'] !== undefined && !isAmount(p['compensationPerMonth']))
    return refuse('covenant:compensationPerMonth');
  const agreed = {
    kind: p['kind'],
    restrictedId,
    beneficiaryId,
    scope: scopeValue,
    subjectId: p['subjectId'] ?? null,
    termDays: p['termDays'],
    compensationPerMonth: p['compensationPerMonth'] ?? null,
    adjudicatorId: p['adjudicatorId'],
    damagesCap: p['damagesCap'],
  };
  const draft = (covenantId: string): RestrictiveCovenant => ({
    version: 'restrictive-covenants-v1',
    covenantId,
    kind: p['kind'] as RestrictiveCovenantKind,
    partyIds: [restrictedId, beneficiaryId],
    ...(Object.keys(scopeValue).length === 0 ? {} : { scope: scopeValue }),
    ...(p['subjectId'] === undefined ? {} : { subjectId: p['subjectId'] as string }),
    termMs: (p['termDays'] as number) * DAY_MS,
    ...(p['compensationPerMonth'] === undefined
      ? {}
      : { compensationPerMonth: p['compensationPerMonth'] as number }),
    agreedAt: context.state.world.clock.now,
  });
  // The clause is checked before either consent is recorded: a party never consents to a clause
  // the definition would refuse (scope, term ceiling, compensation floor).
  try {
    assertRestrictiveCovenant(draft('covenant:draft'), terms);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'invalid';
    return refuse(`covenant:${message.replace(/^invalid-restrictive-covenant:/, '')}`);
  }
  const gate = consentGate(context, 'covenant.register', p['counterpartyId'], agreed);
  if (!gate.ready) return gate.outcome;
  const covenant = draft(`covenant:${gate.other.termsDigest}`);
  const result = handleCovenantRegisterCommand({
    command: w3Command(context),
    projection: context.state.world,
    covenant,
    terms,
    adjudicatorId: p['adjudicatorId'],
    damagesCap: p['damagesCap'],
  });
  if (result.status === 'rejected') return refuse(result.reason);
  return {
    kind: 'commit',
    capability: 'feature.covenant-register',
    effects: {
      worldEvents: sequenced(context, result.events),
      featureConsents: consumed(gate.own, gate.other, context.state),
    },
    data: result.data,
  };
}

export function covenantBreach(context: FeatureOperationContext): FeatureOperationOutcome {
  if (w3Of(context)?.covenants === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  const refs = names(p['factRefs']);
  if (!isName(p['covenantId'])) return refuse('covenant:covenantId');
  if (refs === undefined || refs.length === 0) return refuse('covenant:factRefs');
  return outcomeOf(
    context,
    'feature.covenant-breach',
    handleCovenantBreachCommand({
      command: w3Command(context),
      projection: context.state.world,
      covenantId: p['covenantId'],
      breachId: `breach:${context.requestId}`,
      factRefs: refs,
    }),
  );
}

export function covenantRelief(context: FeatureOperationContext): FeatureOperationOutcome {
  if (w3Of(context)?.covenants === undefined || w3Of(context)?.custody === undefined)
    return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['covenantId']) || !isName(p['breachId'])) return refuse('covenant:payload');
  if (!isPositive(p['amount'])) return refuse('covenant:amount');
  return outcomeOf(
    context,
    'feature.covenant-relief',
    handleCovenantReliefCommand({
      command: w3Command(context),
      projection: context.state.world,
      covenantId: p['covenantId'],
      breachId: p['breachId'],
      amount: p['amount'],
    }),
  );
}

export function covenantEnforce(context: FeatureOperationContext): FeatureOperationOutcome {
  if (w3Of(context)?.covenants === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['covenantId']) || !isName(p['breachId'])) return refuse('covenant:payload');
  const appeal = context.definition.w2b?.adjudication?.minimumAppealWindowMs ?? 2 * DAY_MS;
  return outcomeOf(
    context,
    'feature.covenant-enforce',
    handleCovenantEnforceCommand({
      command: w3Command(context),
      projection: context.state.world,
      covenantId: p['covenantId'],
      breachId: p['breachId'],
      appealWindowMs: appeal,
    }),
  );
}

export function covenantRead(context: FeatureOperationContext): FeatureOperationOutcome {
  if (w3Of(context)?.covenants === undefined) return refuse('feature-not-defined');
  const mine = Object.values(sidecar(context).covenants ?? {}).filter(
    (record) =>
      record.covenant.partyIds.includes(context.actorId) ||
      record.adjudicatorId === context.actorId,
  );
  return read({ covenants: mine });
}

// --- enterprise ledger -----------------------------------------------------------------------

/** May the caller keep this enterprise's books: its owner, or the administrator of its open case. */
function keepsBooks(context: FeatureOperationContext, enterpriseId: string): boolean {
  if (context.state.world.enterprises[enterpriseId]?.ownerAgentId === context.actorId) return true;
  return Object.values(sidecar(context).insolvency ?? {}).some(
    (entry) =>
      entry.record.debtorId === enterpriseId &&
      entry.administratorId === context.actorId &&
      !['closed', 'dismissed'].includes(entry.record.status),
  );
}

/** A fact reference resolves when it names committed state this town keeps. */
function resolvesFact(
  context: FeatureOperationContext,
  enterpriseId: string,
  ref: string,
): boolean {
  const [kind, ...rest] = ref.split(':');
  const id = rest.join(':');
  const state = sidecar(context);
  switch (kind) {
    case 'opening':
      return id === enterpriseId && (state.ledgers?.[enterpriseId]?.entries.length ?? 0) === 0;
    case 'loan':
      return context.state.w1?.loans.loans[id] !== undefined;
    case 'wages':
      return id === enterpriseId && (context.state.world.enterprises[id]?.wageArrears ?? 0) > 0;
    case 'insolvency':
      return state.insolvency?.[id] !== undefined;
    case 'custody':
      return state.custody?.[id] !== undefined;
    case 'order':
      return context.state.world.residentCommerce?.orders[id] !== undefined;
    default:
      return false;
  }
}

export function ledgerPost(context: FeatureOperationContext): FeatureOperationOutcome {
  if (w3Of(context)?.enterpriseLedger === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (
    !isName(p['enterpriseId']) ||
    context.state.world.enterprises[p['enterpriseId']] === undefined
  )
    return refuse('ledger:unknown-enterprise');
  if (!keepsBooks(context, p['enterpriseId'])) return refuse('ledger:not-the-bookkeeper');
  const refs = names(p['factRefs']);
  if (refs === undefined || refs.length === 0) return refuse('ledger:factRefs');
  for (const ref of refs)
    if (!resolvesFact(context, p['enterpriseId'], ref))
      return refuse(`ledger:unresolved-fact:${ref}`);
  if (
    !Array.isArray(p['lines']) ||
    !p['lines'].every(
      (line) =>
        isRecord(line) &&
        isName(line['accountId']) &&
        (line['side'] === 'debit' || line['side'] === 'credit') &&
        isPositive(line['amount']),
    )
  )
    return refuse('ledger:lines');
  const entry: JournalEntry = {
    version: 'enterprise-ledger-v1',
    entryId: `entry:${context.requestId}`,
    enterpriseId: p['enterpriseId'],
    at: context.state.world.clock.now,
    lines: (p['lines'] as Record<string, unknown>[]).map((line) => ({
      accountId: line['accountId'] as string,
      side: line['side'] as 'debit' | 'credit',
      amount: line['amount'] as number,
    })),
    factRefs: refs,
  };
  return ledgerCommit(context, entry);
}

function ledgerCommit(
  context: FeatureOperationContext,
  entry: JournalEntry,
): FeatureOperationOutcome {
  // The world applier refuses a duplicate; the domain decision checks balance and the chart.
  const ledger = sidecar(context).ledgers?.[entry.enterpriseId] ?? {
    enterpriseId: entry.enterpriseId,
    entries: [],
  };
  const decided = decideJournalPosting(ledger, entry);
  if (!decided.accepted) return refuse(`ledger:${decided.reason}`);
  return {
    kind: 'commit',
    capability: 'feature.ledger-post',
    effects: {
      worldEvents: envelopes(context, [{ type: 'LedgerEntryCommitted', payload: { entry } }]),
    },
    data: { entryId: entry.entryId },
  };
}

export function ledgerStatement(context: FeatureOperationContext): FeatureOperationOutcome {
  if (w3Of(context)?.enterpriseLedger === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['enterpriseId'])) return refuse('ledger:enterpriseId');
  const statement = enterpriseStatement(context, p['enterpriseId'], p['from'], p['to']);
  return statement === undefined ? refuse('ledger:no-entries') : read(statement);
}

/** The statement folded from an enterprise's committed entries, or undefined without entries. */
export function enterpriseStatement(
  context: FeatureOperationContext,
  enterpriseId: string,
  from?: unknown,
  to?: unknown,
) {
  const ledger = sidecar(context).ledgers?.[enterpriseId];
  if (ledger === undefined || ledger.entries.length === 0) return undefined;
  const now = context.state.world.clock.now;
  const start = typeof from === 'number' && Number.isSafeInteger(from) ? from : 0;
  const end = typeof to === 'number' && Number.isSafeInteger(to) ? to : now;
  return {
    enterpriseId,
    balanceSheet: foldBalanceSheet(ledger, end),
    incomeStatement: { from: start, to: end, ...foldIncomeStatement(ledger, start, end) },
    entries: ledger.entries.length,
  };
}
