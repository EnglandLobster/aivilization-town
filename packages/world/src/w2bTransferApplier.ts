/**
 * The W2b transfer family (Track T2): teaching copies and licences as committed facts.
 *
 * A copy's technique values are already in the event, so a replay reads them and never draws the
 * fidelity deviation again. A licence copies the registered technique exactly. Both add a holding
 * to the registry the artifact already lives in; a fee travels as the event's balanced transaction
 * (RFC W2b §4 D12, §9 invariant 12).
 */
import {
  assertKnowledgeCopy,
  decideExactCopy,
  hasHolding,
  withArtifactHolding,
} from '@aivilization/knowledge';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';
import { applyW2bTransfer } from './w2bAccounts';
import {
  emptyTransferState,
  registryStateOf,
  transferStateOf,
  type TransferProjectionState,
  type W2bProjection,
} from './w2bProjection';

function withTransferState(
  projection: WorldProjection,
  state: TransferProjectionState,
): W2bProjection {
  return { ...projection, w2bTransfer: state };
}

export function applyW2bTransferEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type === 'KnowledgeTransferred') {
    const copy = event.payload.copy;
    assertKnowledgeCopy(copy);
    const registry = registryStateOf(projection);
    if (registry === undefined) throw new Error(`transfer-without-registry:${copy.artifactId}`);
    if (registry.registry.records[copy.artifactId] === undefined)
      throw new Error(`transfer-unknown-artifact:${copy.artifactId}`);
    const current = transferStateOf(projection) ?? emptyTransferState();
    let next: W2bProjection = withTransferState(projection, {
      ...current,
      copies: { ...current.copies, [copy.copyId]: structuredClone(copy) },
    });
    const holding = {
      version: 'invention-registry-v1' as const,
      holderId: copy.holderId,
      artifactId: copy.artifactId,
      acquiredVia: 'transfer' as const,
      acquiredAt: copy.copiedAt,
      sourceFactId: copy.copyId,
    };
    const updated = withArtifactHolding(registry.registry, holding);
    next = {
      ...next,
      w2bRegistry: { registry: updated, refusals: registry.refusals },
    };
    return event.payload.transaction === undefined
      ? next
      : applyW2bTransfer(next, event.payload.transaction, 'KnowledgeTransferred');
  }
  if (event.type === 'KnowledgeLicenseGranted') {
    const payload = event.payload;
    const registry = registryStateOf(projection);
    if (registry === undefined) throw new Error(`license-without-registry:${payload.artifactId}`);
    const record = registry.registry.records[payload.artifactId];
    if (record === undefined) throw new Error(`license-unknown-artifact:${payload.artifactId}`);
    if (hasHolding(registry.registry, payload.holderId, payload.artifactId))
      throw new Error(`license-already-held:${payload.holderId}/${payload.artifactId}`);
    const current = transferStateOf(projection) ?? emptyTransferState();
    // A licence is an exact copy: its technique is the registered parent's, no deviation at all.
    const copy = decideExactCopy({
      copyId: `${payload.licenseId}:copy`,
      artifactId: payload.artifactId,
      parentArtifactId: record.spec.parentArtifactId,
      holderId: payload.holderId,
      parentTechnique: record.spec.technique,
      channel: 'license',
      transferEventId: payload.licenseId,
      copiedAt: payload.at,
    });
    let next: W2bProjection = withTransferState(projection, {
      copies: { ...current.copies, [copy.copyId]: copy },
      licenses: {
        ...current.licenses,
        [payload.licenseId]: {
          artifactId: payload.artifactId,
          holderId: payload.holderId,
          fee: payload.fee,
          at: payload.at,
        },
      },
    });
    next = {
      ...next,
      w2bRegistry: {
        registry: withArtifactHolding(registry.registry, {
          version: 'invention-registry-v1',
          holderId: payload.holderId,
          artifactId: payload.artifactId,
          acquiredVia: 'grant',
          acquiredAt: payload.at,
          sourceFactId: payload.licenseId,
        }),
        refusals: registry.refusals,
      },
    };
    return payload.transaction === undefined
      ? next
      : applyW2bTransfer(next, payload.transaction, 'KnowledgeLicenseGranted');
  }
  return undefined;
}

registerWorldEventApplier(applyW2bTransferEvent);
