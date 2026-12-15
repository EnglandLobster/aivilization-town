/**
 * `hazard-physics-v1` + `loss-facts-v1` world handler (Track R1, RFC W2b §4 D5–D6).
 *
 * The handler reads committed state only: a building's condition at the day start comes from the
 * `built-stock-v1` lazy depreciation law, and every draw is passed in by the caller. A window is
 * settled day by day, so one settlement over `[from, to)` and any partition of it produce the same
 * observations; nothing accumulates between days. A hit becomes a conserved loss fact through the
 * `materials` builder, with the body consequence coming from `society`'s injury table.
 *
 * It decides no money and moves no inventory: the appliers do that from the committed facts.
 */
import {
  builtStockSpecOf,
  conditionUnitsToNumber,
  settleConditionTime,
  settleHazard,
  type BuiltBuilding,
  type BuiltStockLaw,
  type HazardPhysicsTerms,
  type HazardRateSpec,
} from '@aivilization/premises';
import {
  buildLossFact,
  type LossFactsTerms,
  type LossInventorySource,
  type LossSeverityBand,
} from '@aivilization/materials';
import { DEFAULT_INJURY_TERMS, injuryConsequence, type InjuryTerms } from '@aivilization/society';
import type { LossFact } from '@aivilization/materials';
import type { HazardSettledPayload, LossRecordedPayload } from '../w2bEvents';
import type { WorldProjection } from '../projection';

export const HAZARD_DAY_MS = 86_400_000;

/** The committed inputs one settlement needs from outside the hazard law. */
export type HazardFieldInputs = {
  /** Neighbouring density by building id, `[0, 1]`; absent means zero. */
  readonly densityByBuilding?: Readonly<Record<string, number>>;
  /** Protection investment by building id, `[0, 1]`; absent means zero. */
  readonly protectionByBuilding?: Readonly<Record<string, number>>;
  /** Equipment state by session id, `[0, 1]`; absent means one. */
  readonly equipmentBySession?: Readonly<Record<string, number>>;
  /** Overtime fraction by session id, `[0, 1]`; absent means zero. */
  readonly overtimeBySession?: Readonly<Record<string, number>>;
  /** Skill factor by certificate tier; the caller maps its own tier names. */
  readonly skillFactorByTier?: Readonly<Record<string, number>>;
};

export type WorkSession = {
  readonly sessionId: string;
  readonly residentId: string;
  readonly employerId: string;
  readonly skillTier: string;
};

export type HazardDrawSource = {
  /** A hit draw in `[0, 1_000_000)`; must depend only on entity, kind and day index. */
  hitPpm(entityId: string, kind: 'fire' | 'work-injury', dayIndex: number): number;
  /** A severity draw in `[0, 1_000_000)`, independent of the hit draw. */
  severityPpm(entityId: string, kind: 'fire' | 'work-injury', dayIndex: number): number;
};

export type HazardHit = {
  readonly entityId: string;
  readonly kind: 'fire' | 'work-injury';
  readonly dayIndex: number;
  readonly at: number;
  readonly severityBand: LossSeverityBand;
  readonly ratePpm: number;
};

const unit = (value: number | undefined, fallback: number): number => {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value < 0 || value > 1)
    throw new Error('invalid-hazard-handler:field');
  return value;
};

function drawBook(
  entities: readonly { readonly entityId: string; readonly kind: 'fire' | 'work-injury' }[],
  dayIndex: number,
  draws: HazardDrawSource,
): Record<string, { hitPpm: number; severityPpm: number }> {
  const book: Record<string, { hitPpm: number; severityPpm: number }> = {};
  for (const entity of entities)
    book[`${entity.entityId}/${entity.kind}`] = {
      hitPpm: draws.hitPpm(entity.entityId, entity.kind, dayIndex),
      severityPpm: draws.severityPpm(entity.entityId, entity.kind, dayIndex),
    };
  return book;
}

function dayRange(from: number, to: number): number[] {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to <= from)
    throw new Error('invalid-hazard-handler:window');
  const first = Math.ceil(from / HAZARD_DAY_MS);
  const last = Math.ceil(to / HAZARD_DAY_MS);
  const days: number[] = [];
  for (let day = first; day < last; day += 1) days.push(day);
  if (days.length === 0) throw new Error('invalid-hazard-handler:empty-window');
  return days;
}

