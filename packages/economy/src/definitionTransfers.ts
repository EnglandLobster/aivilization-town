/**
 * Definition transfers (W1.1): the two public, resident-immutable rules that move money into the
 * town from outside: a superior government grant and remittances from household members working
 * away. Both are transfers in the balance-of-payments sense (AGENTS.md §5): they do not create
 * circulating money from nothing, and every posting must name the rule and period that produced
 * it (RFC §4 D12).
 *
 * Contract only: the posting, BoP classification and monthly fold belong to a later track.
 */

export const DEFINITION_TRANSFER_VERSION = 'definition-transfers-v1' as const;
export const DEFINITION_TRANSFER_VERSION_V2 = 'definition-transfers-v2' as const;
export type DefinitionTransferVersion =
  | typeof DEFINITION_TRANSFER_VERSION
  | typeof DEFINITION_TRANSFER_VERSION_V2;

export const DEFINITION_TRANSFER_KINDS = ['superior-grant', 'remittance'] as const;
export type DefinitionTransferKind = (typeof DEFINITION_TRANSFER_KINDS)[number];

export const TRANSFER_CADENCES = ['daily', 'monthly', 'quarterly', 'annual'] as const;
export type TransferCadence = (typeof TRANSFER_CADENCES)[number];
/** v1 schedules keep their original cadences; daily is additive in definition-transfers-v2. */
const V1_TRANSFER_CADENCES = ['monthly', 'quarterly', 'annual'] as const;

export type SuperiorAdvanceTerms = {
  readonly version: 'superior-advance-v1';
  /** Owed at most: so many days' grants. */
  readonly mostGrantDays: number;
  /** Of each day's grant, how much is held back until it is paid. */
  readonly heldBackBps: number;
};

/** One rule. Amounts are non-negative magnitudes paid in the town's currency. */
export type DefinitionTransferRule = {
  readonly ruleId: string;
  readonly kind: DefinitionTransferKind;
  readonly cadence: TransferCadence;
  /** Amount per person in the eligible population. */
  readonly perCapita?: number;
  /** Amount per filled public office. */
  readonly perOffice?: number;
  /** Whole amount when neither per-capita nor per-office applies. */
  readonly fixedAmount?: number;
  /** What a grant may be drawn on ahead of its days, when the treasury is empty. */
  readonly advance?: SuperiorAdvanceTerms;
  /** A resident household id for a remittance; absent for a grant. */
  readonly householdId?: string;
  /**
   * The founding resident whose own account receives a remittance. A town that founds its
   * households without common accounts names the household member the money reaches; absent, the
   * remittance credits the household's common account, which the town must have founded.
   */
  readonly recipientResidentId?: string;
  /** Who of the household sends a remittance, and what they are to its recipient. */
  readonly sender?: RemittanceSender;
};

export type RemittanceSender = { readonly name: string; readonly kin: string };

export type DefinitionTransferSchedule = {
  readonly version: DefinitionTransferVersion;
  readonly currency: string;
  readonly rules: readonly DefinitionTransferRule[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const amount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Throws `invalid-definition-transfer:<detail>`. */
export function assertDefinitionTransferRule(rule: DefinitionTransferRule): void {
  if (!isRecord(rule)) throw new Error('invalid-definition-transfer:shape');
  if (!isName(rule.ruleId)) throw new Error('invalid-definition-transfer:rule');
  if (!(DEFINITION_TRANSFER_KINDS as readonly unknown[]).includes(rule.kind))
    throw new Error(`invalid-definition-transfer:kind:${String(rule.kind)}`);
  if (!(TRANSFER_CADENCES as readonly unknown[]).includes(rule.cadence))
    throw new Error(`invalid-definition-transfer:cadence:${String(rule.cadence)}`);
  for (const field of ['perCapita', 'perOffice', 'fixedAmount'] as const) {
    const value = rule[field];
    if (value !== undefined && !amount(value))
      throw new Error(`invalid-definition-transfer:${field}`);
  }
  if (
    rule.perCapita === undefined &&
    rule.perOffice === undefined &&
    rule.fixedAmount === undefined
  )
    throw new Error('invalid-definition-transfer:no-amount');
  if (rule.householdId !== undefined && !isName(rule.householdId))
    throw new Error('invalid-definition-transfer:household');
  if (rule.kind === 'remittance' && rule.householdId === undefined)
    throw new Error('invalid-definition-transfer:remittance-household');
  if (rule.kind === 'superior-grant' && rule.householdId !== undefined)
    throw new Error('invalid-definition-transfer:grant-household');
  if (rule.recipientResidentId !== undefined && !isName(rule.recipientResidentId))
    throw new Error('invalid-definition-transfer:recipient');
  if (rule.kind === 'superior-grant' && rule.recipientResidentId !== undefined)
    throw new Error('invalid-definition-transfer:grant-recipient');
  const { advance } = rule;
  if (
    advance !== undefined &&
    (rule.kind !== 'superior-grant' ||
      advance.version !== 'superior-advance-v1' ||
      !(advance.mostGrantDays > 0) ||
      !(advance.heldBackBps > 0 && advance.heldBackBps <= 10_000))
  )
    throw new Error('invalid-definition-transfer:advance');
}

/** Throws `invalid-definition-transfers:<detail>`. */
export function assertDefinitionTransferSchedule(schedule: DefinitionTransferSchedule): void {
  if (!isRecord(schedule)) throw new Error('invalid-definition-transfers:shape');
  if (
    schedule.version !== DEFINITION_TRANSFER_VERSION &&
    schedule.version !== DEFINITION_TRANSFER_VERSION_V2
  )
    throw new Error(`invalid-definition-transfers:version:${String(schedule.version)}`);
  if (!isName(schedule.currency)) throw new Error('invalid-definition-transfers:currency');
  if (!isArrayOf<DefinitionTransferRule>(schedule.rules))
    throw new Error('invalid-definition-transfers:rules');
  const ids = new Set<string>();
  for (const rule of schedule.rules) {
    try {
      assertDefinitionTransferRule(rule);
      if (
        schedule.version === DEFINITION_TRANSFER_VERSION &&
        !(V1_TRANSFER_CADENCES as readonly unknown[]).includes(rule.cadence)
      )
        throw new Error('invalid-definition-transfer:cadence-daily-requires-v2');
    } catch (error) {
      throw new Error(
        `invalid-definition-transfers:${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (ids.has(rule.ruleId))
      throw new Error(`invalid-definition-transfers:duplicate-rule:${rule.ruleId}`);
    ids.add(rule.ruleId);
  }
}

/** The amount one period pays for a rule given its eligible population and filled offices. */
export function definitionTransferAmount(
  rule: DefinitionTransferRule,
  eligiblePeople: number,
  filledOffices: number,
): number {
  return (
    (rule.perCapita ?? 0) * eligiblePeople +
    (rule.perOffice ?? 0) * filledOffices +
    (rule.fixedAmount ?? 0)
  );
}
