export type TownConditionKind = 'soaked' | 'cold' | 'overtired' | 'hungry' | 'stressed';

export type TownConditionSeverity = 'mild' | 'moderate' | 'severe';

export type TownConditionNeed = 'eat' | 'sleep' | 'shelter' | 'warm-up' | 'see-doctor';

/**
 * Physiology-axis condition rule (town-conditions-v1). The condition triggers
 * at `moderate` severity when the axis drops below `triggerBelow`, and escalates
 * to `severe` below `severeBelow`. Derivation is a pure threshold read of the
 * durable physiology axes, so no events or stored state are involved.
 */
export type TownPhysiologyConditionConfig = {
  readonly triggerBelow: number;
  readonly severeBelow: number;
  readonly need: TownConditionNeed;
};

/**
 * Weather-exposure condition rule. `outdoorSeverityByWeather` maps a weather
 * kind to the severity an agent outdoors catches; the optional sheltered
 * variant applies to agents inside a low-tier residence (poor insulation)
 * while the listed weather holds.
 */
export type TownWeatherConditionConfig = {
  readonly outdoorSeverityByWeather: Readonly<Record<string, TownConditionSeverity>>;
  readonly shelteredSeverity?: TownConditionSeverity;
  readonly shelteredMaxResidentialTier?: number;
  readonly need: TownConditionNeed;
};

/**
 * Versioned town-condition catalog.
 * Conditions are a DERIVED view over durable physiology axes, the simulation
 * weather, and the agent's location exposure — never authoritative state.
 */
export type TownConditionsPolicy = {
  readonly policyVersion: string;
  readonly soaked: TownWeatherConditionConfig;
  readonly cold: TownWeatherConditionConfig;
  readonly overtired: TownPhysiologyConditionConfig;
  readonly hungry: TownPhysiologyConditionConfig;
  readonly stressed: TownPhysiologyConditionConfig;
};

export function assertTownConditionsPolicy(policy: TownConditionsPolicy): void {
  assertPhysiologyConditionConfig('overtired', policy.overtired);
  assertPhysiologyConditionConfig('hungry', policy.hungry);
  assertPhysiologyConditionConfig('stressed', policy.stressed);
  assertWeatherConditionConfig('soaked', policy.soaked);
  assertWeatherConditionConfig('cold', policy.cold);
}

function assertPhysiologyConditionConfig(
  kind: TownConditionKind,
  config: TownPhysiologyConditionConfig,
): void {
  if (!Number.isFinite(config.triggerBelow) || config.triggerBelow < 0) {
    throw new Error(
      `town condition ${kind} triggerBelow must be a non-negative finite number, received ${config.triggerBelow}`,
    );
  }
  if (
    !Number.isFinite(config.severeBelow) ||
    config.severeBelow < 0 ||
    config.severeBelow > config.triggerBelow
  ) {
    throw new Error(
      `town condition ${kind} severeBelow must be a non-negative finite number at most triggerBelow, received ${config.severeBelow}`,
    );
  }
}

function assertWeatherConditionConfig(
  kind: TownConditionKind,
  config: TownWeatherConditionConfig,
): void {
  const entries = Object.entries(config.outdoorSeverityByWeather);
  if (entries.length === 0) {
    throw new Error(`town condition ${kind} must list at least one trigger weather`);
  }
  for (const [weather, severity] of entries) {
    if (!isTownConditionSeverity(severity)) {
      throw new Error(`town condition ${kind} weather ${weather} has an invalid severity`);
    }
  }
  if (
    (config.shelteredSeverity === undefined) !==
    (config.shelteredMaxResidentialTier === undefined)
  ) {
    throw new Error(
      `town condition ${kind} sheltered variant requires both shelteredSeverity and shelteredMaxResidentialTier`,
    );
  }
  if (
    config.shelteredMaxResidentialTier !== undefined &&
    (!Number.isInteger(config.shelteredMaxResidentialTier) ||
      config.shelteredMaxResidentialTier < 1)
  ) {
    throw new Error(
      `town condition ${kind} shelteredMaxResidentialTier must be a positive integer, received ${config.shelteredMaxResidentialTier}`,
    );
  }
}

function isTownConditionSeverity(value: unknown): value is TownConditionSeverity {
  return value === 'mild' || value === 'moderate' || value === 'severe';
}
