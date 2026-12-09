/**
 * `interrupt-filter-v1` golden-town v2 scenario (Track C script evidence).
 *
 * The 24-person fixture's opening relations seed a resident's exception list with family only.
 * During one sleep window three ordinary private messages wait, a family message wakes at once,
 * a ward-in-danger emergency wakes even though the sender is not on the list, and a court summons
 * does too; all held messages go out together at natural wake. No text is classified by the code:
 * the emergency category is explicit data on the source.
 *
 * Script evidence only: no model, no resident turn, no claim about a mature run.
 */
import { EMERGENCY_CATEGORIES, type EmergencyCategory } from '@aivilization/society';
import {
  createInterruptFilterPort,
  decideSleepFilter,
  editInterruptFilterPreferences,
  interruptPreferencesFromRelations,
  type SleepFilterDecision,
} from '../interrupts/interruptFilter';
import { w2aCountyFixture } from '../goldenTown/w2aCountyFixture';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const INTERRUPT_FILTER_SCENARIO_VERSION = 'interrupt-filter-v1-scenario' as const;

export type FilterScenarioMessage = {
  readonly id: string;
  readonly senderId: string;
  readonly at: number;
  readonly category: EmergencyCategory | 'ordinary';
  readonly decision: SleepFilterDecision;
};

export type InterruptFilterScenario = {
  readonly version: typeof INTERRUPT_FILTER_SCENARIO_VERSION;
  readonly evidence: 'scripted-fixture';
  readonly people: number;
  readonly residentId: string;
  readonly exceptions: readonly string[];
  readonly sleepEnd: number;
  readonly messages: readonly FilterScenarioMessage[];
  readonly woken: readonly string[];
  readonly batched: readonly string[];
  readonly batchDeliverAt: readonly number[];
  readonly portWakesFamily: boolean;
  readonly portWakesEmergency: boolean;
  readonly portWakesOrdinary: boolean;
  readonly editedRevision: number;
  readonly editedExceptions: readonly string[];
};

const RESIDENT = 'r-chen-dashan';
const FAMILY_MESSAGE = 'msg-family-1';
const ORDINARY_MESSAGES = ['msg-work-1', 'msg-work-2', 'msg-work-3'] as const;
const EMERGENCY_MESSAGE = 'msg-ward-1';
const COURT_MESSAGE = 'msg-court-1';

/** Run the pure filter scenario. */
export function runInterruptFilterScenario(): InterruptFilterScenario {
  const fixture = w2aCountyFixture();
  const preferences = interruptPreferencesFromRelations({
    residentId: RESIDENT,
    relations: fixture.relations,
  });
  const sleepStart = 22 * HOUR;
  const sleepEnd = 30 * HOUR; // 06:00 next day
  const decisions: FilterScenarioMessage[] = [];
  const decide = (
    id: string,
    senderId: string,
    at: number,
    category: EmergencyCategory | 'ordinary',
  ) => {
    const decision = decideSleepFilter({
      preferences,
      senderId,
      category: category === 'ordinary' ? undefined : category,
      asleep: at > sleepStart && at < sleepEnd,
      at,
      sleepEnd,
      wakeGridQuantumMs: 5 * MINUTE,
    });
    decisions.push({ id, senderId, at, category, decision });
  };
  decide(ORDINARY_MESSAGES[0], 'r-wu-tang', 23 * HOUR, 'ordinary');
  decide(ORDINARY_MESSAGES[1], 'r-wu-tang', 23 * HOUR + 30 * MINUTE, 'ordinary');
  decide(ORDINARY_MESSAGES[2], 'r-zheng-xiaopu', 25 * HOUR, 'ordinary');
  decide(FAMILY_MESSAGE, 'r-chen-xiaoman', 24 * HOUR + 30 * MINUTE, 'ordinary');
  decide(EMERGENCY_MESSAGE, 'r-li-qi', 26 * HOUR, 'ward-in-danger');
  decide(COURT_MESSAGE, 'r-zhao-gongzhi', 27 * HOUR, 'court-summons');

  const woken = decisions
    .filter((entry) => entry.decision.action === 'wake')
    .map((entry) => entry.id)
    .sort();
  const batched = decisions
    .filter((entry) => entry.decision.action === 'hold')
    .map((entry) => entry.id)
    .sort();
  const batchDeliverAt = [
    ...new Set(
      decisions
        .filter((entry) => entry.decision.action === 'hold')
        .map((entry) => entry.decision.deliverAt),
    ),
  ].sort((left, right) => left - right);

  const port = createInterruptFilterPort({
    version: 'resident-interrupts-v1',
    checkpointIntervalMs: HOUR,
    maxCheckpointWakesPerDay: 4,
    maxPendingSignals: 20,
    reflectionDayFraction: 0.5,
    bodyThresholds: { satiety: 10, energy: 10, health: 10 },
    interruptFilter: {
      version: 'interrupt-filter-v1',
      preferences: [preferences],
      sourceCategories: { 'household-care': 'ward-in-danger' },
    },
  });
  const edited = editInterruptFilterPreferences(preferences, {
    addExceptionIds: ['r-wu-tang'],
    removeExceptionIds: ['r-chen-ya'],
    addEmergencyCategories: ['court-summons'],
  });
  return {
    version: INTERRUPT_FILTER_SCENARIO_VERSION,
    evidence: 'scripted-fixture',
    people: fixture.people.length,
    residentId: RESIDENT,
    exceptions: preferences.exceptionIds,
    sleepEnd,
    messages: decisions,
    woken,
    batched,
    batchDeliverAt,
    portWakesFamily: port.shouldWake({
      residentId: RESIDENT,
      senderId: 'r-chen-xiaoman',
      category: 'ordinary',
      asleep: true,
    }),
    portWakesEmergency: port.shouldWake({
      residentId: RESIDENT,
      senderId: 'r-li-qi',
      category: 'ward-in-danger',
      asleep: true,
    }),
    portWakesOrdinary: port.shouldWake({
      residentId: RESIDENT,
      senderId: 'r-wu-tang',
      category: 'ordinary',
      asleep: true,
    }),
    editedRevision: edited.revision,
    editedExceptions: edited.exceptionIds,
  };
}

/** The closed emergency set the filter accepts; exported so the test pins the contract. */
export const INTERRUPT_FILTER_EMERGENCY_CATEGORIES: readonly EmergencyCategory[] =
  EMERGENCY_CATEGORIES;
