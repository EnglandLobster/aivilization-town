/**
 * Block Ⅰ's two live cadences (RFC W3 §4 D3, invariant 13).
 *
 * `debt-service` (public-debt-v1, every commit boundary): pay every coupon and principal due by now
 * from the treasury first, default when it cannot, move to receivership after the window, repay the
 * upper level and recover, each fact at its own due instant. `insolvency-deadline` (day boundary):
 * lapse filings no judge accepted by the court limit, close finished votes at the window's end and
 * step the judicial auction ladders down at each listing window's end, settling only up to the last
 * midnight reached. A cadence only enumerates due entities and calls the owning decision; settling
 * several days at once and one day at a time yield the same facts at the same instants.
 */
import {
  auctionLadderFacts,
  eventBuilder,
  insolvencyDeadlineFacts,
  publicDebtServiceFacts,
  readW3InstitutionState,
} from '@aivilization/world';
import { manifestEnabledFeatures } from '../featureCommandTool';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';

const DAY_MS = 86_400_000;

export type InstitutionCadenceInput = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly from: number;
  readonly now: number;
};

function builderFor(input: InstitutionCadenceInput, id: string) {
  return eventBuilder({
    id: `${input.requestId}:${id}`,
    simulationId: input.manifest.simulationId,
    issuedAt: input.now,
    actorId: 'system',
    nextSequence: input.state.worldSequence + 1,
  });
}

/** `debt-service`: one settlement at the commit boundary. */
export function advanceDebtServiceCadence(
  input: InstitutionCadenceInput,
): OpenSocietyEffects | undefined {
  const terms = input.manifest.townDefinition?.w3?.publicDebt;
  if (terms === undefined || !manifestEnabledFeatures(input.manifest).includes('public-debt-v1'))
    return undefined;
  if (readW3InstitutionState(input.state.world)?.publicDebt === undefined) return undefined;
  const builder = builderFor(input, 'debt-service');
  const count = publicDebtServiceFacts(input.state.world, builder, {
    now: input.now,
    terms,
    commandId: `${input.requestId}:debt-service`,
  });
  return count === 0 ? undefined : { worldEvents: builder.events };
}

/**
 * `insolvency-deadline`: procedure limits up to the last midnight reached, and auction windows up to
 * now. A ladder steps at its own window boundaries (each fact at its boundary instant), so a buyer
 * arriving after a window ended always meets the stepped ask, never a closed step; settling in one
 * call or in segments yields the same facts at the same instants.
 */
export function advanceInsolvencyDeadlineCadence(
  input: InstitutionCadenceInput,
): OpenSocietyEffects | undefined {
  const enabled = manifestEnabledFeatures(input.manifest);
  const w3 = input.manifest.townDefinition?.w3;
  const cutoff = Math.floor(input.now / DAY_MS) * DAY_MS;
  const state = readW3InstitutionState(input.state.world);
  if (state === undefined) return undefined;
  const builder = builderFor(input, 'insolvency-deadline');
  let count = 0;
  if (
    w3?.insolvency !== undefined &&
    enabled.includes('insolvency-procedure-v1') &&
    cutoff > Math.floor(input.from / DAY_MS) * DAY_MS
  )
    count += insolvencyDeadlineFacts(input.state.world, builder, {
      now: cutoff,
      terms: w3.insolvency,
    });
  if (w3?.custody !== undefined && enabled.includes('court-custody-v1') && input.now > input.from)
    count += auctionLadderFacts(input.state.world, builder, input.now);
  return count === 0 ? undefined : { worldEvents: builder.events };
}
