/**
 * `life-course-v2` contract (W2a.1): ages, life stages, birth, guardianship, the brain threshold
 * and retirement (RFC §4 D8).
 *
 * A resident enters only by birth or immigration and leaves only by death or out-migration. Birth is
 * decided by both registered partners; a child is a body without a brain until it reaches the
 * definition's threshold, when it gains a light brain deterministically. Retirement is an age law
 * that triggers the definition's pension schedule. None of these mechanisms live here; this file
 * fixes their shapes and structural checks only.
 */

export const LIFE_COURSE_VERSION = 'life-course-v2' as const;
export type LifeCourseVersion = typeof LIFE_COURSE_VERSION;

/** Life stages W2a names. `retired` is a status, not a stage (a retired elder stays an elder). */
export const LIFE_STAGES = ['infant', 'child', 'adolescent', 'adult', 'elder'] as const;
export type LifeStage = (typeof LIFE_STAGES)[number];

/** One stage's age window in simulation days; the last stage has no upper bound. */
export type LifeStageRule = {
  readonly stage: LifeStage;
  readonly minAgeDays: number;
  readonly maxAgeDays?: number;
};

/** The birth procedure: both partners consent, gestation has a real physical and money cost. */
export type BirthProcedure = {
  readonly version: 'birth-procedure-v1';
  readonly gestationDays: number;
  readonly requiresBothPartners: true;
  /** The child is registered through the family register, not created from code. */
  readonly registersNewResident: true;
};

/** Statutory guardianship: the source is `statutory` in the charter kernel. */
export type Guardianship = {
  readonly guardianId: string;
  readonly wardId: string;
  readonly source: 'statutory';
  readonly from: number;
};

/** The age at which a child gains a light brain; deterministic, from the definition. */
export type BrainThreshold = {
  readonly ageDays: number;
  readonly profile: 'light';
};

/** Retirement age and the pension schedule it triggers (the schedule is Track V's port). */
export type RetirementRule = {
  readonly retirementAgeDays: number;
  readonly pensionScheduleId: string;
};

/** The definition's whole life-course terms. */
export type LifeCourseTerms = {
  readonly version: LifeCourseVersion;
  readonly stages: readonly LifeStageRule[];
  readonly birth: BirthProcedure;
  readonly brainThreshold: BrainThreshold;
  readonly retirement: RetirementRule;
};

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isDay = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** True when `value` is a frozen life stage. */
export function isLifeStage(value: unknown): value is LifeStage {
  return (LIFE_STAGES as readonly unknown[]).includes(value);
}

/** Throws `invalid-life-course:<detail>`. */
export function assertLifeCourseTerms(terms: LifeCourseTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-life-course:shape');
  if (terms.version !== LIFE_COURSE_VERSION)
    throw new Error(`invalid-life-course:version:${String(terms.version)}`);
  if (!isArrayOf(terms.stages) || terms.stages.length !== LIFE_STAGES.length)
    throw new Error('invalid-life-course:stages');
  const stages = new Set<string>();
  let previousMax = -1;
  for (const rule of terms.stages) {
    if (!isRecord(rule)) throw new Error('invalid-life-course:stage');
    if (!isLifeStage(rule.stage))
      throw new Error(`invalid-life-course:stage:${String(rule.stage)}`);
    if (stages.has(rule.stage))
      throw new Error(`invalid-life-course:stage:duplicate:${rule.stage}`);
    stages.add(rule.stage);
    if (!isDay(rule.minAgeDays) || rule.minAgeDays < previousMax)
      throw new Error(`invalid-life-course:stage:window:${rule.stage}`);
    if (rule.maxAgeDays !== undefined) {
      if (!isDay(rule.maxAgeDays) || rule.maxAgeDays <= rule.minAgeDays)
        throw new Error(`invalid-life-course:stage:window:${rule.stage}`);
      previousMax = rule.maxAgeDays;
    }
  }
  if (!isRecord(terms.birth) || terms.birth.version !== 'birth-procedure-v1')
    throw new Error('invalid-life-course:birth');
  if (!Number.isSafeInteger(terms.birth.gestationDays) || terms.birth.gestationDays <= 0)
    throw new Error('invalid-life-course:birth:gestation');
  if (terms.birth.requiresBothPartners !== true)
    throw new Error('invalid-life-course:birth:partners');
  if (terms.birth.registersNewResident !== true)
    throw new Error('invalid-life-course:birth:registration');
  if (!isRecord(terms.brainThreshold) || !isDay(terms.brainThreshold.ageDays))
    throw new Error('invalid-life-course:brain-threshold');
  if (terms.brainThreshold.profile !== 'light')
    throw new Error('invalid-life-course:brain-threshold:profile');
  if (!isRecord(terms.retirement) || !isDay(terms.retirement.retirementAgeDays))
    throw new Error('invalid-life-course:retirement');
  if (!isName(terms.retirement.pensionScheduleId))
    throw new Error('invalid-life-course:retirement:schedule');
  if (terms.retirement.retirementAgeDays <= terms.brainThreshold.ageDays)
    throw new Error('invalid-life-course:retirement-before-brain');
}

/** Throws `invalid-guardianship:<detail>`. */
export function assertGuardianship(guardianship: Guardianship): void {
  if (!isRecord(guardianship)) throw new Error('invalid-guardianship:shape');
  if (!isName(guardianship.guardianId) || !isName(guardianship.wardId))
    throw new Error('invalid-guardianship:party');
  if (guardianship.guardianId === guardianship.wardId) throw new Error('invalid-guardianship:self');
  if (guardianship.source !== 'statutory') throw new Error('invalid-guardianship:source');
  if (!isDay(guardianship.from)) throw new Error('invalid-guardianship:from');
}
