/**
 * `civ run --root CIV_DIR (--hours H | --until-ms T) [--mode clock|free …]` (RFC W5 §4 纪元循环, D1–D4).
 *
 * Opens every member town (one writer each: the coordinator) and the ledger, resumes from the
 * ledger's last checkpoint and runs whole one-epoch steps until the civilization clock is there.
 * Each town is an `openSocietyTownHandle`: the coordinator only advances its clock, hands it its
 * mail and reads its committed outbox (CA4).
 *
 * - `--mode free`: residents live as in `run` (`operator/residentRun.ts`: the same backends with
 *   their limits, the same ways to stop), and within each epoch every wake due before its end runs.
 *   The towns run their epoch at the same time and share the backends.
 * - `--mode clock` (deterministic, no model): towns advance with no resident wakes; cadences,
 *   bodies, envelopes and the ledger run exactly as under residents.
 *
 * One JSON line per epoch. A run that is stopped, or whose provider fails, ends in the middle of an
 * epoch: the next one takes it up from the last checkpoint. A refused delivery, an overrun or a
 * CV1–CV3 failure stops the run with the ledger at its last good checkpoint.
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
import { openOperatorRuntime } from '../operator/runtime';
import type { CivSubcommand } from './civCli';
import { journeyOfEnvelope, migrationHandoff } from './migrationHandoff';

/** The residents of a town did not get to the end of the epoch. */
class NotLivedThrough extends Error {
  constructor(readonly status: string) {
    super(`civ:town-run-${status}`);
  }
}

export const civRun: CivSubcommand = async ({ root, values }) => {
  const { mode } = values;
  if (mode !== 'clock' && mode !== 'free') throw new Error('civ-run-mode-is-clock-or-free');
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
  const until = continuousUntil({ ...values, mode: 'free' }, at());
  if (until === undefined) throw new Error('civ-run-needs-hours');
  const run = mode === 'free' ? beginResidentRun(root, values) : undefined;
  const opened: { readonly runtime: OpenSocietyRuntime; close: () => Promise<void> }[] = [];
  try {
    const handles: CivTownHandle[] = [];
    for (const townId of townIds) {
      const townRoot = paths.town(townId);
      const town = run === undefined ? undefined : await openRunTown(run, townRoot, townId);
      const runtime = town?.runtime ?? openOperatorRuntime(townRoot).runtime;
      opened.push(town ?? { runtime, close: async () => runtime.close() });
      handles.push(
        openSocietyTownHandle({
          townId,
          runtime,
          ...(town === undefined
            ? {}
            : {
                drive: async (_runtime, untilMs) => {
                  const { status } = await town.live({ untilMs });
                  if (status !== 'until-reached' && status !== 'idle')
                    throw new NotLivedThrough(status);
                },
              }),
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
    if (run !== undefined) {
      run.pool.settle(
        opened
          .flatMap(({ runtime }) =>
            Object.values(runtime.state.residents).filter(({ gone }) => gone === undefined),
          )
          .map(({ actorId }) => actorId)
          .sort(),
      );
      print({ ...run.description, towns: townIds });
    }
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
    print({ status: error.status, ...(stopped ? { reason: run?.stopReason() } : {}) });
    if (!stopped) process.exitCode = 1;
  } finally {
    run?.end();
    for (const town of opened) await town.close();
  }
};
