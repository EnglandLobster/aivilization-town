/**
 * The W2b research family (Track D2): trials as committed facts.
 *
 * A started trial records its setting; a completed trial is the only fact that moves goods: the
 * substituted inputs leave the researcher's inventory and the output enters it, both exactly as the
 * event states them. The handler has already evaluated the law, so an applier never re-derives an
 * attribute and a replay never draws again (RFC W2b §4 D11, §9 invariants 1 and 15).
 */
import { addInventory, removeInventory } from '@aivilization/economy';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { cowSet } from './projectionDraft';
import { registerWorldEventApplier } from './applierRegistry';
import {
  emptyResearchState,
  researchStateOf,
  type ResearchTrialRecord,
  type W2bProjection,
} from './w2bProjection';

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function withResearchState(
  projection: WorldProjection,
  trials: Readonly<Record<string, ResearchTrialRecord>>,
): W2bProjection {
  return { ...projection, w2bResearch: { trials } };
}

export function applyW2bResearchEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type === 'ResearchTrialStarted') {
    const setting = event.payload.setting;
    if (!isName(setting.trialId)) throw new Error('research-trial:setting');
    const current = researchStateOf(projection) ?? emptyResearchState();
    if (current.trials[setting.trialId] !== undefined)
      throw new Error(`research-trial-duplicate:${setting.trialId}`);
    return withResearchState(projection, {
      ...current.trials,
      [setting.trialId]: { setting: structuredClone(setting), startedAt: event.payload.at },
    });
  }
  if (event.type === 'ResearchTrialCompleted') {
    const payload = event.payload;
    if (!isName(payload.trialId) || !isName(payload.researcherId))
      throw new Error('research-trial:identity');
    if (!isTime(payload.at)) throw new Error('research-trial:at');
    if (!(payload.quantity > 0)) throw new Error('research-trial:quantity');
    const current = researchStateOf(projection) ?? emptyResearchState();
    const started = current.trials[payload.trialId];
    if (started !== undefined && started.completed !== undefined)
      throw new Error(`research-trial-already-completed:${payload.trialId}`);
    const agent = projection.agents[payload.researcherId];
    if (agent === undefined)
      throw new Error(`research-trial-unknown-researcher:${payload.researcherId}`);
    let inventory = agent.inventory;
    for (const entry of payload.substitutions)
      inventory = removeInventory(inventory, entry.commodity, entry.quantity);
    inventory = addInventory(inventory, payload.outputCommodity, payload.quantity);
    const nextProjection: W2bProjection = {
      ...projection,
      agents: cowSet('agents', projection.agents, payload.researcherId, { ...agent, inventory }),
    };
    const record: ResearchTrialRecord = {
      setting: started?.setting ?? {
        version: 'research-trials-v1',
        trialId: payload.trialId,
        researcherId: payload.researcherId,
        parentArtifactId: payload.parentArtifactId,
        lawId: payload.lawId,
        technique: structuredClone(payload.technique),
        substitutions: payload.substitutions.map((entry) => ({ ...entry })),
      },
      startedAt: started?.startedAt ?? payload.at,
      completed: {
        researcherId: payload.researcherId,
        parentArtifactId: payload.parentArtifactId,
        lawId: payload.lawId,
        technique: structuredClone(payload.technique),
        substitutions: payload.substitutions.map((entry) => ({ ...entry })),
        outputCommodity: payload.outputCommodity,
        quantity: payload.quantity,
        at: payload.at,
      },
    };
    return withResearchState(nextProjection, { ...current.trials, [payload.trialId]: record });
  }
  return undefined;
}

registerWorldEventApplier(applyW2bResearchEvent);
