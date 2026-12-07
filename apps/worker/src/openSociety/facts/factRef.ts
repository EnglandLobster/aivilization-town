/**
 * Stage 2 fact references (`FactRef`): a review, a signpost or an app page may point at an
 * authoritative record that already exists (a commerce register line, an employment event, a
 * medical charge, a public office act, a ruling, a registry entry) without copying it.
 *
 * Wave 0 fixes the contract only. There is exactly one resolver registry and one whitelist
 * projection; Track T3 fills the per-kind resolvers, and every other track must read a fact
 * through `resolveFactRef` + `projectFactRef` rather than expanding the source object.
 *
 * Evidence level: `脚本`.
 */

import { REVIEWED_FACT_KINDS, type ReviewedFactKind } from '@aivilization/information';

/**
 * The record families a public statement may be attached to. The vocabulary lives in
 * `@aivilization/information` because reviews own the attached statement; this module remains the
 * one place that resolves and projects a reference.
 */
export const FACT_REF_KINDS = REVIEWED_FACT_KINDS;
export type FactRefKind = ReviewedFactKind;

export type FactRef = {
  readonly kind: FactRefKind;
  /** The ID of the existing authoritative record; this module never mints one. */
  readonly sourceId: string;
};

/** One side of a fact: a resident in a named role (`buyer`, `worker`, `patient`, `holder`...). */
export type FactRefParty = {
  readonly role: string;
  readonly residentId: string;
};

/**
 * What a resolver may return. All fields are facts read from the existing record on demand; the
 * resolver never writes, ranks or invents. `public` holds only fields already on that kind's
 * whitelist below; money, illness, wages and private text are never allowed there.
 */
export type FactRefResolution = {
  readonly kind: FactRefKind;
  readonly sourceId: string;
  readonly parties: readonly FactRefParty[];
  readonly occurredAt: number;
  /** Who the viewer would be reviewing when attaching this fact (never the viewer). */
  readonly reviewSubjectId?: string;
  /** Whether this viewer may attach a review to the fact under the D5 eligibility rule. */
  readonly viewerCanAttach: boolean;
  /** Whitelisted public fields of the fact itself. */
  readonly public: Readonly<Record<string, string | number>>;
  /**
   * `true` for a fact whose safe fields are public to every viewer (an office act, a ruling, a
   * public registration). Party facts leave it absent: only their parties see even the safe fields.
   */
  readonly publicKind?: boolean;
};

export type FactRefResolver = (ref: FactRef, viewerId: string) => FactRefResolution | undefined;

export type FactRefRegistry = {
  readonly resolvers: Readonly<Record<FactRefKind, FactRefResolver | undefined>>;
};

/** Wave 0 default: no kind is resolvable until Track T3 registers its own. */
export const EMPTY_FACT_REF_REGISTRY: FactRefRegistry = {
  resolvers: {
    order: undefined,
    employment: undefined,
    medical: undefined,
    'office-act': undefined,
    ruling: undefined,
    registry: undefined,
  },
};

/** The single entry point every reader uses. An unknown or unregistered fact does not exist. */
export function resolveFactRef(
  registry: FactRefRegistry,
  ref: FactRef,
  viewerId: string,
): FactRefResolution | undefined {
  const resolver = registry.resolvers[ref.kind];
  return resolver?.(ref, viewerId);
}

/**
 * The public projection is a whitelist, never a redacted copy of the source object: for anyone who
 * is not a party it carries only the fact kind, both parties and the day. A party reads the rest
 * of their own fact through the owning domain's authorized query.
 */
export type FactRefPublicProjection = {
  readonly kind: FactRefKind;
  readonly sourceId: string;
  readonly parties: readonly FactRefParty[];
  readonly occurredAt: number;
  readonly fields: Readonly<Record<string, string | number>>;
};

export function projectFactRef(
  resolution: FactRefResolution,
  viewerId: string,
): FactRefPublicProjection {
  const isParty = resolution.parties.some((party) => party.residentId === viewerId);
  return {
    kind: resolution.kind,
    sourceId: resolution.sourceId,
    parties: resolution.parties,
    occurredAt: resolution.occurredAt,
    fields: resolution.publicKind === true || isParty ? { ...resolution.public } : {},
  };
}

/** Whether a fact exists at all for this viewer; absence and invisibility answer the same way. */
export function factRefExists(registry: FactRefRegistry, ref: FactRef, viewerId: string): boolean {
  return resolveFactRef(registry, ref, viewerId) !== undefined;
}
