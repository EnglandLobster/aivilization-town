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
