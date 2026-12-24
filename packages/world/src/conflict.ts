/**
 * Versioned town-conflict policy. The
 * world adjudicates every consequence — grievance issuance, hit, damage, and
 * social fallout are deterministic rules; no death (the lifecycle epic owns
 * that). Opt-in via the town-conflict switch: without the policy every
 * conflict command is rejected and no conflict state exists.
 *
 * The canonical Agent path is opt-in with the same switch: conflict records
 * enter the bounded decision view before its proposer can nominate an action,
 * while this world policy remains the only authority that can issue a
 * grievance or settle damage and fallout.
 */
export type TownConflictPolicy = {
  readonly policyVersion: string;
  /** Attack grievance: attacker→target relationScore must be below this. */
  readonly grievanceRelationThreshold: number;
  readonly baseDamage: number;
  /** Damage bonus per attacker energy point. */
  readonly attackerEnergyDamageFactor: number;
  /** Damage reduction per target energy point. */
  readonly targetEnergyDefenseFactor: number;
  readonly minDamage: number;
  readonly maxDamage: number;
  /** Energy the attacker spends per attack. */
  readonly attackerEnergyCost: number;
  /** Health floor after an attack — attacks incapacitate, never kill. */
  readonly minHealthAfterAttack: number;
  /** Fraction of the hostility deltas witnesses apply against the attacker. */
  readonly witnessAttitudePenaltyScale: number;
  /**
   * Optional wellbeing grievance shift (town-wellbeing interlock): when the
   * attacker carries a settled wellbeing, the strained-relation threshold
   * shifts by maxShift × (50 − wellbeing)/50 — distressed attackers lash out
   * at merely neutral relations, thriving ones need genuine hostility.
   * Betrayal evidence is never affected. Absent keeps the static threshold,
   * byte-for-byte identical to legacy runs.
   */
  readonly wellbeingGrievanceShift?: {
    readonly maxShift: number;
  };
};
