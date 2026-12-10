/**
 * `loss-facts-v1` body consequences (Track R1, RFC W2b §4 D6).
 *
 * A loss fact names a finite severity band; this module turns that band into the body's health
 * loss and an incapacity horizon. It never decides life or death: that stays only in the existing
 * `resident-vitality-v1` path. The consequence is bounded (`healthLost ∈ [0, 1]`) and monotone in
 * severity, so a higher band never heals a body.
 *
 * Pure: no clock, randomness or I/O. The town definition may override the table; the default is a
 * versioned policy constant, not a magic number in a handler.
 */
export const INJURY_POLICY_VERSION = 'injury-v1' as const;
export type InjuryPolicyVersion = typeof INJURY_POLICY_VERSION;

export const INJURY_SEVERITIES = ['minor', 'moderate', 'severe', 'catastrophic'] as const;
export type InjurySeverity = (typeof INJURY_SEVERITIES)[number];

export type InjuryRule = {
  /** The share of a full health bar lost by this band, `[0, 1]`. */
  readonly healthLost: number;
  /** Whole simulated days the body cannot work at full capacity. */
  readonly incapacityDays: number;
};

export type InjuryTerms = {
  readonly version: typeof INJURY_POLICY_VERSION;
  readonly rules: Readonly<Record<InjurySeverity, InjuryRule>>;
};

/**
 * The default physiology health scale: the W1/v0 cap is one hundred health points, and the frozen
 * loss fact carries a share in `[0, 1]`. A town whose caps differ supplies its own maximum.
 */
export const INJURY_HEALTH_MAX = 100;

/** The default table. It is definition-overridable through `Loss`/injury terms. */
export const DEFAULT_INJURY_TERMS: InjuryTerms = {
  version: INJURY_POLICY_VERSION,
  rules: {
    minor: { healthLost: 0.05, incapacityDays: 1 },
    moderate: { healthLost: 0.2, incapacityDays: 7 },
    severe: { healthLost: 0.5, incapacityDays: 45 },
    catastrophic: { healthLost: 1, incapacityDays: 180 },
  },
};

export type InjuryConsequence = {
  readonly version: typeof INJURY_POLICY_VERSION;
  readonly severity: InjurySeverity;
  readonly healthLost: number;
  readonly incapacityDays: number;
};

const isNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Throws `invalid-injury-terms:<detail>`. */
export function assertInjuryTerms(terms: InjuryTerms): void {
  if (terms === null || typeof terms !== 'object') throw new Error('invalid-injury-terms:shape');
  if (terms.version !== INJURY_POLICY_VERSION) throw new Error('invalid-injury-terms:version');
  if (terms.rules === null || typeof terms.rules !== 'object')
    throw new Error('invalid-injury-terms:rules');
  for (const severity of INJURY_SEVERITIES) {
    const rule = terms.rules[severity];
    if (rule === undefined) throw new Error(`invalid-injury-terms:missing:${severity}`);
    if (!isNonNegative(rule.healthLost) || rule.healthLost > 1)
      throw new Error(`invalid-injury-terms:health:${severity}`);
    if (!Number.isSafeInteger(rule.incapacityDays) || rule.incapacityDays < 0)
      throw new Error(`invalid-injury-terms:days:${severity}`);
  }
}

/** The bounded consequence for one band; the caller books it and never guesses a number. */
export function injuryConsequence(
  severity: InjurySeverity,
  terms: InjuryTerms = DEFAULT_INJURY_TERMS,
): InjuryConsequence {
  assertInjuryTerms(terms);
  const rule = terms.rules[severity];
  return {
    version: INJURY_POLICY_VERSION,
    severity,
    healthLost: rule.healthLost,
    incapacityDays: rule.incapacityDays,
  };
}

/**
 * Applies a consequence to a health reading; the result never leaves `[0, current]`. The committed
 * share is scaled by the body's own maximum, so a 0.2 band removes 20 of 100 points, not 0.2.
 */
export function applyInjuryToHealth(
  health: number,
  consequence: InjuryConsequence,
  maxHealth: number = INJURY_HEALTH_MAX,
): number {
  if (!isNonNegative(health)) throw new Error('invalid-injury:health');
  if (!isNonNegative(maxHealth) || maxHealth <= 0) throw new Error('invalid-injury:max-health');
  return Math.max(0, health - consequence.healthLost * maxHealth);
}
