import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MEMORY_WAKE_SNAPSHOT_VERSION, type MemoryWakeSnapshot } from '@aivilization/memory';
import {
  OpenSocietyJournal,
  buildAuthorizedFactProjection,
  buildOpenResidentContext,
  effectiveManifestWithOverrides,
  g2Enabled,
  lifeSpineSourceEventsOfCommit,
  openWorldPolicies,
  projectLifeSpine,
  queryNecessaryFacts,
  residentMoneyView,
  type LifeSpineSourceEvent,
  type OpenSocietyManifest,
  type OpenSocietyState,
} from '@aivilization/worker';
import { layoutResidentBrief, type ResidentBriefMode } from './brainInput/residentBrief';
import { residentCliContext } from './cliContext';
import { listingDigest, townFileDigests } from './counterfactualFork';
import { buildExperienceGraph } from './memory/experienceGraph';
import { parseMemoryLines, townRoster } from './memory/memoryLog';
import { contextLifeSpine } from './memory/shadowRecall';
import { buildStructuredDossierMemory } from './memory/structuredScene';
import { projectWorkingMemory, RESIDENT_MEMORY_V2_VERSION } from './memory/workingMemory';
import { standingChanges } from './residentAgentBrief';
import { FREE_ACTIVITY_TASK } from './residentAgentPrompt';
import {
  createReplayScratch,
  loadArchiveWakeSamples,
  memoryBeforeTurn,
  type ArchiveWakeSample,
  type MemoryCache,
} from './replayBench';

export const MEMORY_BRIEF_COMPARE_VERSION = 'memory-brief-compare-v1';

export type MemoryBriefCompareOptions = {
  readonly archiveRoot: string;
  /** One JSON line per archived wake: the old request's brief beside the new layout. */
  readonly outJsonl: string;
  readonly now?: () => number;
};

