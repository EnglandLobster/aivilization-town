/**
 * The two W5 registration ports (W5 Wave 0, RFC W5 §6). No stand-ins: Wave 0 registers nothing,
 * the runtime refuses an unwired envelope kind by name and the coordinator counts zero custody.
 *
 * - `EnvelopeHandlerPort` (blocks Ⅰ/Ⅱ → the Wave 0 receive dispatch): one handler per envelope kind;
 *   it produces only the facts the envelope carries (CA2) or a named refusal.
 * - `CivCustodyContributionPort` (blocks Ⅰ/Ⅱ → the coordinator's conservation check): each block's
 *   share of civilization custody, folded from the ledger.
 *
 * Generic over the town state and effects, which live in `apps/worker`.
 */
import type {
  CivCustodySnapshot,
  CivEnvelope,
  CivEnvelopeKind,
  CivLedgerRecord,
  RefusalReason,
} from '@aivilization/sim-core';

export type EnvelopeHandlerResult<TEffects> = TEffects | { readonly refused: RefusalReason };

export type EnvelopeHandlerPort<TState, TEffects> = {
  readonly kinds: readonly CivEnvelopeKind[];
  receive(
    kind: CivEnvelopeKind,
    envelope: CivEnvelope,
    state: TState,
    definition?: unknown,
  ): EnvelopeHandlerResult<TEffects>;
};

/** A read of the ledger records committed so far, in ledger order. */
export type CivLedgerView = {
  readonly records: readonly CivLedgerRecord[];
};

export type CivCustodyContributionPort = {
  custodyOf(ledger: CivLedgerView): CivCustodySnapshot;
};
