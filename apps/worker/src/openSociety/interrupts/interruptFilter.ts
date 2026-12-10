/**
 * `interrupt-filter-v1` sleep-integrity filter (Track C, RFC §4 D17).
 *
 * While a resident sleeps, only the people on their own exception list and the closed emergency
 * categories may wake them. Every other message is held and delivered in one batch when sleep ends
 * naturally; nothing is dropped. The exception list belongs to the person and starts from their
 * past family relations; the code never decides who matters and never reads message text to
 * classify anyone.
 *
 * This module is pure. The single call site is `interruptDelivery.ts`; with the filter policy
 * absent, delivery is the historical path byte for byte.
 */
import {
  INTERRUPT_FILTER_POLICY_VERSION,
  type OpenAgentInterruptFilterPolicy,
  type OpenAgentInterruptsPolicy,
} from '@aivilization/agent-runtime';
import {
  EMERGENCY_CATEGORIES,
  INTERRUPT_FILTER_VERSION,
  type EmergencyCategory,
  type InterruptFilterPreferences,
} from '@aivilization/society';
import type { InterruptFilterPort } from '@aivilization/world';
import type { OpenSocietyState } from '../types';
import type { InterruptSignal } from './interruptTypes';

export const INTERRUPT_FILTER_DEFAULT_THRESHOLD = 0.2;

/** The person's filter with no exceptions yet; a town seeds it from family relations. */
export function emptyInterruptFilterPreferences(residentId: string): InterruptFilterPreferences {
  return {
    version: INTERRUPT_FILTER_VERSION,
    residentId,
    exceptionIds: [],
    emergencyCategories: [...EMERGENCY_CATEGORIES],
    revision: 1,
  };
}

/**
 * Seed a person's exception list from their existing family relations (the past-relation fact).
 * Only `family` edges become exceptions; colleagues, neighbours and counterparties do not. The
 * person can edit the result at any wake.
 */
export function interruptPreferencesFromRelations(input: {
  readonly residentId: string;
  readonly relations: readonly {
    readonly fromId: string;
    readonly toId: string;
    readonly kind: string;
  }[];
  readonly revision?: number;
}): InterruptFilterPreferences {
  const exceptionIds = new Set<string>();
  for (const relation of input.relations) {
    if (relation.kind !== 'family') continue;
    if (relation.fromId === input.residentId) exceptionIds.add(relation.toId);
    if (relation.toId === input.residentId) exceptionIds.add(relation.fromId);
  }
  exceptionIds.delete(input.residentId);
  return {
    version: INTERRUPT_FILTER_VERSION,
    residentId: input.residentId,
    exceptionIds: [...exceptionIds].sort((left, right) => left.localeCompare(right, 'en')),
    emergencyCategories: [...EMERGENCY_CATEGORIES],
    revision: input.revision ?? 1,
  };
}

/**
 * The person edits their own list: add or remove people and choose which closed emergency
 * categories may interrupt them. Each edit is a new revision; the content is theirs alone.
 */
export function editInterruptFilterPreferences(
  preferences: InterruptFilterPreferences,
  change: {
    readonly addExceptionIds?: readonly string[];
    readonly removeExceptionIds?: readonly string[];
    readonly addEmergencyCategories?: readonly EmergencyCategory[];
    readonly removeEmergencyCategories?: readonly EmergencyCategory[];
  },
): InterruptFilterPreferences {
  const exceptions = new Set(preferences.exceptionIds);
  for (const id of change.addExceptionIds ?? []) {
    if (id === preferences.residentId) throw new Error('invalid-interrupt-filter:self-exception');
    exceptions.add(id);
  }
  for (const id of change.removeExceptionIds ?? []) exceptions.delete(id);
  const categories = new Set(preferences.emergencyCategories);
  for (const category of change.addEmergencyCategories ?? []) categories.add(category);
  for (const category of change.removeEmergencyCategories ?? []) categories.delete(category);
  return {
    ...preferences,
    exceptionIds: [...exceptions].sort((left, right) => left.localeCompare(right, 'en')),
    emergencyCategories: EMERGENCY_CATEGORIES.filter((category) => categories.has(category)),
    revision: preferences.revision + 1,
  };
}

/**
 * The sources that are an emergency by their own nature: the sleeper's own body crossing a
 * threshold, and a ward in their care. Every other source is ordinary while asleep.
 */
export const INTERRUPT_FILTER_SOURCE_CATEGORIES: Readonly<Record<string, EmergencyCategory>> = {
  'body-threshold': 'medical-emergency',
  'household-care': 'ward-in-danger',
};

/**
 * The town's filter policy from its definition (`w2.interruptFilter`, W2a soak §6.2): the seeded
 * person keeps the definition's list; everyone else starts from their founding family
 * (`acquaintances` are household members) with every emergency category accepted. Each person
 * edits their own list later through `interrupt.preferences`.
 */
export function interruptFilterPolicyForTown(
  seed: InterruptFilterPreferences,
  residents: readonly { readonly id: string; readonly acquaintances?: readonly string[] }[],
): OpenAgentInterruptFilterPolicy {
  return {
    version: INTERRUPT_FILTER_POLICY_VERSION,
    preferences: residents.map((resident) =>
      resident.id === seed.residentId
        ? seed
        : {
            ...emptyInterruptFilterPreferences(resident.id),
            exceptionIds: [...new Set(resident.acquaintances ?? [])]
              .filter((id) => id !== resident.id)
              .sort((left, right) => left.localeCompare(right, 'en')),
          },
    ),
    sourceCategories: { ...INTERRUPT_FILTER_SOURCE_CATEGORIES },
  };
}

