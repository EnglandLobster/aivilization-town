/**
 * Founding habit drafts (wiring audit P2-5: `foundingRoutineDrafts` was never called, so every
 * resident opened with no habits at all). A county opening records each employee's contract: where
 * they work, which shift and how many hours a week. That is a fact of their life before the town's
 * records begin, so it is written as a draft habit of going to work. A draft never runs: the
 * resident confirms it (a line on their jobs menu) or ignores it; the decision stays theirs.
 *
 * A day shift starts at 08:00 for its week's hours over five days; split, evening and night shifts
 * are left for the resident to write themselves.
 */
import { countyG2OpeningOfDefinition } from '@aivilization/content/countyTown2024G2';
import type { TownDefinition } from '@aivilization/world';
import type { ResidentRoutine, RoutineSpec } from './routineTypes';
import { foundingRoutineDrafts } from './routineSpec';

type Contract = {
  readonly employeeId: string;
  readonly employerId: string;
  readonly employerKind: 'private' | 'public';
  readonly occupationName: string;
  readonly workplaceId: string;
  readonly weeklyHours: number;
  readonly shift: string;
};
const CONTRACTS = new WeakMap<TownDefinition, ReadonlyMap<string, Contract>>();

function contractsOf(definition: TownDefinition): ReadonlyMap<string, Contract> {
  let contracts = CONTRACTS.get(definition);
  if (contracts === undefined) {
    const opening = countyG2OpeningOfDefinition(definition);
    contracts = new Map(
      (opening?.employmentContracts ?? []).map((contract) => [contract.employeeId, contract]),
    );
    CONTRACTS.set(definition, contracts);
  }
  return contracts;
}

const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** The draft habits a resident opens with: going to work by their opening contract, if any. */
export function foundingHabitDrafts(
  definition: TownDefinition | undefined,
  residentId: string,
  locations: Readonly<Record<string, unknown>>,
): readonly ResidentRoutine[] {
  if (definition === undefined) return [];
  const contract = contractsOf(definition).get(residentId);
  if (contract === undefined || contract.shift !== 'day') return [];
  if (locations[contract.workplaceId] === undefined) return [];
  const daily = Math.min(10, Math.max(1, Math.round(contract.weeklyHours / 5)));
  const start = 8 * 60;
  const spec: RoutineSpec = {
    kind: 'commute-work',
    leaveAt: clock(start),
    workUntil: clock(start + daily * 60),
    occupationName: contract.occupationName,
    placeId: contract.workplaceId,
    travel: { mode: 'walk' },
    returnHome: true,
  };
  return foundingRoutineDrafts(residentId, [spec]);
}
