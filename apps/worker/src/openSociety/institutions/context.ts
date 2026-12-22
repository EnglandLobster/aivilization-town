/**
 * Shared adapter helpers for W3 block Ⅰ's `feature.invoke` operations.
 *
 * An operation reads committed state, calls the owning `world` handler and returns a refusal, a
 * read or one commit's effects. These helpers only translate: the command base a handler needs,
 * payload parsing, the town's charter grants and the verification of the default facts an
 * insolvency filing cites. They decide nothing a handler or domain package owns.
 */
import { type RefusalReason } from '@aivilization/sim-core';
import type { CharterGrant } from '@aivilization/authority';
import {
  charterKernelWithCommitted,
  charterProjectionOf,
  readW3InstitutionState,
  readW4BankingState,
  type W3Command,
  type W3HandlerResult,
  type W3Terms,
} from '@aivilization/world';
import {
  sequenced,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from '../featureOperations';

const DAY_MS = 86_400_000;

export const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({
  kind: 'refused',
  reason,
});
export const read = (data: unknown): FeatureOperationOutcome => ({ kind: 'read', data });

export const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
export const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
export const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
export const isWhole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
export const names = (value: unknown): readonly string[] | undefined =>
  value === undefined ? [] : Array.isArray(value) && value.every(isName) ? value : undefined;

/** The W3 clauses of the town's definition. */
export function w3Of(context: FeatureOperationContext): W3Terms | undefined {
  return context.definition.w3;
}

/** The command base a block Ⅰ handler takes, numbered after the committed sequence. */
export function w3Command(context: FeatureOperationContext): W3Command {
  return {
    id: context.requestId,
    simulationId: context.manifest.simulationId,
    issuedAt: context.state.world.clock.now,
    actorId: context.actorId,
    nextSequence: context.state.worldSequence + 1,
  };
}

/** One handler result as an operation outcome: a refusal or the commit of its facts. */
export function outcomeOf(
  context: FeatureOperationContext,
  capability: string,
  result: W3HandlerResult,
): FeatureOperationOutcome {
  if (result.status === 'rejected') return refuse(result.reason);
  return {
    kind: 'commit',
    capability,
    effects: { worldEvents: sequenced(context, result.events) },
    data: result.data,
  };
}

/** Every charter grant the town knows: the definition's kernel with the committed slice folded. */
export function charterGrantsOf(context: FeatureOperationContext): readonly CharterGrant[] {
  const kernel = context.definition.w2?.charter;
  const committed = charterProjectionOf(context.state.world)?.grants ?? {};
  const base =
    kernel === undefined ? [] : charterKernelWithCommitted(kernel, context.state.world).grants;
  const seen = new Set(base.map((grant) => grant.grantId));
  return [...base, ...Object.values(committed).filter((grant) => !seen.has(grant.grantId))];
}

type VerifiedDefaults = {
  readonly verified: readonly string[];
  readonly unresolved: readonly string[];
  /** True when one verified debt is past due beyond the definition's grace period. */
  readonly overdueBeyondGrace: boolean;
};

/**
 * Verify the default facts an applicant cites against committed state, as that applicant:
 * `loan:<contractId>` (an unpaid bilateral loan past due, lent by the applicant to the debtor),
 * `wages:<enterpriseId>` (committed wage arrears owed to the applicant as an employee) and
 * `ledger:<entryId>` (a debtor ledger entry recording a payable to the applicant) and, since W4.F,
 * `bank-refusal:<bankId>/<accountId>` (a committed `BankPaymentRefused` of the applicant's demand
 * deposit at the debtor bank that still holds a balance; D4, `local-commercial-bank-v1`).
 */
export function verifyDefaultFacts(
  context: FeatureOperationContext,
  input: {
    readonly debtorId: string;
    readonly applicantId: string;
    readonly refs: readonly string[];
    readonly graceDays: number;
  },
): VerifiedDefaults {
  const now = context.state.world.clock.now;
  const grace = input.graceDays * DAY_MS;
  const verified: string[] = [];
  const unresolved: string[] = [];
  let overdue = false;
  const ledger = readW3InstitutionState(context.state.world)?.ledgers?.[input.debtorId];
  for (const ref of input.refs) {
    const [kind, ...rest] = ref.split(':');
    const id = rest.join(':');
    let ok = false;
    if (kind === 'obligation') {
      // An agreements-v1 money obligation the debtor owes the applicant, fallen due.
      const o = context.state.agreements?.obligations[id];
      if (
        o !== undefined &&
        o.debtorId === input.debtorId &&
        o.creditorId === input.applicantId &&
        (o.status === 'open' || o.status === 'defaulted') &&
        o.dueAt <= now
      ) {
        ok = true;
        if (o.status === 'defaulted' || o.dueAt + grace <= now) overdue = true;
      }
    } else if (kind === 'wages') {
      const enterprise = context.state.world.enterprises[id];
      if (
        id === input.debtorId &&
        enterprise !== undefined &&
        (enterprise.wageArrears ?? 0) > 0 &&
        (enterprise.employeeAgentIds as readonly string[]).includes(input.applicantId)
      ) {
        ok = true;
        overdue = true;
      }
    } else if (kind === 'ledger') {
      const entry = ledger?.entries.find((candidate) => candidate.entryId === id);
      const owed = entry?.lines.some(
        (line) =>
          line.side === 'credit' &&
          line.accountId.endsWith(`/${input.applicantId}`) &&
          line.accountId.includes('payable'),
      );
      if (entry !== undefined && owed === true) {
        ok = true;
        if (entry.at + grace <= now) overdue = true;
      }
    } else if (kind === 'bank-refusal') {
      const refusal = readW4BankingState(context.state.world)?.refusals?.[id];
      const bank = readW4BankingState(context.state.world)?.banks[input.debtorId];
      const account = refusal === undefined ? undefined : bank?.ledger.deposits[refusal.accountId];
      if (
        refusal !== undefined &&
        refusal.bankId === input.debtorId &&
        refusal.holderId === input.applicantId &&
        account !== undefined &&
        account.balanceCents > 0
      ) {
        ok = true;
        if (refusal.firstAt + grace <= now) overdue = true;
      }
    }
    (ok ? verified : unresolved).push(ref);
  }
  return { verified, unresolved, overdueBeyondGrace: overdue };
}
