/**
 * Real bindings for the two R1 ports (`w2bPorts.ts`): the hazard rate and the loss entry.
 *
 * The interfaces are frozen in `@aivilization/world`; this adapter answers them from the
 * definition's hazard law and the town's committed projection. A skill tier is mapped to a bounded
 * factor by the caller's own table, so the domain never names a content tier. Pure: no clock,
 * randomness or I/O; the projection and the terms are arguments.
 */
import {
  hazardRatePpm,
  severityBandFromDraw,
  type HazardPhysicsTerms,
  type HazardSeverityBand,
} from '@aivilization/premises';
import { buildLossFact, type LossFactsTerms } from '@aivilization/materials';
import type {
  HazardRate,
  HazardRatePort,
  HazardRateRequest,
  LossEntryPort,
  LossEntryRequest,
} from '@aivilization/world';
import type { WorldProjection } from '@aivilization/world';

const PPM = 1_000_000;

const unit = (value: number, detail: string): number => {
  if (!Number.isFinite(value) || value < 0 || value > 1)
    throw new Error(`invalid-hazard-binding:${detail}`);
  return value;
};

/** The band with the largest weight; the pricing path uses the whole distribution instead. */
export function dominantSeverityBand(
  terms: HazardPhysicsTerms,
  kind: 'fire' | 'work-injury',
): HazardSeverityBand {
  const spec = kind === 'fire' ? terms.fire : terms.workInjury;
  let best = spec.severity[0]!;
  for (const share of spec.severity) if (share.weightPpm > best.weightPpm) best = share;
  return best.band;
}

export type HazardBindingInput = {
  readonly terms: HazardPhysicsTerms;
  /** Certificate tier name → `[0, 1]` factor; the definition owns the names. */
  readonly skillFactorByTier: Readonly<Record<string, number>>;
  /** Overtime that counts as full exposure. */
  readonly overtimeFullMs: number;
};

/** The real hazard port: one bounded rate and its dominant band from committed fields. */
export function createHazardRatePort(input: HazardBindingInput): HazardRatePort {
  if (!Number.isSafeInteger(input.overtimeFullMs) || input.overtimeFullMs <= 0)
    throw new Error('invalid-hazard-binding:overtime-window');
  return {
    rateFor(request: HazardRateRequest): HazardRate {
      if (request.kind === 'fire') {
        const ratePpm = hazardRatePpm(input.terms.fire, {
          condition: unit(request.condition, 'condition'),
          exposure: unit(request.density, 'density'),
          protection: unit(request.protection, 'protection'),
        });
        return { ratePpm, severityBand: dominantSeverityBand(input.terms, 'fire') };
      }
      const skill = input.skillFactorByTier[request.skillTier] ?? 0;
      const ratePpm = hazardRatePpm(input.terms.workInjury, {
        condition: unit(request.equipment, 'equipment'),
        exposure: Math.min(1, Math.max(0, request.overtimeMs / input.overtimeFullMs)),
        protection: unit(skill, 'skill'),
      });
      return { ratePpm, severityBand: dominantSeverityBand(input.terms, 'work-injury') };
    },
  };
}

export type LossBindingInput = {
  readonly terms: LossFactsTerms;
  readonly projection: WorldProjection;
  /** Port replacement value of a building; definition data keyed by building id. */
  readonly replacementValueBySubject: Readonly<Record<string, number>>;
};

/**
 * The real loss port: a building subject produces one total-loss fact (area and condition lost)
 * valued at its port replacement price. A subject with no committed building is `undefined`.
 */
export function createLossEntryPort(input: LossBindingInput): LossEntryPort {
  return {
    entriesFor(request: LossEntryRequest) {
      if (request.cause === 'work-injury') return undefined;
      const ledger = input.projection.premises?.builtStock;
      const building = ledger?.buildings[request.subjectId];
      if (building === undefined) return undefined;
      const area = building.floors.reduce((sum, floor) => sum + floor.areaM2, 0);
      return buildLossFact(input.terms, {
        lossId: `loss:${request.cause}:${request.subjectId}:${request.at}`,
        cause: request.cause,
        subjectId: request.subjectId,
        at: request.at,
        premises: {
          buildingId: building.buildingId,
          parcelId: building.parcelId,
          areaLostM2: area,
          conditionLost: 1,
          replacementValue: request.replacementValue,
        },
      });
    },
  };
}

/** A severity draw's band, exposed so a caller needs only the one law. */
export function severityBandFor(
  terms: HazardPhysicsTerms,
  kind: 'fire' | 'work-injury',
  severityPpm: number,
): HazardSeverityBand {
  if (!Number.isSafeInteger(severityPpm) || severityPpm < 0 || severityPpm >= PPM)
    throw new Error('invalid-hazard-binding:severity-draw');
  return severityBandFromDraw(kind === 'fire' ? terms.fire : terms.workInjury, severityPpm);
}
