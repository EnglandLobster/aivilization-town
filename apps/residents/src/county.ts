/**
 * One town, or several under the coordinator of `civ run`, founded for a check and thrown away after
 * it; or several that stay (`open`), in the directory `civ init` founded them in. It can be stopped, gone on with and copied: a copy is the same town to the last commit, so
 * what somebody could do about something is tried out there and nowhere else.
 */
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
  auditTown,
  civHistoryFailures,
  civilizationPaths,
  civilizationPreset,
  civLedgerGenesisHash,
  openCivLedger,
  OpenSocietyRuntime,
  openSocietyTownHandle,
  readCivilizationManifest,
  recoverCivCoordinator,
  runCivEpoch,
  townOutboxFromJournal,
  type CivTownHandle,
  type OpenSocietyManifest,
} from '@aivilization/worker';
import { civMemberManifest } from './civilization/civInit';
import { journeyOfEnvelope, migrationHandoff } from './civilization/migrationHandoff';
import { townManifest } from './operator/init';

export const HOUR_MS = 3_600_000;
const EPOCH_HOURS = 1;
const ALONE = 'town';

export type CountyOptions = {
  readonly seed: string;
  readonly residents: number;
  readonly towns: number;
  /** What the towns are like before anything happens in them. */
  readonly opening: (manifest: OpenSocietyManifest, town: string) => OpenSocietyManifest;
};
/** Lives one town to an instant; by default nobody in it does anything. */
export type Drive = (town: string, untilMs: number) => Promise<void>;
type Coordinator = {
  readonly startsAt: number;
  readonly epochMs: number;
  readonly genesisHash: string;
};

export class County {
  private readonly runtimes = new Map<string, OpenSocietyRuntime>();
  private ledger: ReturnType<typeof openCivLedger> | undefined;
  private state: ReturnType<typeof recoverCivCoordinator> | undefined;
  private readonly handles = new WeakMap<OpenSocietyRuntime, CivTownHandle>();
  private drive: Drive | undefined;

  private constructor(
    private readonly root: string,
    private readonly coordinator: Coordinator | undefined,
    /** Stays on the disk when it is closed. */
    private readonly stays = false,
  ) {}

  /** The towns of a directory of `civ init`, as they were left. */
  static open(root: string): County {
    const { towns, foundedAt, epochMs, definitionDigest } = readCivilizationManifest(root);
    const genesisHash = civLedgerGenesisHash(definitionDigest);
    const county = new County(root, { startsAt: foundedAt, epochMs, genesisHash }, true);
    for (const town of Object.keys(towns).sort())
      county.runtimes.set(town, new OpenSocietyRuntime(county.directory(town)));
    county.openLedger();
    return county;
  }

  static found({ seed, residents, towns, opening }: CountyOptions): County {
    const root = mkdtempSync(join(tmpdir(), 'county-'));
    if (towns === 1) {
      const county = new County(root, undefined);
      const manifest = townManifest(residents, seed);
      county.runtimes.set(
        ALONE,
        new OpenSocietyRuntime(county.directory(ALONE), opening(manifest, ALONE)),
      );
      return county;
    }
    const preset = civilizationPreset(
      towns === 3 ? 'civilization-2024-g2' : 'civilization-ntown-g2',
      { count: residents, seed, ...(towns === 3 ? {} : { townCount: towns }) },
    );
    const { definition } = preset;
    const county = new County(root, {
      startsAt: definition.startsAt,
      epochMs: definition.epochMs,
      genesisHash: civLedgerGenesisHash(preset.digest),
    });
    for (const [town, content] of Object.entries(preset.towns)) {
      const manifest = civMemberManifest(definition.id, town, content, seed);
      county.runtimes.set(
        town,
        new OpenSocietyRuntime(county.directory(town), opening(manifest, town)),
      );
    }
    county.openLedger();
    return county;
  }

  get names(): readonly string[] {
    return [...this.runtimes.keys()];
  }
  town(name: string): OpenSocietyRuntime {
    return this.runtimes.get(name)!;
  }
  directory(town: string): string {
    return this.coordinator === undefined
      ? join(this.root, town)
      : civilizationPaths(this.root).town(town);
  }
  get now(): number {
    return Math.max(...[...this.runtimes.values()].map(({ state }) => state.world.clock.now));
  }

