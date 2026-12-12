/**
 * `court-custody-v1` wiring into the metered-access licence (RFC W3 §6 base debt "metered-access
 * deposit"): in a town with the custody key, the licence's deposit goes into a domestic court
 * custody account instead of staying a written figure; it is divided only by a sitting judge's
 * release (D4).
 *
 * A town without the key never reaches this module, so every v2b replay is unchanged.
 */
import {
  JUDGE_RELEASER,
  custodyOpenFacts,
  eventBuilder,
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