function buildingCondition(building: BuiltBuilding, ledgerLaw: BuiltStockLaw, at: number): number {
  const spec = builtStockSpecOf(building, ledgerLaw);
  // Lazy depreciation only moves a building's condition forward. A building that was completed,
  // renovated or damaged after the day start already has a later `settledAt`; the pre-day state is
  // no longer in the ledger, so read the committed condition at its anchor rather than asking the
  // ledger to run backwards.
  const readableAt = Math.max(at, building.state.settledAt);
  return conditionUnitsToNumber(
    settleConditionTime(building.state, spec.designLifeMs, readableAt).conditionUnits,
  );
}

/** The fire entity of every building in the committed built-stock ledger, sorted by id. */
function fireEntities(projection: WorldProjection): readonly BuiltBuilding[] {
  const ledger = projection.premises?.builtStock;
  if (ledger === undefined) return [];
  return Object.values(ledger.buildings).sort((left, right) =>
    left.buildingId < right.buildingId ? -1 : left.buildingId > right.buildingId ? 1 : 0,
  );
}

const fireInput = (
  building: BuiltBuilding,
  ledgerLaw: BuiltStockLaw,
  at: number,
  inputs: HazardFieldInputs,
): { condition: number; exposure: number; protection: number } => ({
  condition: buildingCondition(building, ledgerLaw, at),
  exposure: unit(inputs.densityByBuilding?.[building.buildingId], 0),
  protection: unit(inputs.protectionByBuilding?.[building.buildingId], 0),
});

function dayStart(dayIndex: number): number {
  return dayIndex * HAZARD_DAY_MS;
}

/**
 * Settles building fire hazard over `[from, to)`. Every day is its own settlement, and the days
 * are independent, so the concatenated observations equal one settlement's in the same order.
 */
export function settleBuildingHazardWindow(input: {
  readonly projection: WorldProjection;
  readonly terms: HazardPhysicsTerms;
  readonly from: number;
  readonly to: number;
  readonly draws: HazardDrawSource;
  readonly fields?: HazardFieldInputs;
  readonly settlementIdFor: (dayIndex: number) => string;
}): { readonly settlements: readonly HazardSettledPayload[]; readonly hits: readonly HazardHit[] } {
  const buildings = fireEntities(input.projection);
  const ledger = input.projection.premises?.builtStock;
  if (buildings.length === 0 || ledger === undefined) return { settlements: [], hits: [] };
  const settlements: HazardSettledPayload[] = [];
  const hits: HazardHit[] = [];
  for (const dayIndex of dayRange(input.from, input.to)) {
    const at = dayStart(dayIndex);
    // Only buildings standing at the day start face that day's full-day hazard; a building
    // completed during the day was not there at the start and enters from the next day boundary.
    const entities = buildings
      .filter((building) => building.state.builtAt <= at)
      .map((building) => ({
        entityId: building.buildingId,
        kind: 'fire' as const,
        input: fireInput(building, ledger.law, at, input.fields ?? {}),
      }));
    if (entities.length === 0) continue;
    const settlement = settleHazard({
      terms: input.terms,
      settlementId: input.settlementIdFor(dayIndex),
      at,
      entities,
      draws: drawBook(entities, dayIndex, input.draws),
    });
    settlements.push({
      settlementId: settlement.settlementId,
      at: settlement.at,
      observations: settlement.observations,
    });
    for (const hit of settlement.hits)
      hits.push({
        entityId: hit.entityId,
        kind: 'fire',
        dayIndex,
        at,
        severityBand: hit.severityBand,
        ratePpm:
          settlement.observations.find((entry) => entry.entityId === hit.entityId)?.ratePpm ?? 0,
      });
  }
  return { settlements, hits };
}

/** The work-injury fire-law counterpart: one session, one day, one rate. */
export function settleWorkInjuryWindow(input: {
  readonly terms: HazardPhysicsTerms;
  readonly sessions: readonly WorkSession[];
  readonly from: number;
  readonly to: number;
  readonly draws: HazardDrawSource;
  readonly fields: HazardFieldInputs;
}): { readonly settlements: readonly HazardSettledPayload[]; readonly hits: readonly HazardHit[] } {
  if (input.sessions.length === 0) return { settlements: [], hits: [] };
  const settlements: HazardSettledPayload[] = [];
  const hits: HazardHit[] = [];
  for (const dayIndex of dayRange(input.from, input.to)) {
    const at = dayStart(dayIndex);
    const entities = [...input.sessions]
      .sort((left, right) =>
        left.sessionId < right.sessionId ? -1 : left.sessionId > right.sessionId ? 1 : 0,
      )
      .map((session) => ({
        entityId: session.sessionId,
        kind: 'work-injury' as const,
        input: {
          condition: unit(input.fields.equipmentBySession?.[session.sessionId], 1),
          exposure: unit(input.fields.overtimeBySession?.[session.sessionId], 0),
          protection: unit(input.fields.skillFactorByTier?.[session.skillTier], 0),
        },
      }));
    const settlement = settleHazard({
      terms: input.terms,
      settlementId: `work-injury/${dayIndex}`,
      at,
      entities,
      draws: drawBook(entities, dayIndex, input.draws),
    });
    settlements.push({
      settlementId: settlement.settlementId,
      at: settlement.at,
      observations: settlement.observations,
    });
    for (const hit of settlement.hits)
      hits.push({
        entityId: hit.entityId,
        kind: 'work-injury',
        dayIndex,
        at,
        severityBand: hit.severityBand,
        ratePpm:
          settlement.observations.find((entry) => entry.entityId === hit.entityId)?.ratePpm ?? 0,
      });
  }
  return { settlements, hits };
}

