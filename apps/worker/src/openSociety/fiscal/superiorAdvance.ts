/** The level above lends what must be paid every day when the treasury is empty, and has it back. */
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  decideSuperiorAdvance,
  livesHere,
  type SuperiorAdvanceSettledPayload,
  type WorldEvent,
} from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { publicPurse } from './publicPurse';

/** What passes between them now; `dueCents`: what the town has to pay this very moment. */
export function superiorAdvanceNow(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly transactionId: string;
  readonly dueCents?: number;
}): SuperiorAdvanceSettledPayload | undefined {
  const { state, manifest, transactionId, dueCents = 0 } = input;
  const grant = manifest.townDefinition?.w1?.transfers?.rules.find(
    ({ advance }) => advance !== undefined,
  );
  if (grant?.advance === undefined || state.world.treasury === undefined) return undefined;
  const purse = publicPurse(state);
  if (purse === undefined) return undefined;
  const people = Object.keys(state.world.agents).filter((id) => livesHere(state.world, id)).length;
  return decideSuperiorAdvance({
    projection: state.world,
    terms: grant.advance,
    grantCents: (grant.perCapita ?? 0) * people,
    neededCents: Math.max(purse.dailyCents, dueCents),
    transactionId,
  });
}

export function superiorAdvanceEffects(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
}): OpenSocietyEffects | undefined {
  const { state, manifest, requestId } = input;
  const payload = superiorAdvanceNow({ state, manifest, transactionId: `${requestId}:advance` });
  if (payload === undefined) return undefined;
  return {
    worldEvents: [
      createEventEnvelope({
        id: requestId,
        simulationId: manifest.simulationId,
        sequence: state.worldSequence + 1,
        occurredAt: payload.at,
        type: 'SuperiorAdvanceSettled' as const,
        payload,
      }) as WorldEvent,
    ],
  };
}
