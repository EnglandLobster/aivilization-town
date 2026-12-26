/**
 * `civ run --root CIV_DIR (--hours H | --until-ms T)`: opens every member town (one writer each: the
 * coordinator) and the ledger, goes on from the ledger's last checkpoint and runs whole epochs until
 * the civilization's clock is there. The coordinator only advances a town's clock, hands it its mail
 * and reads its committed outbox. Residents live as in `run` (`operator/residentRun.ts`): within each
 * epoch every wake due before its end runs, in all towns at the same time, on the shared backends.
 *
 * One JSON line per epoch. A run that is stopped, or whose provider fails, ends in the middle of an
 * epoch: the next one takes it up from the last checkpoint. A refused delivery, an overrun or a
 * conservation failure stops the run with the ledger at its last good checkpoint.
 */
import {
  civilizationPaths,
  civLedgerGenesisHash,
  openCivLedger,
  openSocietyTownHandle,
  readCivilizationManifest,
  recoverCivCoordinator,
  runCivEpoch,
  type CivTownHandle,
  type OpenSocietyRuntime,
} from '@aivilization/worker';
import { print } from '../operator/command';
import { beginResidentRun, continuousUntil, openRunTown } from '../operator/residentRun';
import type { CivSubcommand } from './civCli';
import { journeyOfEnvelope, migrationHandoff } from './migrationHandoff';

/** The residents of a town did not get to the end of the epoch. */
class NotLivedThrough extends Error {
  constructor(readonly status: string) {
    super(`civ:town-run-${status}`);
  }
}

export const civRun: CivSubcommand = async ({ root, values }) => {
  const civ = readCivilizationManifest(root);
  const paths = civilizationPaths(root);
  const ledger = openCivLedger({
    genesisHash: civLedgerGenesisHash(civ.definitionDigest),
    path: paths.ledger,
  });
  const townIds = Object.keys(civ.towns).sort();
  let state = recoverCivCoordinator(ledger.records(), townIds);
  const clock = { startsAt: civ.foundedAt, epochMs: civ.epochMs };
  const at = () => clock.startsAt + state.epoch * clock.epochMs;
  const until = continuousUntil(values, at());
  if (until === undefined) throw new Error('civ-run-needs-hours');
  const run = beginResidentRun(root, values);
  const opened: { readonly runtime: OpenSocietyRuntime; close: () => Promise<void> }[] = [];
  try {
    const handles: CivTownHandle[] = [];
    for (const townId of townIds) {
      const townRoot = paths.town(townId);
      const town = await openRunTown(run, townRoot, townId);
      const { runtime } = town;
      opened.push(town);
      handles.push(
        openSocietyTownHandle({
          townId,
          runtime,
          drive: async (_runtime, untilMs) => {
            // Towns wait for each other's clocks, not for each other's wakes: only the run's end does.
            const { status } = await town.live({ untilMs, keepRunning: untilMs < until });
            if (status !== 'until-reached' && status !== 'idle') throw new NotLivedThrough(status);
          },
          // A person this town admitted brings their driver directory along (migrationHandoff.ts).
          onReceived: (envelope) => {
            const journey = journeyOfEnvelope(envelope);
            if (journey === undefined) return;
            const [commit] = runtime.journal.readCommits(runtime.state.revision, 1);
            if (commit?.worldEvents?.some(({ type }) => type === 'ResidentArrivedFromTown'))
              print(
                migrationHandoff({
                  journey,
                  fromRoot: paths.town(journey.fromTown),
                  toRoot: townRoot,
                }),
              );
          },
        }),
      );
    }
    run.pool.settle(
      opened
        .flatMap(({ runtime }) =>
          Object.values(runtime.state.residents).filter(({ gone }) => gone === undefined),
        )
        .map(({ actorId }) => actorId)
        .sort(),
    );
    print({ ...run.description, towns: townIds });
    while (at() + clock.epochMs <= until) {
      const step = await runCivEpoch({ clock, towns: handles, ledger, state });
      state = step.state;
      print({
        ...step.result,
        head: ledger.head(),
        custody: step.checkpoint.custody,
        towns: step.checkpoint.towns,
      });
    }
    print({ status: 'until-reached', simulationTime: at(), head: ledger.head() });
  } catch (error) {
    if (!(error instanceof NotLivedThrough)) throw error;
    const stopped = error.status === 'stopped';
    print({ status: error.status, ...(stopped ? { reason: run.stopReason() } : {}) });
    if (!stopped) process.exitCode = 1;
  } finally {
    run.end();
    for (const town of opened) await town.close();
  }
};
