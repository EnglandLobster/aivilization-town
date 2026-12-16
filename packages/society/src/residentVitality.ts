import type { PhysiologicalState } from './physiology';

/**
 * Bodies with consequences (resident-vitality-v1): physics, published as rates. With the policy a
 * body can die. What it adds to the rates a town already has:
 *
 * - hunger: while satiety is 0, health falls `hungerHealthPerHour`;
 * - exhaustion and illness keep their town rates but lose their floor, so health can reach 0;
 * - below `workMinimumHealth` a body cannot do paid work, production or construction (it can
 *   still eat, rest, be treated, speak and trade);
 * - at health 0 the resident dies at that simulated time.
 *
 * There is no relief here: the free-food safety net is off with the policy, and help is whatever
 * residents give or enact.
 */
export const RESIDENT_VITALITY_VERSION = 'resident-vitality-v1';
export const RESIDENT_VITALITY_POLICY = {
  version: RESIDENT_VITALITY_VERSION,
  hungerHealthPerHour: 2,
  workMinimumHealth: 20,
} as const;
export type ResidentVitalityPolicy = {
  readonly version: typeof RESIDENT_VITALITY_VERSION;
  readonly hungerHealthPerHour: number;
  readonly workMinimumHealth: number;
};
export type ResidentDeathCause = 'old-age' | 'starvation' | 'exhaustion' | 'illness';
/**
 * Health at or below this is 0. Body arithmetic is in doubles; a body whose loss reaches exactly
 * 0 at an instant can be a few ulps above it depending on how the time was split.
 */
export const RESIDENT_DEATH_HEALTH_TOLERANCE = 1e-9;

export function assertResidentVitalityPolicy(p: ResidentVitalityPolicy): void {
  if (
    p === null ||
    typeof p !== 'object' ||
    Object.keys(p).length !== 3 ||
    p.version !== RESIDENT_VITALITY_VERSION ||
    !Number.isFinite(p.hungerHealthPerHour) ||
    p.hungerHealthPerHour <= 0 ||
    !Number.isFinite(p.workMinimumHealth) ||
    p.workMinimumHealth < 0 ||
    p.workMinimumHealth > 100
  )
    throw Error('invalid-resident-vitality-policy');
}

/** Whether a body may work. Without the policy only a body with no health is unable. */
export function residentBodyCapable(health: number, policy?: ResidentVitalityPolicy): boolean {
  return policy ? health >= policy.workMinimumHealth : health > 0;
}

export function residentBodyDead(health: number): boolean {
  return health <= RESIDENT_DEATH_HEALTH_TOLERANCE;
}

/**
 * The harm under way when health reached 0: hunger if satiety is 0, else exhaustion if energy is
 * below its threshold, else illness (the only harm that is not continuous). Old age is not a body
 * harm: the age law writes it on the health-to-zero event, and the death settlement keeps it.
 */
export function residentDeathCause(
  body: PhysiologicalState,
  exhaustionEnergyThreshold: number,
): ResidentDeathCause {
  if (body.satiety <= 0) return 'starvation';
  if (body.energy < exhaustionEnergyThreshold) return 'exhaustion';
  return 'illness';
}

export type ResidentVitalityRates = {
  /** Net satiety and energy change per hour of what the body is doing now (negative: falling). */
  readonly satietyPerHour: number;
  readonly energyPerHour: number;
  readonly exhaustionEnergyThreshold: number;
  readonly exhaustionHealthPerHour: number;
  readonly hungerHealthPerHour: number;
};
export type ResidentVitalityProjection = {
  /** Continuous health loss under way now (illness is a chance, not a rate, and is excluded). */
  readonly healthLossPerHour: number;
  /** When health reaches 0 if the current loss continues; absent when health is not falling. */
  readonly healthZeroAt?: number;
  /** When satiety reaches 0 at the current rate; absent when it is 0 or not falling. */
  readonly satietyZeroAt?: number;
  /** When energy falls below the exhaustion threshold at the current rate. */
  readonly exhaustionAt?: number;
};

const HOUR = 3_600_000;
const after = (now: number, amount: number, perHour: number) =>
  now + Math.ceil((amount / perHour) * HOUR);

/** Facts at the current rates: no advice, no guess about what the resident will do. */
export function projectResidentVitality(
  body: PhysiologicalState,
  now: number,
  rates: ResidentVitalityRates,
): ResidentVitalityProjection {
  const hungry = body.satiety <= 0,
    exhausted = body.energy < rates.exhaustionEnergyThreshold;
  const healthLossPerHour =
    (hungry ? rates.hungerHealthPerHour : 0) + (exhausted ? rates.exhaustionHealthPerHour : 0);
  return {
    healthLossPerHour,
    ...(healthLossPerHour > 0 ? { healthZeroAt: after(now, body.health, healthLossPerHour) } : {}),
    ...(!hungry && rates.satietyPerHour < 0
      ? { satietyZeroAt: after(now, body.satiety, -rates.satietyPerHour) }
      : {}),
    ...(!exhausted && rates.energyPerHour < 0
      ? {
          exhaustionAt: after(
            now,
            body.energy - rates.exhaustionEnergyThreshold,
            -rates.energyPerHour,
          ),
        }
      : {}),
  };
}
