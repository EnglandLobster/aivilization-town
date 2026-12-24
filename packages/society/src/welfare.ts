/**
 * Legacy balance-floor transfer. This is intentionally separate from the paper-aligned
 * physiological safety net because currency eligibility does not prove persistent physiological
 * distress and currency is not an essential-good grant.
 */
export type SafetyNetSubsidyPolicy = {
  readonly minimumBalance: number;
  readonly maxSubsidy: number;
};

export type PhysiologicalAxis = 'satiety' | 'energy' | 'health';

export type PhysiologicalSafetyNetInventory = Readonly<Record<string, number>>;

export type PhysiologicalSafetyNetPolicy = {
  readonly policyVersion: string;
  readonly criticalThresholds: Readonly<Record<PhysiologicalAxis, number>>;
  readonly persistenceDurationMs: number;
  readonly grantCooldownMs: number;
  readonly essentialInventoryTargets: PhysiologicalSafetyNetInventory;
};

export type PhysiologicalDistressState = {
  readonly policyVersion: string;
  readonly distressStartedAt: number;
  readonly lowAxes: readonly PhysiologicalAxis[];
  readonly lastGrantedAt: number | null;
};