/** The filter policy, or undefined when the town runs the historical path. */
export function interruptFilterPolicyOf(
  policy: OpenAgentInterruptsPolicy | undefined,
): OpenAgentInterruptFilterPolicy | undefined {
  return policy?.interruptFilter;
}

/**
 * The person's current list: their own committed edit (`edited`, the state's
 * `interruptPreferences`) when they made one, otherwise the town's seeded list.
 */
export function interruptPreferencesOf(
  policy: OpenAgentInterruptsPolicy | undefined,
  residentId: string,
  edited?: Readonly<Record<string, InterruptFilterPreferences>>,
): InterruptFilterPreferences | undefined {
  return (
    edited?.[residentId] ??
    policy?.interruptFilter?.preferences.find((preference) => preference.residentId === residentId)
  );
}

/**
 * The sender of a signal, read from committed facts only: a direct message's author, an in-person
 * speaker, or nothing. The filter never guesses from text.
 */
export function interruptSenderOf(
  state: OpenSocietyState,
  signal: Pick<InterruptSignal, 'type' | 'key' | 'senderId'>,
  effects?: {
    readonly informationEvents?: readonly {
      readonly type: string;
      readonly message?: { readonly id: string; readonly senderId?: string };
    }[];
  },
): string | undefined {
  if (signal.senderId !== undefined) return signal.senderId;
  if (signal.type === 'addressed' && signal.key.startsWith('message:')) {
    const messageId = signal.key.slice('message:'.length);
    const committed = state.information.messages[messageId]?.senderId;
    if (committed !== undefined) return committed;
    for (const event of effects?.informationEvents ?? [])
      if (event.type === 'MessageSent' && event.message?.id === messageId)
        return event.message.senderId;
    return;
  }
  if (signal.type === 'in-person' && signal.key.startsWith('speaker:'))
    return signal.key.slice('speaker:'.length);
  return;
}

/** The closed emergency category a source declares, or undefined (`ordinary`). */
export function interruptCategoryOf(
  policy: OpenAgentInterruptsPolicy | undefined,
  signal: Pick<InterruptSignal, 'type' | 'category'>,
): EmergencyCategory | undefined {
  if (signal.category !== undefined) return signal.category;
  return policy?.interruptFilter?.sourceCategories?.[signal.type];
}

export type SleepFilterDecision =
  | { readonly action: 'wake'; readonly deliverAt: number; readonly category?: EmergencyCategory }
  | { readonly action: 'hold'; readonly deliverAt: number };

const align = (at: number, quantumMs: number | undefined): number =>
  quantumMs === undefined ? at : Math.ceil(at / quantumMs) * quantumMs;

/**
 * Decide whether this signal may wake the sleeper. An exception sender or an accepted emergency
 * category wakes at `at`; everything else is held until `sleepEnd`, aligned to the wake grid. If
 * the resident is awake, the decision is `wake` at `at` and the caller keeps its normal schedule.
 */
export function decideSleepFilter(input: {
  readonly preferences: InterruptFilterPreferences | undefined;
  readonly senderId: string | undefined;
  readonly category: EmergencyCategory | undefined;
  readonly asleep: boolean;
  readonly at: number;
  readonly sleepEnd: number | undefined;
  readonly wakeGridQuantumMs: number | undefined;
}): SleepFilterDecision {
  if (!input.asleep) return { action: 'wake', deliverAt: input.at };
  const preferences = input.preferences;
  if (
    preferences !== undefined &&
    input.senderId !== undefined &&
    preferences.exceptionIds.includes(input.senderId)
  )
    return {
      action: 'wake',
      deliverAt: input.at,
      ...(input.category === undefined ? {} : { category: input.category }),
    };
  if (
    input.category !== undefined &&
    preferences !== undefined &&
    preferences.emergencyCategories.includes(input.category)
  )
    return { action: 'wake', deliverAt: input.at, category: input.category };
  const end = input.sleepEnd ?? input.at;
  return { action: 'hold', deliverAt: align(Math.max(input.at, end), input.wakeGridQuantumMs) };
}

/**
 * The real wake-filter port: answers from the person's preferences and the explicit emergency
 * category the caller passes. It is the binding of `w2aPorts.ts`'s `InterruptFilterPort` for a
 * running town; the deterministic double in `w2aPorts.ts` stays the test contract.
 */
export function createInterruptFilterPort(
  policy: OpenAgentInterruptsPolicy | undefined,
  edited?: Readonly<Record<string, InterruptFilterPreferences>>,
): InterruptFilterPort {
  return {
    shouldWake: (request) => {
      if (!request.asleep) return true;
      const preferences = interruptPreferencesOf(policy, request.residentId, edited);
      if (preferences === undefined) return false;
      if (preferences.exceptionIds.includes(request.senderId)) return true;
      return (
        request.category !== 'ordinary' &&
        preferences.emergencyCategories.includes(request.category)
      );
    },
  };
}
