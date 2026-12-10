/**
 * The W2b registry family (Track D2): artifacts, lineage and holdings as committed facts.
 *
 * A registration is recorded only after the handler's checks (parent, own trial, T1/T2 review and
 * duplicate content) passed; a refusal is recorded with its stable reason and never moves money.
 * A registration fee travels as the event's balanced transaction.
 */
import {
  assertInventionRecord,
  emptyInventionRegistry,
  withArtifactHolding,
  withRegisteredArtifact,
} from '@aivilization/knowledge';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';
import { applyW2bTransfer } from './w2bAccounts';
import './w2bInformationFacts';
import { registryStateOf, type W2bProjection } from './w2bProjection';

export function applyW2bRegistryEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type === 'InventionRegistered') {
    const { record } = event.payload;
    assertInventionRecord(record);
    const current = registryStateOf(projection) ?? {
      registry: emptyInventionRegistry(),
      refusals: {},
    };
    let registry = withRegisteredArtifact(current.registry, record);
    registry = withArtifactHolding(registry, {
      version: 'invention-registry-v1',
      holderId: record.registrantId,
      artifactId: record.artifactId,
      acquiredVia: 'invention',
      acquiredAt: record.registeredAt,
      sourceFactId: record.artifactId,
    });
    const next: W2bProjection = {
      ...projection,
      w2bRegistry: { registry, refusals: current.refusals },
    };
    return event.payload.transaction === undefined
      ? next
      : applyW2bTransfer(next, event.payload.transaction, 'InventionRegistered');
  }
  if (event.type === 'InventionRegistrationRefused') {
    const payload = event.payload;
    const current = registryStateOf(projection) ?? {
      registry: emptyInventionRegistry(),
      refusals: {},
    };
    const refused: W2bProjection = {
      ...projection,
      w2bRegistry: {
        registry: current.registry,
        refusals: {
          ...current.refusals,
          [`${payload.registrantId}/${payload.contentHash}/${payload.at}`]: {
            registrantId: payload.registrantId,
            reason: payload.reason,
            at: payload.at,
          },
        },
      },
    };
    return refused;
  }
  return undefined;
}

registerWorldEventApplier(applyW2bRegistryEvent);
