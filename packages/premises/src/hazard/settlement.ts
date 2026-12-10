/**
 * `hazard-physics-v1` settlement (Track R1, RFC W2b §4 D5).
 *
 * One settlement evaluates a committed set of entities at one instant. Entities are processed in
 * sorted order and every draw is passed in, so the result never depends on iteration order and a
 * replay with the same committed state and draws is byte-identical. The settlement is stateless:
 * a window settled once and the same window settled day by day produce the same observations,
 * because the physical law reads the committed state at the instant, never an accumulator.
 */
import {
  HAZARD_DRAW_SCALE,
  hazardHit,
  hazardRatePpm,
  severityBandFromDraw,
  type HazardDrawInput,
  type HazardLawInput,
} from './law';
import type {
  ExternalShockDeclaration,
  HazardKind,
  HazardPhysicsTerms,
  HazardRateSpec,
  HazardSeverityBand,
} from '../hazard';

/** One entity's committed state for a settlement. */
export type HazardEntity = {
  readonly entityId: string;
  readonly kind: HazardKind;
  readonly input: HazardLawInput;
};

export type HazardObservation = {
  readonly entityId: string;
  readonly kind: HazardKind;
  readonly ratePpm: number;
  readonly drawPpm: number;
  readonly severityBand?: HazardSeverityBand;
};

export type HazardSettlement = {
  readonly settlementId: string;
  readonly at: number;
  readonly observations: readonly HazardObservation[];
  /** The entities whose hit draw fell below the rate, in the same sorted order. */
  readonly hitEntityIds: readonly string[];
  /** Hit entity ids with the band a loss fact needs. */
  readonly hits: readonly {
    readonly entityId: string;
    readonly severityBand: HazardSeverityBand;
  }[];
};

const key = (entityId: string, kind: HazardKind): string => `${entityId}/${kind}`;

function specFor(terms: HazardPhysicsTerms, kind: HazardKind): HazardRateSpec {
  return kind === 'fire' ? terms.fire : terms.workInjury;
}

/**
 * Settles every entity once. `draws` is keyed by `entityId/kind`; a missing draw is a programming
 * error, never a hidden random value. The observations are sorted by `entityId` then `kind`.
 */
export function settleHazard(input: {
  readonly terms: HazardPhysicsTerms;
  readonly settlementId: string;
  readonly at: number;
  readonly entities: readonly HazardEntity[];
  readonly draws: Readonly<Record<string, HazardDrawInput>>;
}): HazardSettlement {
  if (!Number.isSafeInteger(input.at) || input.at < 0)
    throw new Error('invalid-hazard-settlement:at');
  const ordered = [...input.entities].sort((left, right) => {
    if (left.entityId !== right.entityId) return left.entityId < right.entityId ? -1 : 1;
    return left.kind < right.kind ? -1 : left.kind > right.kind ? 1 : 0;
  });
  const seen = new Set<string>();
  const observations: HazardObservation[] = [];
  const hits: { entityId: string; severityBand: HazardSeverityBand }[] = [];
  for (const entity of ordered) {
    const identity = key(entity.entityId, entity.kind);
    if (seen.has(identity)) throw new Error(`invalid-hazard-settlement:duplicate:${identity}`);
    seen.add(identity);
    const draw = input.draws[identity];
    if (draw === undefined) throw new Error(`invalid-hazard-settlement:missing-draw:${identity}`);
    const spec = specFor(input.terms, entity.kind);
    const ratePpm = hazardRatePpm(spec, entity.input);
    if (hazardHit(ratePpm, draw.hitPpm)) {
      const severityBand = severityBandFromDraw(spec, draw.severityPpm);
      hits.push({ entityId: entity.entityId, severityBand });
      observations.push({
        entityId: entity.entityId,
        kind: entity.kind,
        ratePpm,
        drawPpm: draw.hitPpm,
        severityBand,
      });
    } else {
      observations.push({
        entityId: entity.entityId,
        kind: entity.kind,
        ratePpm,
        drawPpm: draw.hitPpm,
      });
    }
  }
  return {
    settlementId: input.settlementId,
    at: input.at,
    observations,
    hitEntityIds: hits.map((hit) => hit.entityId),
    hits,
  };
}

/**
 * The definition-declared shocks at one instant. A short script run uses one of these instead of
 * amplifying the physical law: the shock's band and entity list are committed definition data, and
 * the loss builder still books a normal conserved fact.
 */
export function declaredShocksAt(
  terms: HazardPhysicsTerms,
  at: number,
): readonly ExternalShockDeclaration[] {
  if (!Number.isSafeInteger(at) || at < 0) throw new Error('invalid-hazard-shock:at');
  return terms.externalShocks.filter((shock) => shock.at === at);
}

/** True when the draw is a valid hit draw, exposed so a caller can validate seeds up front. */
export function isHazardDraw(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value < HAZARD_DRAW_SCALE
  );
}
