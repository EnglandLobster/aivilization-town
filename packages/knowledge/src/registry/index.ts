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

/** The content hash every later registration is compared against. */
export function artifactContentHash(spec: ArtifactSpec): string {
  assertArtifactSpec(spec);
  return canonicalJsonDigest(spec);
}

/** The artifact id a specification addresses; deterministic, so two towns agree on it. */
export function artifactIdFor(spec: ArtifactSpec): string {
  return `artifact:${artifactContentHash(spec)}`;
}

/** The registrant's own successful trial, as the committed fact states it. */
export type CommittedTrialFact = {
  readonly trialId: string;
  readonly researcherId: string;
  readonly parentArtifactId: string;
  readonly lawId: string;
  readonly technique: Readonly<Record<string, number>>;
  readonly substitutions: readonly { readonly commodity: string; readonly quantity: number }[];
};

/** The T1/T2 no-arbitrage review result; the registry refuses rather than re-deriving it. */
export type RegistrationReview =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

export type RegistrationRequest = {
  readonly registrantId: string;
  readonly kind: ArtifactKind;
  readonly spec: ArtifactSpec;
  readonly secrecy: ArtifactSecrecy;
  readonly registeredAt: number;
  /** The registrant's own successful trial fact, already resolved by the caller. */
  readonly trial: CommittedTrialFact | undefined;
  readonly review: RegistrationReview;
  /** Definition recipes are roots: they have no parent artifact record. */
  readonly rootArtifactIds: ReadonlySet<string>;
};

export type RegistrationDecision =
  | {
      readonly status: 'registered';
      readonly record: InventionRecord;
      readonly holding: ArtifactHolding;
    }
  | {
      readonly status: 'refused';
      readonly reason: string;
      /** Set when the refusal is a duplicate: the content already has this artifact. */
      readonly existingArtifactId?: string;
    };

const refuse = (reason: string, existingArtifactId?: string): RegistrationDecision => ({
  status: 'refused',
  reason,
  ...(existingArtifactId === undefined ? {} : { existingArtifactId }),
});

function sameTechnique(
  left: Readonly<Record<string, number>>,
  right: Readonly<Record<string, number>>,
): boolean {
  const keys = Object.keys(left).sort();
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => right[key] === left[key]);
}

function sameSubstitutions(
  left: readonly { readonly commodity: string; readonly quantity: number }[],
  right: readonly { readonly commodity: string; readonly quantity: number }[],
): boolean {
  if (left.length !== right.length) return false;
  const normalize = (entries: typeof left) =>
    [...entries]
      .map((entry) => `${entry.commodity}:${entry.quantity}`)
      .sort((a, b) => a.localeCompare(b, 'en'))
      .join('|');
  return normalize(left) === normalize(right);
}

/** Whether a trial states exactly this specification. */
export function trialMatchesSpec(trial: CommittedTrialFact, spec: ArtifactSpec): boolean {
  return (
    trial.parentArtifactId === spec.parentArtifactId &&
    trial.lawId === spec.lawId &&
    sameTechnique(trial.technique, spec.technique) &&
    sameSubstitutions(trial.substitutions, spec.substitutions)
  );
}

/**
 * Decide one registration. Every check runs before a record exists; the order is fixed so the
 * refusal code is stable: shape, parent, trial, review, duplicate.
 */
export function decideInventionRegistration(
  state: InventionRegistryState,
  request: RegistrationRequest,
): RegistrationDecision {
  try {
    assertArtifactSpec(request.spec);
  } catch (error) {
    return refuse(`invalid-spec:${error instanceof Error ? error.message : String(error)}`);
  }
  const parent = request.spec.parentArtifactId;
  const parentRecord = state.records[parent];
  if (parentRecord === undefined && !request.rootArtifactIds.has(parent))
    return refuse(`unknown-parent:${parent}`);
  if (
    parentRecord !== undefined &&
    !(state.holdings[artifactHoldingKey(request.registrantId, parent)] !== undefined)
  )
    return refuse(`parent-not-held:${parent}`);
  if (request.trial === undefined) return refuse('trial-fact-missing');
  if (request.trial.researcherId !== request.registrantId) return refuse('trial-not-own');
  if (!trialMatchesSpec(request.trial, request.spec)) return refuse('trial-setting-mismatch');
  if (!request.review.ok) return refuse(`review:${request.review.reason}`);
  const contentHash = artifactContentHash(request.spec);
  const existing = state.byContent[contentHash];
  if (existing !== undefined) return refuse('duplicate-content', existing);
  const record: InventionRecord = {
    version: INVENTION_REGISTRY_VERSION,
    artifactId: artifactIdFor(request.spec),
    contentHash,
    kind: request.kind,
    spec: structuredClone(request.spec),
    registrantId: request.registrantId,
    trialFactId: request.trial.trialId,
    secrecy: request.secrecy,
    registeredAt: request.registeredAt,
    publishedHash: contentHash,
  };
  const holding: ArtifactHolding = {
    version: INVENTION_REGISTRY_VERSION,
    holderId: request.registrantId,
    artifactId: record.artifactId,
    acquiredVia: 'invention',
    acquiredAt: request.registeredAt,
    sourceFactId: record.artifactId,
  };
  assertInventionRecord(record);
  assertArtifactHolding(holding);
  return { status: 'registered', record, holding };
}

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

/** Drop one holding; the artifact record itself stays (others may still hold it). */
export function withoutArtifactHolding(
  state: InventionRegistryState,
  holderId: string,
  artifactId: string,
): InventionRegistryState {
  const key = artifactHoldingKey(holderId, artifactId);
  if (state.holdings[key] === undefined) return state;
  const holdings = { ...state.holdings };
  delete holdings[key];
  return { ...state, holdings };
}

export function holdsArtifact(
  state: InventionRegistryState,
  holderId: string,
  artifactId: string,
): boolean {
  if (state.holdings[artifactHoldingKey(holderId, artifactId)] !== undefined) return true;
  const record = state.records[artifactId];
  return record?.secrecy === 'public';
}

/** Strict holding: a committed holding fact, not the public readability of a public artifact. */
export function hasHolding(
  state: InventionRegistryState,
  holderId: string,
  artifactId: string,
): boolean {
  return state.holdings[artifactHoldingKey(holderId, artifactId)] !== undefined;
}

/** What one viewer may read: a public artifact in full, a secret one only by its holder. */
export type ArtifactPublication = {
  readonly artifactId: string;
  readonly contentHash: string;
  readonly publishedHash: string;
  readonly kind: InventionRecord['kind'];
  readonly registrantId: string;
  readonly secrecy: InventionRecord['secrecy'];
  readonly registeredAt: number;
  readonly spec?: ArtifactSpec;
};

export function artifactPublication(
  state: InventionRegistryState,
  artifactId: string,
  viewerId: string,
): ArtifactPublication | undefined {
  const record = state.records[artifactId];
  if (record === undefined) return undefined;
  const visible = record.secrecy === 'public' || holdsArtifact(state, viewerId, artifactId);
  return {
    artifactId: record.artifactId,
    contentHash: record.contentHash,
    publishedHash: record.publishedHash,
    kind: record.kind,
    registrantId: record.registrantId,
    secrecy: record.secrecy,
    registeredAt: record.registeredAt,
    ...(visible ? { spec: structuredClone(record.spec) } : {}),
  };
}
