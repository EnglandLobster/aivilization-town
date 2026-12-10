/**
 * `court-custody-v1` wiring into two W2b acts (RFC W3 §6 base debts "custody BoP gap" and
 * "metered-access deposit"): in a town with the custody key, an escrow adjudication's funding and a
 * metered-access licence's deposit go into a domestic court custody account instead of leaving
 * circulation or staying a written figure. The enforcement pays the decided settlement out of
 * custody in the same commit; the deposit is divided only by a sitting judge's release (D4).
 *
 * A town without the key never reaches this module, so every v2b replay is unchanged.
 */
import { settleAdjudication, type AdjudicationDecision } from '@aivilization/authority';
import {
  JUDGE_RELEASER,
  custodyOf,
  custodyOpenFacts,
  custodyReleaseFact,
  eventBuilder,
  readW3InstitutionState,
  type WorldEvent,
} from '@aivilization/world';
import { manifestEnabledFeatures } from '../featureCommandTool';
import type { FeatureOperationContext } from '../featureOperations';
import { w3Command } from './context';

/** True in a town founded with the custody key and its clause. */
export function custodyEnabled(context: FeatureOperationContext): boolean {
  return (
    context.definition.w3?.custody !== undefined &&
    manifestEnabledFeatures(context.manifest).includes('court-custody-v1')
  );
}

type Built =
  | { readonly ok: true; readonly events: readonly WorldEvent[] }
  | { readonly ok: false; readonly reason: string };

/** The adjudication's escrow moves from its funder into the adjudication's custody account. */
export function adjudicationCustodyFunding(
  context: FeatureOperationContext,
  input: {
    readonly adjudicationId: string;
    readonly funderId: string;
    readonly amount: number;
    readonly adjudicatorId: string;
  },
): Built {
  const builder = eventBuilder({ ...w3Command(context), id: `${context.requestId}:custody` });
  const opened = custodyOpenFacts(context.state.world, builder, {
    command: w3Command(context),
    subjectKind: 'adjudication',
    subjectId: input.adjudicationId,
    releaserIds: [input.adjudicatorId],
    deposits: [{ payerId: input.funderId, amount: input.amount }],
  });
  return opened.accepted
    ? { ok: true, events: builder.events }
    : { ok: false, reason: opened.reason };
}

/** True when the adjudication's escrow sits in custody (funded in a custody town). */
export function adjudicationInCustody(
  context: FeatureOperationContext,
  adjudicationId: string,
): boolean {
  return (
    readW3InstitutionState(context.state.world)?.custody?.[
      custodyOf('adjudication', adjudicationId)
    ] !== undefined
  );
}

/** At enforcement, the decided payouts and the fee leave custody and the account closes. */
export function adjudicationCustodySettlement(
  context: FeatureOperationContext,
  input: {
    readonly adjudicationId: string;
    readonly decision: AdjudicationDecision;
    readonly adjudicatorId: string | undefined;
  },
): Built {
  const settlement = settleAdjudication({ decision: input.decision });
  const allocation = [
    ...settlement.payouts.filter((line) => line.amount > 0),
    ...(settlement.feeToAdjudicator > 0 && input.adjudicatorId !== undefined
      ? [{ partyId: input.adjudicatorId, amount: settlement.feeToAdjudicator }]
      : []),
  ];
  const builder = eventBuilder({ ...w3Command(context), id: `${context.requestId}:custody` });
  if (allocation.length === 0) return { ok: true, events: [] };
  const released = custodyReleaseFact(context.state.world, builder, {
    command: w3Command(context),
    custodyId: custodyOf('adjudication', input.adjudicationId),
    by: context.actorId,
    allocation,
    procedural: true,
    close: true,
  });
  return released.accepted
    ? { ok: true, events: builder.events }
    : { ok: false, reason: released.reason };
}

/** A metered-access licence's deposit is frozen in custody; only a sitting judge may divide it. */
export function meteredDepositCustody(
  context: FeatureOperationContext,
  input: { readonly licenseId: string; readonly amount: number },
): Built {
  if (!(input.amount > 0)) return { ok: true, events: [] };
  const builder = eventBuilder({ ...w3Command(context), id: `${context.requestId}:custody` });
  const opened = custodyOpenFacts(context.state.world, builder, {
    command: w3Command(context),
    subjectKind: 'case',
    subjectId: input.licenseId,
    releaserIds: [JUDGE_RELEASER],
    deposits: [{ payerId: context.actorId, amount: input.amount }],
  });
  return opened.accepted
    ? { ok: true, events: builder.events }
    : { ok: false, reason: opened.reason };
}
