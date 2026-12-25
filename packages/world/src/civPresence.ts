/**
 * Where a resident is, across a civilization (W5 Wave 0, RFC W5 D6, §6 S5).
 *
 * One person is in one place. A resident who left keeps their record in their home town as a legal
 * and financial subject (accounts, property, deposits and debts all stand), but their presence is
 * `away` (sojourning or travelling) or `departed` (settled elsewhere). The slice lives in an optional
 * projection sidecar `civPresence`, written only by block Ⅱ's applier; `projection.ts` never moves.
 *
 * `isResidentPresent` is the only filter at four entries: wakes (`roundSchedule.ts`), interrupt
 * delivery, the nearby view and passive time settlement (`passiveResidentIds`). It is complete in
 * Wave 0: with no slice, or no row for a resident, it is `true`, so every town without migration
 * reads exactly as before. Blocks never edit these call sites (`w5Seams.test.ts` pins them).
 */
import type { WorldProjection } from './projection';

export const CIV_PRESENCE_STATUSES = ['present', 'away', 'departed'] as const;
export type CivPresenceStatus = (typeof CIV_PRESENCE_STATUSES)[number];

export type CivPresenceRecord = {
  readonly status: CivPresenceStatus;
  /** The town they are in or on their way to, when not here. */
  readonly townId?: string;
  readonly journeyId?: string;
  readonly since: number;
};

export type CivPresenceSlice = {
  readonly residents: Readonly<Record<string, CivPresenceRecord>>;
};

type WorldProjectionWithPresence = WorldProjection & { readonly civPresence?: CivPresenceSlice };

/** The sidecar, or `undefined` on every town that never recorded a departure. */
export function readCivPresence(projection: WorldProjection): CivPresenceSlice | undefined {
  return (projection as WorldProjectionWithPresence).civPresence;
}

export function writeCivPresence(
  projection: WorldProjection,
  slice: CivPresenceSlice,
): WorldProjection {
  return { ...projection, civPresence: slice } as WorldProjectionWithPresence;
}

/** True unless the resident's row says `away` or `departed`. */
export function isResidentPresent(projection: WorldProjection, actorId: string): boolean {
  const record = readCivPresence(projection)?.residents[actorId];
  return record === undefined || record.status === 'present';
}

/**
 * The one enumeration of residents passive time settlement covers (`handlers/timeAdvance.ts`). With
 * no presence slice this is every agent, so every existing town settles exactly as before.
 */
export function passiveResidentIds(projection: WorldProjection): ReadonlySet<string> {
  return new Set(
    Object.keys(projection.agents).filter((agentId) => isResidentPresent(projection, agentId)),
  );
}

/** The town somebody with a record here has their home in, when it is not this one. */
export function livesInTown(projection: WorldProjection, actorId: string): string | undefined {
  const record = readCivPresence(projection)?.residents[actorId];
  return record?.status === 'departed' ? record.townId : undefined;
}

/**
 * Whether somebody with a record here lives, in this town or another: whoever died elsewhere, or
 * left the county from there, keeps their record here and is in no town.
 */
export const isAlive = (projection: WorldProjection, actorId: string): boolean => {
  const record = readCivPresence(projection)?.residents[actorId];
  return (
    Object.hasOwn(projection.agents, actorId) &&
    (record?.status !== 'departed' || record.townId !== undefined)
  );
};

/** Whether somebody's home is in this town, also while they are away for a while. */
export const isAtHomeHere = (projection: WorldProjection, actorId: string): boolean =>
  readCivPresence(projection)?.residents[actorId]?.status !== 'departed';

/** The town somebody is in now, for a while or for good, when it is not this one. */
export function isInTown(projection: WorldProjection, actorId: string): string | undefined {
  const record = readCivPresence(projection)?.residents[actorId];
  return record === undefined || record.status === 'present' ? undefined : record.townId;
}
