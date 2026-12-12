/**
 * The W1 cross-context port bindings (integration point).
 *
 * Track A's process executor asks a question it must not answer itself: which tier a person holds
 * for an industry tag (`ProcessQualificationPort`, owned by `society`/Track C); Track B's dining
 * service asks Track A's capacity calendar (`ProcessSessionPort`). Goods pledged under an
 * agreement (agreements-v1) are not locked: the grantor keeps them, and enforcement takes up to
 * what they still hold. Each port was frozen in Wave 0 with a test double; this module
 * binds the real implementation from the aggregate that owns the fact, so no track imports another
 * track's handler.
 *
 * It decides nothing and stores nothing: callers pass the ledgers they hold and receive the ports.
 * With no W1 feature enabled no caller constructs a binding, so a legacy town is untouched.
 */
import type { ProcessV2State } from '@aivilization/materials';
import type { SkillTierLedger } from '@aivilization/society';
import { qualificationPortForLedger } from './handlers/skillTiers';
import { processSessionPortForState, processSessionPortForWorld } from './processSessionPort';
import type { ProcessQualificationPort } from './handlers/productionProcess';
import type { ProcessSessionPort } from './ports';
import type { WorldProjection } from './projection';

export type W1RealPorts = {
  /** Track C's qualification register, as Track A's process executor asks it. */
  readonly qualifications: ProcessQualificationPort;
  /** Track A's committed session calendar, when process-v2 state exists. */
  readonly processSessions?: ProcessSessionPort;
};

/** Bind every real W1 port to the ledgers the owning contexts currently hold. */
export function w1RealPorts(input: {
  readonly skills: SkillTierLedger;
  readonly processState?: ProcessV2State;
  /** The committed projection, when the caller has one: sessions and dining occupancy together. */
  readonly world?: WorldProjection;
}): W1RealPorts {
  return {
    qualifications: qualificationPortForLedger(input.skills),
    ...(input.world !== undefined
      ? { processSessions: processSessionPortForWorld(input.world) }
      : input.processState === undefined
        ? {}
        : { processSessions: processSessionPortForState(input.processState) }),
  };
}
