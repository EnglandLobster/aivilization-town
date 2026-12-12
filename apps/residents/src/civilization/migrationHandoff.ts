/**
 * The resident side of a person changing towns (W5.F, RFC W5 D5, D9 迁移交接). The towns' journals
 * already carry everything a town needs (the journey, the body, the notebook pages, the memory
 * summary: `migration/handoff.ts`); what lives outside any journal is the resident's own driver
 * directory (`agent/<id>/`: the continuing conversation, or `opencode/<id>/`). When a town commits
 * an arrival, that directory follows the person from the town they left, so their next wake in the
 * new town continues the same conversation and is told what changed by the ordinary context diff.
 *
 * Identity is continuous: the same actorId (with the namespace of the town that founded them) in
 * both towns, the same conversation, the same notebook. The copy left behind is kept: it is the
 * record of the person's time there and is replaced if they come back. A directory the destination
 * already held (an earlier stay) is moved aside under `<id>.before-<journeyId>`, never deleted.
 */
import { cpSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { RESIDENT_DRIVERS, residentDriverDirectory } from '../residentDriver';

export const MIGRATION_HANDOFF_VERSION = 'migration-handoff-v1';

export type MigrationHandoff = {
  readonly version: typeof MIGRATION_HANDOFF_VERSION;
  readonly actorId: string;
  readonly journeyId: string;
  readonly fromTown: string;
  readonly toTown: string;
  /** Driver kinds whose directory moved; empty when the person had none (clock mode). */
  readonly moved: readonly string[];
};

type Journey = {
  readonly journeyId: string;
  readonly actorId: string;
  readonly fromTown: string;
  readonly toTown: string;
};

/** The journey a delivered `migration.journey` envelope carries, if any. */
export function journeyOfEnvelope(envelope: {
  readonly kind: string;
  readonly payload: unknown;
}): Journey | undefined {
  if (envelope.kind !== 'migration.journey') return undefined;
  const journey = (envelope.payload as { journey?: Journey }).journey;
  return journey === undefined ? undefined : journey;
}

/**
 * Moves one person's driver directories from `fromRoot` to `toRoot` (town directories). Call it
 * once the destination committed the arrival (a refused arrival leaves the person on their way
 * home, and the same handoff runs when they get there).
 */
export function migrationHandoff(input: {
  readonly journey: Journey;
  readonly fromRoot: string;
  readonly toRoot: string;
}): MigrationHandoff {
  const { journey } = input;
  const moved: string[] = [];
  for (const kind of RESIDENT_DRIVERS) {
    const source = residentDriverDirectory(input.fromRoot, kind, journey.actorId);
    if (!existsSync(source)) continue;
    const target = residentDriverDirectory(input.toRoot, kind, journey.actorId);
    if (existsSync(target))
      renameSync(
        target,
        join(input.toRoot, kind, `${journey.actorId}.before-${journey.journeyId}`),
      );
    cpSync(source, target, { recursive: true, errorOnExist: true, force: false });
    moved.push(kind);
  }
  return {
    version: MIGRATION_HANDOFF_VERSION,
    actorId: journey.actorId,
    journeyId: journey.journeyId,
    fromTown: journey.fromTown,
    toTown: journey.toTown,
    moved,
  };
}