  /** Time passes. Towns that trade move on by whole epochs. */
  async pass(hours: number, drive?: Drive): Promise<void> {
    if (this.coordinator === undefined) {
      const until = this.now + hours * HOUR_MS;
      for (const [town, runtime] of this.runtimes)
        if (drive === undefined) this.idle(runtime, until);
        else await drive(town, until);
      return;
    }
    for (let left = hours; left > 0; left -= EPOCH_HOURS) await this.epoch(drive);
  }
  /** As long as this county lives, in hours from the founding. */
  async until(hour: number, drive?: Drive): Promise<void> {
    while ((this.state!.epoch + 1) * this.coordinator!.epochMs <= hour * HOUR_MS)
      await this.epoch(drive);
  }

  /**
   * The power goes and comes back: everything is read again from what was written. Between towns it
   * goes at the worst moment, when they have lived an hour the ledger has not heard of.
   */
  async cut(): Promise<void> {
    if (this.coordinator !== undefined) {
      const dark = new Error('power cut');
      try {
        await this.epoch(undefined, () => {
          throw dark;
        });
      } catch (error) {
        if (error !== dark) throw error;
      }
    }
    for (const [town, runtime] of this.runtimes) {
      runtime.close();
      this.runtimes.set(town, new OpenSocietyRuntime(this.directory(town)));
    }
    if (this.coordinator !== undefined) this.openLedger();
  }

  /** One of the towns once more, by itself, to try something out in: from the others comes nothing. */
  copyOf(town: string): County {
    const copy = new County(mkdtempSync(join(tmpdir(), 'county-')), undefined);
    cpSync(this.directory(town), copy.directory(town), {
      recursive: true,
      filter: (path) => basename(path) !== 'writer.lock',
    });
    copy.runtimes.set(town, new OpenSocietyRuntime(copy.directory(town)));
    return copy;
  }

  /** What the books of every town, and the ledger between them, say that is not so. */
  faults(): readonly string[] {
    const own = [...this.runtimes].flatMap(([town, runtime]) =>
      auditTown(runtime, this.directory(town)),
    );
    return this.coordinator === undefined ? own : [...own, ...this.ledgerFaults()];
  }
  ledgerFaults(): readonly string[] {
    return civHistoryFailures({
      epochMs: this.coordinator!.epochMs,
      records: this.ledger!.records(),
      townOutboxes: Object.fromEntries(
        this.names.map((town) => [town, townOutboxFromJournal(this.directory(town))]),
      ),
    });
  }

  close(): void {
    for (const runtime of this.runtimes.values()) runtime.close();
    if (!this.stays) rmSync(this.root, { recursive: true, force: true });
  }

  private openLedger(): void {
    this.ledger = openCivLedger({
      genesisHash: this.coordinator!.genesisHash,
      path: civilizationPaths(this.root).ledger,
    });
    this.state = recoverCivCoordinator(this.ledger.records(), this.names);
  }
  /** A town as the coordinator knows it; it remembers what it has read of the town's commits. */
  private handle(townId: string): CivTownHandle {
    const runtime = this.town(townId);
    let known = this.handles.get(runtime);
    if (known === undefined)
      this.handles.set(
        runtime,
        (known = openSocietyTownHandle({
          townId,
          runtime,
          drive: async (_town, untilMs) => this.drive?.(townId, untilMs),
          // Their conversation goes with them, as in `civ run`.
          onReceived: (envelope) => {
            const journey = journeyOfEnvelope(envelope);
            const [commit] = runtime.journal.readCommits(runtime.state.revision, 1);
            if (
              journey !== undefined &&
              commit?.worldEvents?.some(({ type }) => type === 'ResidentArrivedFromTown') === true
            )
              migrationHandoff({
                journey,
                fromRoot: this.directory(journey.fromTown),
                toRoot: this.directory(townId),
              });
          },
        })),
      );
    return known;
  }
  private async epoch(drive?: Drive, reading?: () => never): Promise<void> {
    this.drive = drive;
    const { startsAt, epochMs } = this.coordinator!;
    ({ state: this.state } = await runCivEpoch({
      clock: { startsAt, epochMs },
      towns: this.names
        .map((town) => this.handle(town))
        .map((handle) => (reading === undefined ? handle : { ...handle, reading })),
      ledger: this.ledger!,
      state: this.state!,
    }));
  }
  private idle(runtime: OpenSocietyRuntime, until: number): void {
    const now = () => runtime.state.world.clock.now;
    while (now() < until) {
      const passed = runtime.advanceTime(until - now(), `county-idle-${runtime.state.revision}`);
      if (!passed.ok) throw new Error(`time stopped: ${String(passed.error)}`);
    }
  }
}