/**
 * Builds the conserved fire loss fact for one hit. Area, condition and on-site stock are the
 * committed quantities the caller read; injuries use `society`'s band table.
 */
export function fireLossFact(input: {
  readonly lossId: string;
  readonly terms: LossFactsTerms;
  readonly injuryTerms?: InjuryTerms;
  readonly building: BuiltBuilding;
  readonly severityBand: LossSeverityBand;
  readonly replacementValue: number;
  readonly at: number;
  readonly inventory?: readonly LossInventorySource[];
  readonly injuredResidentIds?: readonly string[];
}): LossFact {
  const share = shareOf(input.terms, input.severityBand);
  const area = input.building.floors.reduce((sum, floor) => sum + floor.areaM2, 0);
  return buildLossFact(input.terms, {
    lossId: input.lossId,
    cause: 'fire',
    subjectId: input.building.buildingId,
    at: input.at,
    premises: {
      buildingId: input.building.buildingId,
      parcelId: input.building.parcelId,
      areaLostM2: area * share,
      conditionLost: share,
      replacementValue: input.replacementValue * share,
    },
    inventory: input.inventory ?? [],
    injuries: (input.injuredResidentIds ?? []).map((residentId) => ({
      residentId,
      severity: input.severityBand,
      healthLost: injuryConsequence(input.severityBand, input.injuryTerms ?? DEFAULT_INJURY_TERMS)
        .healthLost,
    })),
  });
}

/** Builds the work-injury loss fact: a body consequence and its lost health (with optional insured valuation). */
export function workInjuryLossFact(input: {
  readonly lossId: string;
  readonly terms: LossFactsTerms;
  readonly injuryTerms?: InjuryTerms;
  readonly residentId: string;
  readonly employerId: string;
  /** Optional subject override (e.g. residentId for personal injury cover); defaults to employerId. */
  readonly subjectId?: string;
  /** Optional insured medical/lost-wage valuation of the injury, in currency. */
  readonly replacementValue?: number;
  readonly severityBand: LossSeverityBand;
  readonly at: number;
}): LossFact {
  return buildLossFact(input.terms, {
    lossId: input.lossId,
    cause: 'work-injury',
    subjectId: input.subjectId ?? input.employerId,
    at: input.at,
    injuries: [
      {
        residentId: input.residentId,
        severity: input.severityBand,
        healthLost: injuryConsequence(input.severityBand, input.injuryTerms ?? DEFAULT_INJURY_TERMS)
          .healthLost,
        ...(input.replacementValue === undefined
          ? {}
          : { replacementValue: input.replacementValue }),
      },
    ],
  });
}

function shareOf(terms: LossFactsTerms, band: LossSeverityBand): number {
  const share = terms.severitySharePpm?.[band];
  if (share === undefined) {
    const defaults: Record<LossSeverityBand, number> = {
      minor: 50_000,
      moderate: 200_000,
      severe: 500_000,
      catastrophic: 1_000_000,
    };
    return defaults[band] / 1_000_000;
  }
  return share / 1_000_000;
}

/** The loss payloads for the hits, one per hit, in settlement order. */
export function hazardLosses(input: {
  readonly hits: readonly HazardHit[];
  readonly losses: (hit: HazardHit) => LossFact;
}): readonly LossRecordedPayload[] {
  return input.hits.map((hit) => ({ loss: input.losses(hit) }));
}

/** Exposed for the tests: the law spec a two-hazard definition carries for one kind. */
export function hazardSpec(
  terms: HazardPhysicsTerms,
  kind: 'fire' | 'work-injury',
): HazardRateSpec {
  return kind === 'fire' ? terms.fire : terms.workInjury;
}
