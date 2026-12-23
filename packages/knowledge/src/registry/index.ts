/**
 * `invention-registry-v1` aggregate: content-addressed artifacts, their lineage and who holds them
 * (RFC W2b §4 D11, §9 invariant 11).
 *
 * A registration is a pure decision over committed facts: the parent must already exist (a
 * definition recipe is a root), a secret artifact is only held by its holder, the registrant's own
 * successful trial must state the same setting, the content hash must be new, and the caller's
 * T1/T2 review must already have passed. A refusal names a stable code and moves no money, so a
 * failed review can never charge the registration fee.
 *
 * Holding is non-rival: many holders may hold one record, and a secret registration publishes only
 * the content hash, the registration time and its own id.
 */
import { canonicalJsonDigest } from '@aivilization/sim-core';
import {
  INVENTION_REGISTRY_VERSION,
  assertArtifactHolding,
  assertArtifactSpec,
  assertInventionRecord,
  type ArtifactHolding,
  type ArtifactKind,
  type ArtifactSecrecy,
  type ArtifactSpec,
  type InventionRecord,
} from '../inventionRegistry';

/** Committed registry facts. Maps are keyed by id so a replay is order independent and byte-stable. */
export type InventionRegistryState = {
  readonly records: Readonly<Record<string, InventionRecord>>;
  /** Content hash -> artifact id, so a duplicate is found without scanning every record. */
  readonly byContent: Readonly<Record<string, string>>;
  readonly holdings: Readonly<Record<string, ArtifactHolding>>;
};

export const emptyInventionRegistry = (): InventionRegistryState => ({
  records: {},
  byContent: {},
  holdings: {},
});

export const artifactHoldingKey = (holderId: string, artifactId: string): string =>
  `${holderId}/${artifactId}`;

/** Fold a committed record into the registry (idempotent: the same id and hash overwrite nothing). */
export function withRegisteredArtifact(
  state: InventionRegistryState,
  record: InventionRecord,
): InventionRegistryState {
  assertInventionRecord(record);
  if (state.records[record.artifactId] !== undefined) return state;
  const holder = state.byContent[record.contentHash];
  if (holder !== undefined && holder !== record.artifactId)
    throw new Error(`registry-content-collision:${record.contentHash}`);
  return {
    ...state,
    records: { ...state.records, [record.artifactId]: record },
    byContent: { ...state.byContent, [record.contentHash]: record.artifactId },
  };
}

/** Fold one holding claim; holding the same artifact twice is a no-op. */
export function withArtifactHolding(
  state: InventionRegistryState,
  holding: ArtifactHolding,
): InventionRegistryState {
  assertArtifactHolding(holding);
  if (state.records[holding.artifactId] === undefined)
    throw new Error(`holding-unknown-artifact:${holding.artifactId}`);
  const key = artifactHoldingKey(holding.holderId, holding.artifactId);
  if (state.holdings[key] !== undefined) return state;
  return { ...state, holdings: { ...state.holdings, [key]: holding } };
}

/** Strict holding: a committed holding fact, not the public readability of a public artifact. */
export function hasHolding(
  state: InventionRegistryState,
  holderId: string,
  artifactId: string,
): boolean {
  return state.holdings[artifactHoldingKey(holderId, artifactId)] !== undefined;
}
