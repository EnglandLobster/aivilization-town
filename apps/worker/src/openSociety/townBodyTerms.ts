import type {
  OpenAgentBodyPolicy,
  OpenAgentInterruptsPolicy,
  OpenAgentReadableTimePolicy,
  OpenAgentRoutinesPolicy,
} from '@aivilization/agent-runtime';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Stage 1 defaults for the resident body layer (resident-body-v1, resident-routines-v1 and
 * resident-interrupts-v1). These are repository choices, not measurements; a town definition's
 * own terms win when it has them, and the values a town was founded with are recorded in its
 * manifest. Keeping them here (not in `@aivilization/content`) leaves every v0 content table and
 * digest byte-for-byte unchanged.
 *
 * The body thresholds are the same downward crossings the world already uses: v0's physiological
 * critical thresholds are satiety/energy/health 20 (the scenario's physiology seed, assembled into
 * `policies.criticalThresholds` by `aivilizationWorldPolicies.ts`), and the hourly checkpoint is
 * the repository's initial safe-point interval (handover delay bound = interval + wake-grid
 * quantum).
 *
 * Evidence level: `脚本` (scripted tests), like every stage 1 deliverable.
 */
export const TOWN_BODY_TERMS = {
  /** One intent holds at most twelve legs and stays valid for two days; two hours on foot reach any place of a county town, bus or no bus. */
  body: {
    version: 'resident-body-v1',
    maxLegs: 12,
    maxIntentLifetimeMs: 2 * DAY,
    maxWalkLegMs: 2 * HOUR,
  } satisfies OpenAgentBodyPolicy,
  /** Eight routines, six legs each; `open-shop` is reserved and refused in v1. */
  routines: {
    version: 'resident-routines-v1',
    maxRoutines: 8,
    maxLegsPerRoutine: 6,
    kinds: ['eat', 'sleep', 'commute-work', 'watch'],
  } satisfies OpenAgentRoutinesPolicy,
  /** Hourly safe points, twelve checkpoint wakes a day, the day's reflection at 20:00. */
  interrupts: {
    version: 'resident-interrupts-v1',
    checkpointIntervalMs: HOUR,
    maxCheckpointWakesPerDay: 12,
    maxPendingSignals: 20,
    reflectionDayFraction: 20 / 24,
    bodyThresholds: { satiety: 20, energy: 20, health: 20 },
  } satisfies OpenAgentInterruptsPolicy,
  /** Only a label beside milliseconds; the town calendar supplies the day length. */
  readableTime: {
    version: 'resident-readable-time-v1',
  } satisfies OpenAgentReadableTimePolicy,
} as const;
