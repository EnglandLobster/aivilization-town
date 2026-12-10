/**
 * `transferable-claims-v1` world handler (RFC W3 §4 D8).
 *
 * The caller has already collected both parties' consent to the exact terms. The handler checks
 * the assignment against the register (current holder, no transfer restriction), moves the agreed
 * price from assignee to assignor in the same balanced transaction and records the new registered
 * holder. From then on every payer of the right (the treasury on a bond, an insolvency
 * distribution on a filed claim, a borrower on a loan receivable) pays the registered holder.
 */
import {
  decideClaimAssignment,
  EMPTY_CLAIM_REGISTER,
  registeredHolder,
  type ClaimRegisterEntry,
} from '@aivilization/credit';
import type { AccountingTransaction } from '@aivilization/economy';
import type { WorldProjection } from '../projection';
import { readW3InstitutionState, type ClaimAssignedFact } from '../w3InstitutionSidecar';
import {
  eventBuilder,
  knownParty,
  partyAccount,
  partyBalance,
  rejected,
  transfer,
  type W3Command,
  type W3HandlerResult,
} from './custody';

export function handleClaimAssignCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly assignmentId: string;
  readonly claimId: string;
  readonly assignorId: string;
  readonly assigneeId: string;
  readonly price: number;
  readonly unregistered?: Omit<ClaimRegisterEntry, 'holderId' | 'createdAt'>;
}): W3HandlerResult {
  if (!knownParty(input.projection, input.assigneeId)) return rejected('claims:unknown-assignee');
  const register = readW3InstitutionState(input.projection)?.claims ?? EMPTY_CLAIM_REGISTER;
  const decided = decideClaimAssignment(register, {
    assignmentId: input.assignmentId,
    claimId: input.claimId,
    assignorId: input.assignorId,
    assigneeId: input.assigneeId,
    price: input.price,
    at: input.command.issuedAt,
    ...(input.unregistered === undefined ? {} : { unregistered: input.unregistered }),
  });
  if (!decided.accepted) return rejected(`claims:${decided.reason}`);
  if (input.price > 0 && partyBalance(input.projection, input.assigneeId) + 1e-9 < input.price)
    return rejected('claims:assignee-insufficient-funds');
  const builder = eventBuilder(input.command);
  const transaction =
    input.price > 0
      ? transfer(
          input.projection,
          `${input.command.id}:assignment-price`,
          'claim-assignment',
          input.assigneeId,
          [{ partyId: input.assignorId, amount: input.price }],
        )
      : undefined;
  const fact: ClaimAssignedFact = {
    assignment: decided.value.assignment,
    entry: decided.value.entry,
    ...(transaction === undefined ? {} : { transaction }),
  };
  builder.push('ClaimAssigned', fact);
  return {
    status: 'accepted',
    events: builder.events,
    data: { claimId: input.claimId, holderId: decided.value.entry.holderId },
  };
}

/** The registered holder a payer must pay for a right (the original creditor when unregistered). */
export function claimPayee(
  projection: WorldProjection,
  claimId: string,
  originalCreditorId: string,
): string {
  return registeredHolder(readW3InstitutionState(projection)?.claims, claimId, originalCreditorId);
}

/**
 * Redirect a committed payment transaction to a right's registered holder: the credit the
 * original creditor would have received goes to the holder instead, exactly once.
 */
export function redirectToRegisteredHolder(
  projection: WorldProjection,
  transaction: AccountingTransaction | undefined,
  claimId: string,
  originalCreditorId: string,
): AccountingTransaction | undefined {
  if (transaction === undefined) return undefined;
  const holderId = claimPayee(projection, claimId, originalCreditorId);
  if (holderId === originalCreditorId) return transaction;
  const from = partyAccount(projection, originalCreditorId).accountId;
  const to = partyAccount(projection, holderId);
  return {
    ...transaction,
    entries: transaction.entries.map((entry) =>
      entry.account.accountId === from && entry.amount > 0
        ? { account: to, amount: entry.amount }
        : entry,
    ),
  };
}