export type MemoryBriefCompareResult = {
  readonly version: typeof MEMORY_BRIEF_COMPARE_VERSION;
  readonly archiveRoot: string;
  readonly readOnly: true;
  readonly elapsedMs: number;
  readonly sourceDigestBefore: string;
  readonly sourceDigestAfter: string;
  readonly sourceUnchanged: boolean;
  readonly wakes: number;
  readonly evaluated: number;
  readonly byMode: Readonly<Record<string, number>>;
  readonly overLimit: number;
  readonly optionalOver450: number;
  readonly necessaryItems: number;
  readonly necessaryOverflow: number;
  readonly prefixVariants: number;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** The archived wake's actual first user message and how its conversation was opened. */
function archivedRequest(sample: ArchiveWakeSample): {
  readonly brief: string;
  readonly mode: ResidentBriefMode;
} {
  const trace = JSON.parse(readFileSync(sample.traceFile, 'utf8')) as Record<string, unknown>;
  const messages = Array.isArray(trace.messages) ? trace.messages : [];
  const user = messages.find((message) => isObject(message) && message.role === 'user');
  const brief = isObject(user) && typeof user.content === 'string' ? user.content : '';
  const conversation = isObject(trace.conversation) ? trace.conversation : {};
  const opened = conversation.opened;
  const mode: ResidentBriefMode =
    opened === null || opened === undefined
      ? 'wake'
      : opened === 'first' || opened === 'model-switch' || opened === 'prompt-changed'
        ? 'opening'
        : 'recovery';
  return { brief, mode };
}

/**
 * Read-only offline comparison over a real archive: replays the committed journal from genesis on
 * symlinked scratch files, and at every archived wake rebuilds the context with the
 * `resident-experience-graph` switch on (spontaneous recall off), the wake's authorised
 * projection, ordinary-wake necessary facts and private graph, then lays out the four-column brief
 * in the archived request's mode. Each wake becomes one JSON line beside the archived request's
 * actual brief, for the independent auditor and the side-by-side report. Never calls a model and
 * never writes the archive (digest checked before and after).
 */
export function compareMemoryBriefs(options: MemoryBriefCompareOptions): MemoryBriefCompareResult {
  const started = (options.now ?? Date.now)();
  const archiveRoot = options.archiveRoot;
  if (!existsSync(join(archiveRoot, 'manifest.json'))) throw new Error('archive-is-not-a-town');
  const sourceDigestBefore = listingDigest(townFileDigests(archiveRoot));
  const storedManifest = JSON.parse(
    readFileSync(join(archiveRoot, 'manifest.json'), 'utf8'),
  ) as OpenSocietyManifest;
  const manifest = effectiveManifestWithOverrides(storedManifest, {
    experienceGraph: true,
    spontaneousRecall: false,
  });
  const sampleKey = (actorId: string, turnId: string) => `${actorId}\u0000${turnId}`;
  const samples = new Map<string, ArchiveWakeSample>();
  for (const sample of loadArchiveWakeSamples(archiveRoot)) {
    const key = sampleKey(sample.actorId, sample.turnId);
    if (!samples.has(key)) samples.set(key, sample);
  }
  const workRoot = mkdtempSync(join(tmpdir(), 'aivilization-memory-brief-compare-'));
  const replayDir = createReplayScratch(archiveRoot, workRoot);
  // The replay runs synchronously inside the journal's constructor: write each line at once.
  const out = openSync(options.outJsonl, 'w', 0o600);
  const memoryCache: MemoryCache = new Map();
  const lifeSpineEvents: LifeSpineSourceEvent[] = [];
  const lastContext = new Map<string, Readonly<Record<string, unknown>>>();
  const byMode: Record<string, number> = {};
  let nextLifeSeq = 1;
  let evaluated = 0;
  let overLimit = 0;
  let optionalOver450 = 0;
  let necessaryItems = 0;
  let necessaryOverflow = 0;
  const policyCache = new WeakMap<object, ReturnType<typeof openWorldPolicies>>();
  const policyFor = (state: OpenSocietyState) => {
    const cached = policyCache.get(state.world);
    if (cached !== undefined) return cached;
    const base = openWorldPolicies(
      storedManifest.seed,
      state.world,
      storedManifest.rhythm,
      storedManifest.canonicalPolicyContinuation,
      storedManifest.townDefinition,
    );
    const policies =
      storedManifest.policy.mood === undefined
        ? base
        : { ...base, mood: storedManifest.policy.mood };
    policyCache.set(state.world, policies);
    return policies;
  };
  let journal: OpenSocietyJournal | undefined;
  try {
    journal = new OpenSocietyJournal(replayDir, undefined, {
      snapshotBytes: Number.MAX_SAFE_INTEGER,
      onReplayCommit: (replay) => {
        const commit = replay.commit;
        const added = lifeSpineSourceEventsOfCommit(commit, nextLifeSeq);
        if (added.length > 0) {
          lifeSpineEvents.push(...added);
          nextLifeSeq += added.length;
        }
        if (commit.capability !== 'turn.started') return;
        for (const turn of commit.turns ?? []) {
          if (turn.status !== 'running') continue;
          const sample = samples.get(sampleKey(turn.actorId, turn.id));
          if (sample === undefined) continue;
          const actorId = sample.actorId;
          const state = replay.state;
          const lifeSpine = projectLifeSpine({
            actorId,
            events: lifeSpineEvents,
            now: state.world.clock.now,
          });
          const rawContext = buildOpenResidentContext(
            state,
            manifest,
            actorId,
            policyFor(state),
            undefined,
            storedManifest.policy.maxCallsPerTurn,
            lifeSpine,
          );
          // Match OpenSocietyRuntime.context(): residents read world amounts in 元, never cents.
          const context = residentCliContext(
            residentMoneyView(
              rawContext,
              g2Enabled(manifest, 'human-units-v1')
                ? { kind: 'text', currency: storedManifest.townDefinition?.currencyUnit ?? '元' }
                : { kind: 'number' },
            ),
            'function',
          ) as Readonly<Record<string, unknown>>;
          const { brief: oldBrief, mode } = archivedRequest(sample);
          const lines = memoryBeforeTurn(
            archiveRoot,
            actorId,
            turn.id,
            turn.startedAt ?? commit.at,
            memoryCache,
          );
          const events = parseMemoryLines(lines).events;
          const memory = projectWorkingMemory(events);
          const projection = buildAuthorizedFactProjection(state, manifest, actorId);
          const necessary = queryNecessaryFacts({
            state,
            manifest,
            viewerId: actorId,
            decisionType: '普通醒来',
          });
          const snapshot: MemoryWakeSnapshot = {
            version: MEMORY_WAKE_SNAPSHOT_VERSION,
            townId: manifest.simulationId,
            residentId: actorId,
            simTime: state.world.clock.now,
            worldCommitSequence: state.revision,
            privateSequence: events.length,
            policyVersion: RESIDENT_MEMORY_V2_VERSION,
            wakeId: turn.id,
          };
          const spine = contextLifeSpine(context);
          const graph = buildExperienceGraph({
            snapshot,
            events,
            memory,
            authorizedFacts: projection,
            ...(spine === undefined ? {} : { lifeSpine: spine }),
            roster: townRoster(context),
          });
          const structured = buildStructuredDossierMemory({
            graph,
            snapshot,
            context,
            now: state.world.clock.now,
          });
          const previous = lastContext.get(actorId);
          const layout = layoutResidentBrief({
            context,
            mode,
            structured,
            necessary,
            ...(mode === 'opening' || mode === 'recovery' ? { task: FREE_ACTIVITY_TASK } : {}),
            ...(mode === 'wake' && previous !== undefined
              ? { standingChanges: standingChanges(previous, context) }
              : {}),
          });
          lastContext.set(actorId, context);
          evaluated++;
          byMode[mode] = (byMode[mode] ?? 0) + 1;
          if (layout.tokens > layout.limitTokens) overLimit++;
          if (layout.optionalTokens > 450) optionalOver450++;
          necessaryItems += layout.necessaryTotal;
          necessaryOverflow += layout.necessaryOverflow;
          writeSync(
            out,
            `${JSON.stringify({
              version: MEMORY_BRIEF_COMPARE_VERSION,
              actorId,
              turnId: turn.id,
              sequence: commit.sequence,
              at: commit.at,
              day: sample.day,
              identity: sample.identity,
              mode,
              wakeReason: typeof context.wakeReason === 'string' ? context.wakeReason : '',
              oldBrief,
              newBrief: layout.text,
              layout: {
                tokens: layout.tokens,
                limitTokens: layout.limitTokens,
                optionalTokens: layout.optionalTokens,
                columns: layout.columns,
                necessaryTotal: layout.necessaryTotal,
                necessaryOverflow: layout.necessaryOverflow,
                cut: layout.cut,
                rendered: layout.rendered,
              },
              graph: {
                lifeNodes: structured.life.length,
                people: structured.people.map((person) => person.name),
                scene: structured.scene.length,
                self: structured.self !== undefined,
              },
              necessary: necessary.items.map((item) => ({
                itemId: item.itemId,
                category: item.category,
                peerId: item.peerId ?? null,
                ref: item.details.ref,
                line: item.line,
              })),
            })}\n`,
          );
        }
      },
    });
  } finally {
    journal?.close();
    closeSync(out);
    rmSync(workRoot, { recursive: true, force: true });
  }
  const sourceDigestAfter = listingDigest(townFileDigests(archiveRoot));
  if (sourceDigestAfter !== sourceDigestBefore)
    throw new Error('memory-brief-compare-source-archive-changed');
  return {
    version: MEMORY_BRIEF_COMPARE_VERSION,
    archiveRoot,
    readOnly: true,
    elapsedMs: (options.now ?? Date.now)() - started,
    sourceDigestBefore,
    sourceDigestAfter,
    sourceUnchanged: true,
    wakes: samples.size,
    evaluated,
    byMode,
    overLimit,
    optionalOver450,
    necessaryItems,
    necessaryOverflow,
    // One shared prefix for the whole strategy: the static prompt is a constant, not per wake.
    prefixVariants: 1,
  };
}
