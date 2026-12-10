/**
 * `invention-registry-v1`: the frozen contract for artifacts, their lineage and who holds them
 * (RFC W2b §3, D11).
 *
 * An artifact is a record, never a physical capability: a copy of a known technique is only a
 * reference to a content-addressed parent plus the values a later law evaluation reads. This file
 * carries types, version constants and structural validators only; the registry aggregate and its
 * handlers arrive with Track D2.
 *
 * Rules this contract makes expressible (the aggregate enforces them later):
 * - every artifact names one existing parent (a definition recipe is the root);
 * - the same content is registered once;
 * - a registration names the registrant's own successful trial fact;
 * - secrecy is a closed two-state set, with only the content hash and time published while secret.
 */

export const INVENTION_REGISTRY_VERSION = 'invention-registry-v1' as const;
export type InventionRegistryVersion = typeof INVENTION_REGISTRY_VERSION;

/** First phase opens exactly one kind: a variant inside an existing product family. */
export const ARTIFACT_KINDS = ['recipe-variant'] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

/** A secret registration publishes only the hash; a public one may be read and held by anyone. */
export const ARTIFACT_SECRECY_STATES = ['secret', 'public'] as const;
export type ArtifactSecrecy = (typeof ARTIFACT_SECRECY_STATES)[number];

/** Where a holder's knowledge came from; each path is a committed fact, never a text claim. */
export const ARTIFACT_HOLDING_SOURCES = ['invention', 'registry', 'grant', 'transfer'] as const;
export type ArtifactHoldingSource = (typeof ARTIFACT_HOLDING_SOURCES)[number];

/** A bounded technique knob value (the law decides what the value means). */
export type ArtifactTechnique = Readonly<Record<string, number>>;

/** One input replacement inside the same product family. */
export type ArtifactSubstitution = {
  readonly commodity: string;
  readonly quantity: number;
};

/** The content-addressed specification compared for duplicate registration. */
export type ArtifactSpec = {
  readonly version: typeof INVENTION_REGISTRY_VERSION;
  readonly parentArtifactId: string;
  readonly lawId: string;
  readonly technique: ArtifactTechnique;
  readonly substitutions: readonly ArtifactSubstitution[];
};

/** A registration fact: who registered what, from which trial, and in which secrecy state. */
export type InventionRecord = {
  readonly version: typeof INVENTION_REGISTRY_VERSION;
  readonly artifactId: string;
  readonly contentHash: string;
  readonly kind: ArtifactKind;
  readonly spec: ArtifactSpec;
  readonly registrantId: string;
  /** The registrant's own successful trial fact the specification is copied from. */
  readonly trialFactId: string;
  readonly secrecy: ArtifactSecrecy;
  readonly registeredAt: number;
  /** The only public part of a secret registration: the hash and its registration time. */
  readonly publishedHash: string;
};

/** One holder's claim to a known artifact. Holding is non-rival: many holders may hold one record. */
export type ArtifactHolding = {
  readonly version: typeof INVENTION_REGISTRY_VERSION;
  readonly holderId: string;
  readonly artifactId: string;
  readonly acquiredVia: ArtifactHoldingSource;
  readonly acquiredAt: number;
  /** The transfer, grant or registration fact that created this holding. */
  readonly sourceFactId: string;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isBounded = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

function assertTechnique(value: unknown): asserts value is ArtifactTechnique {
  if (!isRecord(value)) throw new Error('technique');
  for (const [knob, setting] of Object.entries(value)) {
    if (knob.trim() === '') throw new Error(`technique-knob:${knob}`);
    if (!isBounded(setting)) throw new Error(`technique-value:${knob}`);
  }
}

function assertSubstitutions(value: unknown): asserts value is readonly ArtifactSubstitution[] {
  if (!isArrayOf(value)) throw new Error('substitutions');
  const seen = new Set<string>();
  for (const [index, entry] of value.entries()) {
    if (!isRecord(entry)) throw new Error(`substitution-shape:${index}`);
    if (!isName(entry['commodity'])) throw new Error(`substitution-commodity:${index}`);
    if (seen.has(entry['commodity']))
      throw new Error(`duplicate-substitution:${entry['commodity']}`);
    seen.add(entry['commodity']);
    const quantity = entry['quantity'];
    if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0)
      throw new Error(`substitution-quantity:${index}`);
  }
}

/** Throws `invalid-artifact-spec:<detail>`. */
export function assertArtifactSpec(spec: ArtifactSpec): void {
  if (!isRecord(spec)) throw new Error('invalid-artifact-spec:shape');
  if (spec.version !== INVENTION_REGISTRY_VERSION) throw new Error('invalid-artifact-spec:version');
  if (!isName(spec.parentArtifactId)) throw new Error('invalid-artifact-spec:parent');
  if (!isName(spec.lawId)) throw new Error('invalid-artifact-spec:law');
  try {
    assertTechnique(spec.technique);
    assertSubstitutions(spec.substitutions);
  } catch (error) {
    throw new Error(
      `invalid-artifact-spec:${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** Throws `invalid-invention-record:<detail>`. */
export function assertInventionRecord(record: InventionRecord): void {
  if (!isRecord(record)) throw new Error('invalid-invention-record:shape');
  if (record.version !== INVENTION_REGISTRY_VERSION)
    throw new Error('invalid-invention-record:version');
  for (const [field, value] of [
    ['artifact', record.artifactId],
    ['hash', record.contentHash],
    ['registrant', record.registrantId],
    ['trial', record.trialFactId],
    ['published-hash', record.publishedHash],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-invention-record:${field}`);
  if (!(ARTIFACT_KINDS as readonly string[]).includes(record.kind))
    throw new Error('invalid-invention-record:kind');
  if (!(ARTIFACT_SECRECY_STATES as readonly string[]).includes(record.secrecy))
    throw new Error('invalid-invention-record:secrecy');
  if (!isTime(record.registeredAt)) throw new Error('invalid-invention-record:registered-at');
  assertArtifactSpec(record.spec);
}

/** Throws `invalid-artifact-holding:<detail>`. */
export function assertArtifactHolding(holding: ArtifactHolding): void {
  if (!isRecord(holding)) throw new Error('invalid-artifact-holding:shape');
  if (holding.version !== INVENTION_REGISTRY_VERSION)
    throw new Error('invalid-artifact-holding:version');
  for (const [field, value] of [
    ['holder', holding.holderId],
    ['artifact', holding.artifactId],
    ['source-fact', holding.sourceFactId],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-artifact-holding:${field}`);
  if (!(ARTIFACT_HOLDING_SOURCES as readonly string[]).includes(holding.acquiredVia))
    throw new Error('invalid-artifact-holding:source');
  if (!isTime(holding.acquiredAt)) throw new Error('invalid-artifact-holding:acquired-at');
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
