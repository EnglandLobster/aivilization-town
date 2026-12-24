export type PhysiologicalState = {
  readonly energy: number;
  readonly satiety: number;
  readonly health: number;
};

export type ResidentialPhysiologyCap = {
  readonly residentialTier: number;
  readonly maxEnergy: number;
  readonly maxSatiety: number;
  readonly maxHealth: number;
};

export type ResidentialPhysiologyCapPolicy = {
  readonly caps: readonly ResidentialPhysiologyCap[];
};

export type ResidentialPhysiologyCapDecision =
  | {
      readonly status: 'accepted';
      readonly cap: ResidentialPhysiologyCap;
    }
  | {
      readonly status: 'rejected';
      readonly reason: 'cap-missing' | 'policy-invalid';
      readonly detail: string;
    };

export type HealthRecoveryInput = PhysiologicalState & {
  readonly durationSeconds: number;
  readonly healthRecoveryPerSecond: number;
  readonly maxHealth: number;
};

export type SleepDeprivationHealthDecayPolicy = {
  readonly energyThreshold: number;
  readonly healthDecayPerSecond: number;
  readonly minHealth: number;
  /**
   * resident-vitality-v1 only: health lost per second while satiety is 0, integrated with the
   * low-energy loss by `advanceElapsedPhysiology`. Absent: hunger costs no health.
   */
  readonly hungerHealthDecayPerSecond?: number;
};

/**
 * Passive per-hour physiological decay rates applied while time advances
 * (town-calendar-v1 sub-configuration). Linear and clamped at zero, hence
 * strictly additive across settlement intervals: decaying by a merged window
 * equals decaying interval by interval exactly, even across the zero floor.
 * Health is never touched by passive decay.
 */
export type PassivePhysiologicalDecayPolicy = {
  readonly energyPerHour: number;
  readonly satietyPerHour: number;
};

type StochasticIllnessPolicyParameters = {
  readonly illnessProbabilityPercentPerHour: number;
  readonly healthDamage: number;
  readonly minHealth: number;
};

/**
 * v2 policies declare a fixed simulation-time roll grid. The second branch is
 * the public compatibility shape for pre-versioned manifests; it deliberately
 * retains their command-scoped settlement semantics.
 */
export type StochasticIllnessPolicy = StochasticIllnessPolicyParameters &
  (
    | {
        readonly policyVersion: string;
        readonly settlementCadenceMs: number;
      }
    | {
        readonly policyVersion?: never;
        readonly settlementCadenceMs?: never;
      }
  );

export function assertValidStochasticIllnessPolicy(policy: StochasticIllnessPolicy): void {
  if (policy.policyVersion !== undefined && policy.policyVersion.trim().length === 0) {
    throw new Error('stochastic illness policyVersion must not be empty when provided');
  }
  if (policy.settlementCadenceMs !== undefined) {
    assertPositiveInteger(policy.settlementCadenceMs, 'stochastic illness settlementCadenceMs');
  }
  assertNonNegativeFinite(
    policy.illnessProbabilityPercentPerHour,
    'illnessProbabilityPercentPerHour',
  );
  if (policy.illnessProbabilityPercentPerHour > 100) {
    throw new Error('illnessProbabilityPercentPerHour must not exceed 100');
  }
  assertNonNegativeFinite(policy.healthDamage, 'healthDamage');
  assertNonNegativeFinite(policy.minHealth, 'minHealth');
}

export function applyHealthRecovery(input: HealthRecoveryInput): PhysiologicalState {
  assertNonNegativeFinite(input.energy, 'energy');
  assertNonNegativeFinite(input.satiety, 'satiety');
  assertNonNegativeFinite(input.health, 'health');
  assertNonNegativeFinite(input.durationSeconds, 'durationSeconds');
  assertNonNegativeFinite(input.healthRecoveryPerSecond, 'healthRecoveryPerSecond');
  assertPositiveFinite(input.maxHealth, 'maxHealth');

  return {
    energy: input.energy,
    satiety: input.satiety,
    health: Math.min(
      input.maxHealth,
      input.health + input.durationSeconds * input.healthRecoveryPerSecond,
    ),
  };
}

export function resolveResidentialPhysiologyCap(input: {
  readonly residentialTier: number;
  readonly policy: ResidentialPhysiologyCapPolicy;
}): ResidentialPhysiologyCapDecision {
  if (!Number.isInteger(input.residentialTier) || input.residentialTier <= 0) {
    return rejectResidentialPhysiologyCap(
      'policy-invalid',
      'residentialTier must be a positive integer',
    );
  }

  const cap = input.policy.caps.find(
    (candidate) => candidate.residentialTier === input.residentialTier,
  );
  if (cap === undefined) {
    return rejectResidentialPhysiologyCap(
      'cap-missing',
      `missing physiology cap for residential tier ${input.residentialTier}`,
    );
  }

  if (!Number.isInteger(cap.residentialTier) || cap.residentialTier <= 0) {
    return rejectResidentialPhysiologyCap(
      'policy-invalid',
      'residentialTier must be a positive integer',
    );
  }
  const invalidMax = findInvalidResidentialPhysiologyCapMax(cap);
  if (invalidMax !== undefined) {
    return rejectResidentialPhysiologyCap('policy-invalid', `${invalidMax} must be positive`);
  }

  return { status: 'accepted', cap };
}

function rejectResidentialPhysiologyCap(
  reason: 'cap-missing' | 'policy-invalid',
  detail: string,
): ResidentialPhysiologyCapDecision {
  return { status: 'rejected', reason, detail };
}

function findInvalidResidentialPhysiologyCapMax(
  cap: ResidentialPhysiologyCap,
): 'maxEnergy' | 'maxSatiety' | 'maxHealth' | undefined {
  if (!Number.isFinite(cap.maxEnergy) || cap.maxEnergy <= 0) {
    return 'maxEnergy';
  }
  if (!Number.isFinite(cap.maxSatiety) || cap.maxSatiety <= 0) {
    return 'maxSatiety';
  }
  if (!Number.isFinite(cap.maxHealth) || cap.maxHealth <= 0) {
    return 'maxHealth';
  }
  return undefined;
}

function assertNonNegativeFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be non-negative`);
  }
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be positive`);
  }
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
}
