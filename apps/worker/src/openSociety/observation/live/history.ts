import { sayings } from '@aivilization/information';
import { IncidentIndex } from './incidents';
import {
  observedResidentName,
  openAir,
  parcelName,
  type AtlasEntry,
} from '@aivilization/observability';
import { foundingTemperament } from '../../identity/temperament';
import {
  isResidentPresent,
  EMPTY_ROADS,
  legBetween,
  settledMap,
  trafficOf,
  settlementOf,
  type OpenedRoad,
  type RoadNetworkSpatial,
} from '@aivilization/world';
import { exportTownMap } from '@aivilization/content/countyTown2024G2';
import type {
  AtlasLately,
  AtlasMap,
  AtlasMoment,
  AtlasSaying,
  AtlasSubject,
  SocietyLedgerLine,
  SocietyQuote,
  SocietyRelationshipKind,
} from '@aivilization/observability';
import { applyOpenSocietyCommit, initialOpenSocietyState } from '../../state';
import { residentActivityStage } from '../../body/activityStage';
import type { OpenSocietyCommit, OpenSocietyManifest, OpenSocietyState } from '../../types';
import { forEachCommittedRecord } from '../../journal';
import { DayIndex } from './dayIndex';
import { StreetIndex } from './streetIndex';
import { atlasFacts } from './atlasFacts';
import { AtlasAddresses, atlasMoment } from './atlas';
import { counterpartyOf } from './events';
import { observerCurrency, observerDayLengthMs } from './source';
import { committedTradeRecords } from './trades';
import { StoryIndex } from './storyIndex';
import { openingHomesOf } from '../../housing/homeNames';

type StageRecord = {
  readonly absent?: true;
  readonly stage: string;
  readonly since: number;
  readonly detail?: string;
  readonly locationId: string;
};

/** The town's bus lines, with what a ride takes on empty streets. */
function busLines(world: OpenSocietyState['world']): AtlasMap['transitLines'] {
  const traffic = trafficOf(world);
  if (traffic === undefined) return [];
  const { doors } = traffic.streets;
  return traffic.terms.lines.map(({ lineId, name, stops, headwayMinutes }) => ({
    lineId,
    name,
    stops,
    headwayMs: headwayMinutes * 60_000,
    rideSeconds: stops
      .slice(1)
      .reduce(
        (sum, stop, i) =>
          sum +
          (legBetween({ ...traffic, roads: EMPTY_ROADS }, 'bus', doors[stops[i]!]!, doors[stop]!)
            ?.seconds ?? 0),
        0,
      ),
  }));
}

export type ObservationTransition = StageRecord & {
  readonly residentId: string;
  readonly at: number;
  readonly commit: number;
};

export type ObservationLedgerLine = SocietyLedgerLine & {
  readonly residentId: string;
  readonly seq: number;
};

/** A spoken/reviewed original with the commit that recorded it, so replay can cut by sequence. */
type ObservationQuote = SocietyQuote & {
  readonly seq: number;
};

export type ObservationInteraction = {
  readonly at: number;
  readonly seq: number;
  readonly kind: SocietyRelationshipKind;
  readonly residentId: string;
  readonly otherId: string;
  readonly factId: string;
};

export type ObservationKeyframe = {
  readonly commit: number;
  readonly at: number;
  readonly state: OpenSocietyState;
};

export type ObservationCounters = {
  readonly trades: { readonly total: number; readonly insideTown: number };
  readonly speech: { readonly inPerson: number; readonly directMessages: number };
};

const DEFAULT_KEYFRAME_EVERY_COMMITS = 50;
const LATELY_MS = 20 * 60_000;

const messagesOf = (commit: OpenSocietyCommit) =>
  (commit.informationEvents ?? []).flatMap((event) =>
    event.type === 'MessageSent' ? [event.message] : [],
  );

function residentIds(state: OpenSocietyState): string[] {
  return Object.keys(state.residents).sort((left, right) => left.localeCompare(right));
}

function locationOf(state: OpenSocietyState, residentId: string): string {
  return state.world.agents[residentId]?.locationId ?? 'unknown';
}

function stageOf(state: OpenSocietyState, residentId: string): StageRecord {
  const view = residentActivityStage(state, residentId);
  return {
    ...(!isResidentPresent(state.world, residentId) ? { absent: true as const } : {}),
    stage: view.stage,
    since: view.since,
    ...(view.detail === undefined ? {} : { detail: view.detail }),
    locationId: locationOf(state, residentId),
  };
}

function quote(
  seq: number,
  at: number,
  authorId: string,
  channel: SocietyQuote['channel'],
  text: string,
  factId: string,
): ObservationQuote {
  return {
    seq,
    at,
    authorId,
    channel,
    text,
    factId,
    attribution: 'resident-original-words',
  };
}

function largestCommitAtOrBefore(times: readonly number[], at: number): number {
  let low = 0;
  let high = times.length - 1;
  let found = 0;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    if ((times[middle] ?? 0) <= at) {
      found = middle;
      low = middle + 1;
    } else high = middle - 1;
  }
  return found;
}

/**
 * The observer's in-process replay: committed records in sequence order, a pure applier and a
 * sparse activity/ledger/quote history. It takes no lock and writes nothing; `forEachCommittedRecord`
 * stops before an incomplete tail, so a town that is being written is read as of its last complete
 * commit.
 */
export class ObservationHistory {
  readonly root: string;
  readonly manifest: OpenSocietyManifest;
  readonly keyframeEveryCommits: number;
  readonly currency: string;
  readonly map?: AtlasMap;
  private readonly spatial?: RoadNetworkSpatial;
  private roads:
    | { readonly opened: readonly OpenedRoad[]; readonly lines: unknown; readonly map: AtlasMap }
    | undefined;
  readonly days: DayIndex;
  readonly incidents = new IncidentIndex();
  readonly stories: StoryIndex;
  temperament(id: string) {
    return this.manifest.policy.temperament
      ? foundingTemperament(this.manifest.seed, id)
      : undefined;
  }
  readonly street: StreetIndex;
  private readonly cursor = { sequence: 0 };
  readonly addresses = new AtlasAddresses();
  private state: OpenSocietyState;
  private readonly commits: OpenSocietyCommit[] = [];
  /** `times[commit]`, where commit 0 is the founding state. */
  private readonly times: number[] = [];
  private readonly keyframes: ObservationKeyframe[] = [];
  private readonly atlasFrames: AtlasMoment[] = [];
  private readonly transitions: ObservationTransition[] = [];
  private readonly ledger = new Map<string, ObservationLedgerLine[]>();
  private readonly quotes = new Map<string, ObservationQuote[]>();
  /** What was said to people's faces and posted where all can read. Letters and whispers are not. */
  private readonly public: AtlasSaying[] = [];
  /** Every frame of a daytime: how many were to be seen in the streets, and who of them had spoken. */
  private readonly daytimes: { commit: number; day: number; out: number; heard: number }[] = [];
  private readonly interactions: ObservationInteraction[] = [];
  private readonly stages = new Map<string, StageRecord>();
  private readonly balances = new Map<string, number>();
  private readonly reviewAuthors = new Map<string, string>();
  private counters: ObservationCounters = {
    trades: { total: 0, insideTown: 0 },
    speech: { inPerson: 0, directMessages: 0 },
  };
  private readonly countedOrders = new Set<string>();
  private readonly counterHistory: ObservationCounters[] = [];
  private readonly dayLength: number;
  private readonly foundingNames: ReadonlyMap<string, string>;
  private readonly foundingMoneySupply: number;
  private lastSequence = 0;

  constructor(root: string, manifest: OpenSocietyManifest, keyframeEveryCommits?: number) {
    if (
      keyframeEveryCommits !== undefined &&
      (!Number.isSafeInteger(keyframeEveryCommits) || keyframeEveryCommits < 1)
    )
      throw new Error('invalid-observer-keyframe-interval');
    this.root = root;
    this.manifest = manifest;
    this.days = new DayIndex(manifest);
    const spatial = manifest.townDefinition?.spatial;
    if (spatial?.layout === 'explicit-areas' && spatial.version === 'town-road-network-v1') {
      this.spatial = spatial;
      this.map = { ...exportTownMap(spatial), transitLines: busLines(this.manifest.initialWorld) };
    }
    this.foundingNames = new Map(
      manifest.residents.flatMap((r) => {
        const name = observedResidentName(r.displayName, r.id);
        return name === undefined ? [] : [[r.id, name] as const];
      }),
    );
    this.keyframeEveryCommits = keyframeEveryCommits ?? DEFAULT_KEYFRAME_EVERY_COMMITS;
    this.currency = observerCurrency(manifest);
    this.dayLength = observerDayLengthMs(manifest);
    this.stories = new StoryIndex(
      manifest,
      openingHomesOf(manifest.townDefinition),
      this.dayLength,
      (parcelId) => parcelName(this.map, parcelId),
    );
    this.state = initialOpenSocietyState(manifest);
    this.street = new StreetIndex(manifest, this.state);
    this.addresses.record(this.state);
    this.foundingMoneySupply = this.state.world.moneySupply;
    const foundingAt = this.state.world.clock.now;
    this.times.push(foundingAt);
    this.atlasFrames.push({ commit: 0, at: foundingAt });
    this.keyframes.push({ commit: 0, at: foundingAt, state: this.state });
    this.counterHistory.push(this.counters);
    for (const residentId of residentIds(this.state)) {
      const stage = stageOf(this.state, residentId);
      this.stages.set(residentId, stage);
      this.transitions.push({ residentId, at: foundingAt, commit: 0, ...stage });
      this.balances.set(residentId, this.state.world.agents[residentId]?.balance ?? 0);
    }
  }

  /** Reads every committed record not yet applied; returns how many were added. */
  /** The town's map with the roads that had been opened by then. */
  mapIn(world: OpenSocietyState['world']): AtlasMap {
    const opened = settlementOf(world)?.town.roads ?? [];
    const lines = trafficOf(world)?.terms.lines;
    if (this.spatial === undefined) return this.map!;
    if (this.roads?.opened !== opened || this.roads.lines !== lines)
      this.roads = {
        opened,
        lines,
        map: { ...exportTownMap(settledMap(this.spatial, opened)), transitLines: busLines(world) },
      };
    return this.roads.map;
  }

  refresh(): number {
    let appended = 0;
    forEachCommittedRecord(
      this.root,
      (commit) => {
        if (commit.sequence <= this.lastSequence) return;
        if (commit.sequence !== this.lastSequence + 1) throw new Error('observer-journal-gap');
        this.apply(commit);
        appended += 1;
      },
      this.cursor,
    );
    return appended;
  }

  get revision(): number {
    return this.lastSequence;
  }

  get simulationTime(): number {
    return this.state.world.clock.now;
  }

  get currentState(): OpenSocietyState {
    return this.state;
  }

  countersAt(commit: number): ObservationCounters {
    return this.counterHistory[this.clampCommit(commit)] ?? this.counters;
  }

  day(
    subject: Exclude<AtlasSubject, { readonly location: string }>,
    day: number | undefined,
    commit: number,
  ) {
    const target = this.clampCommit(commit);
    const at = this.times[target]!;
    return this.days.read(subject, day ?? this.days.dayAt(at), target, at);
  }

  /** A parcel's recorded entries, or an address's milestones, over every day up to the commit. */
  lotHistory(subject: { readonly parcel: string } | { readonly location: string }, commit: number) {
    const target = this.clampCommit(commit);
    const at = this.times[target]!;
    return this.days.history(subject, this.days.dayAt(at), target, at);
  }

  atlasThrough(commit: number): AtlasMoment[] {
    const frames = this.atlasFrames.filter((f) => f.commit <= commit);
    if (frames.at(-1)?.commit !== commit) frames.push({ commit, at: this.times[commit]! });
    return frames;
  }

  commitsThrough(commit: number): readonly OpenSocietyCommit[] {
    return this.commits.slice(0, this.clampCommit(commit));
  }

  /** The state after exactly `commit`, replayed from the nearest keyframe. */
  stateAt(commit: number): OpenSocietyState {
    const target = this.clampCommit(commit);
    let keyframe = this.keyframes[0]!;
    for (const candidate of this.keyframes) {
      if (candidate.commit > target) break;
      keyframe = candidate;
    }
    let state = keyframe.state;
    for (let sequence = keyframe.commit + 1; sequence <= target; sequence += 1) {
      const record = this.commits[sequence - 1];
      if (record === undefined) throw new Error('observer-journal-gap');
      state = applyOpenSocietyCommit(state, record);
    }
    return state;
  }

  /** The last commit whose post-commit simulation clock is at or before `at`. */
  commitAt(at: number): number {
    return largestCommitAtOrBefore(this.times, at);
  }

  clampCommit(commit: number): number {
    if (!Number.isSafeInteger(commit) || commit < 0) throw new Error('invalid-observer-commit');
    return Math.min(commit, this.lastSequence);
  }

  clampTime(at: number): number {
    if (!Number.isSafeInteger(at) || at < 0) throw new Error('invalid-observer-time');
    return Math.min(at, this.simulationTime);
  }

  /** Transitions that describe the resident's stage at least once inside `[from, to]`, up to `seq`. */
  transitionsFor(
    residentId: string,
    from: number,
    to: number,
    seq: number,
  ): readonly ObservationTransition[] {
    const all = this.transitions.filter(
      (entry) => entry.residentId === residentId && entry.commit <= seq,
    );
    let first = 0;
    for (const [index, entry] of all.entries()) {
      if (entry.at <= from) first = index;
      else break;
    }
    return all.slice(first).filter((entry) => entry.at <= to);
  }

  ledgerFor(
    residentId: string,
    from: number,
    to: number,
    seq: number,
  ): readonly ObservationLedgerLine[] {
    return (this.ledger.get(residentId) ?? []).filter(
      (line) => line.seq <= seq && line.at >= from && line.at <= to,
    );
  }

  quotesFor(
    residentId: string,
    from: number,
    to: number,
    seq: number,
  ): readonly ObservationQuote[] {
    return (this.quotes.get(residentId) ?? []).filter(
      (entry) => entry.seq <= seq && entry.at >= from && entry.at <= to,
    );
  }

  interactionsFor(
    residentId: string,
    from: number,
    to: number,
    seq: number,
  ): readonly ObservationInteraction[] {
    return this.interactions.filter(
      (entry) =>
        entry.seq <= seq &&
        entry.at >= from &&
        entry.at <= to &&
        (entry.residentId === residentId || entry.otherId === residentId),
    );
  }

  private apply(commit: OpenSocietyCommit): void {
    this.rememberReviewAuthors(commit);
    const next = applyOpenSocietyCommit(this.state, commit);
    const residents = residentIds(next);
    const at = next.world.clock.now;
    this.recordStages(next, residents, commit.sequence, at);
    this.recordLedger(next, residents, commit, at);
    this.recordSpeech(commit);
    this.recordPublic(commit, next);
    this.recordCounters(commit, next);
    const facts = atlasFacts(this.state, next, commit, this.foundingNames, this.manifest);
    const day: AtlasEntry[] = [];
    const activity = this.days.record(commit, next, (entry) => day.push(entry));
    const incident = this.incidents.record(commit, next, day);
    const story = this.stories.record(commit, this.state, next);
    this.street.record(commit, next);
    const moment = atlasMoment(
      this.state,
      next,
      commit.sequence,
      facts,
      commit.worldEvents,
      this.map,
    );

    const changedDay =
      Math.floor(this.simulationTime / this.dayLength) !== Math.floor(at / this.dayLength);
    // Keep the final committed prefix of each day available from the daily paper.
    if (changedDay && this.atlasFrames.at(-1)?.commit !== this.revision)
      this.atlasFrames.push({ commit: this.revision, at: this.simulationTime });
    if (
      incident ||
      story ||
      activity ||
      moment ||
      commit.sequence % this.keyframeEveryCommits === 0 ||
      changedDay
    )
      this.showFrame(moment ?? { commit: commit.sequence, at });
    this.addresses.record(next, this.state);
    this.state = next;
    this.lastSequence = commit.sequence;
    this.commits.push(commit);
    this.times.push(at);
    this.counterHistory.push(this.counters);
    if (commit.sequence % this.keyframeEveryCommits === 0)
      this.keyframes.push({ commit: commit.sequence, at, state: next });
  }

  private recordStages(
    state: OpenSocietyState,
    residents: readonly string[],
    commit: number,
    at: number,
  ): void {
    for (const residentId of residents) {
      const next = stageOf(state, residentId);
      const previous = this.stages.get(residentId);
      // A legal record can remain at home for the whole stay abroad. End its last activity
      // at departure and reopen the timeline only when this town records the return.
      if (next.absent && previous?.absent) continue;
      if (
        previous !== undefined &&
        previous.absent === next.absent &&
        previous.stage === next.stage &&
        previous.since === next.since &&
        previous.locationId === next.locationId &&
        previous.detail === next.detail
      )
        continue;
      this.stages.set(residentId, next);
      this.transitions.push({ residentId, at, commit, ...next });
      if (!this.balances.has(residentId))
        this.balances.set(residentId, state.world.agents[residentId]?.balance ?? 0);
    }
  }

  private recordLedger(
    state: OpenSocietyState,
    residents: readonly string[],
    commit: OpenSocietyCommit,
    at: number,
  ): void {
    for (const residentId of residents) {
      const before = this.balances.get(residentId);
      const after = state.world.agents[residentId]?.balance ?? before ?? 0;
      this.balances.set(residentId, after);
      if (before === undefined) continue;
      const delta = after - before;
      if (!Number.isFinite(delta) || Math.abs(delta) < 1e-9) continue;
      const lines = this.ledger.get(residentId) ?? [];
      lines.push({
        residentId,
        seq: commit.sequence,
        at,
        direction: delta > 0 ? 'in' : 'out',
        amount: Math.abs(delta),
        currency: this.currency,
        counterparty: counterpartyOf(commit, residentId),
        description: commit.capability,
        factId: `f-${commit.sequence}-ledger-${residentId}`,
      });
      this.ledger.set(residentId, lines);
    }
  }

  private recordSpeech(commit: OpenSocietyCommit): void {
    const seq = commit.sequence;
    for (const statement of commit.inPersonStatements ?? []) {
      const factId = `f-${seq}-inperson-${statement.id}`;
      this.pushQuote(
        statement.speakerId,
        quote(seq, statement.at, statement.speakerId, 'in-person', statement.content, factId),
      );
      for (const recipientId of statement.recipientIds)
        this.pushInteraction(
          seq,
          statement.at,
          'message',
          statement.speakerId,
          recipientId,
          factId,
        );
    }
    for (const [index, message] of sayings(messagesOf(commit)).entries()) {
      const factId = `f-${seq}-message-${index}-${message.id}`;
      this.pushQuote(
        message.senderId,
        quote(seq, message.sentAt, message.senderId, 'direct-message', message.content, factId),
      );
      for (const recipientId of message.heardBy)
        this.pushInteraction(seq, message.sentAt, 'message', message.senderId, recipientId, factId);
    }
    for (const [index, event] of (commit.reviewEvents ?? []).entries()) {
      if (event.type === 'AttestedReviewPosted') {
        const review = event.review;
        const factId = `f-${seq}-review-${index}-${review.id}`;
        this.pushQuote(
          review.authorId,
          quote(seq, review.at, review.authorId, 'review', review.text, factId),
        );
        this.pushInteraction(seq, review.at, 'review', review.authorId, review.subjectId, factId);
      }
    }
  }

  private recordPublic(commit: OpenSocietyCommit, state: OpenSocietyState): void {
    const { sequence } = commit;
    for (const [i, said] of (commit.inPersonStatements ?? []).entries())
      if (!said.whisper)
        this.public.push({
          commit: sequence,
          at: said.at,
          ref: 'inPersonStatements/' + i,
          resident: said.speakerId,
          text: said.content,
          to: said.recipientIds,
        });
    for (const [i, event] of (commit.informationEvents ?? []).entries()) {
      if (event.type !== 'DocumentCreated' && event.type !== 'DocumentUpdated') continue;
      const { document } = event;
      if (
        document.deleted ||
        !Object.hasOwn(state.residents, document.authorId) ||
        state.information.spaces[document.spaceId]?.visibility !== 'public'
      )
        continue;
      this.public.push({
        commit: sequence,
        at: document.updatedAt,
        ref: 'informationEvents/' + i,
        resident: document.authorId,
        text: document.content,
        to: [],
        ...(document.title ? { title: document.title } : {}),
      });
    }
  }

  private showFrame(frame: AtlasMoment): void {
    this.atlasFrames.push(frame);
    const { commit, at } = frame,
      hour = ((at % this.dayLength) / this.dayLength) * 24;
    if (hour < 8.5 || hour > 15.5) return;
    const out = new Set(
      [...this.stages].flatMap(([id, { absent, stage, locationId }]) =>
        !absent &&
        (/^(?:walking|riding|waiting-transit|leaving)$/u.test(stage) ||
          (stage !== 'sleeping' && openAir.test(locationId)))
          ? [id]
          : [],
      ),
    );
    const heard = new Set(this.said(commit, at).map((said) => said.resident));
    this.daytimes.push({
      commit,
      day: Math.floor(at / this.dayLength),
      out: out.size,
      heard: [...heard].filter((id) => out.has(id)).length,
    });
  }

  /** Of the last daytime with talk in the streets, the frame with the most people in them. */
  lively(): number | undefined {
    const day = this.daytimes.filter((one) => one.heard > 0).at(-1)?.day;
    return this.daytimes
      .filter((one) => one.day === day && one.heard > 0)
      .sort((a, b) => b.out - a.out || b.heard - a.heard)[0]?.commit;
  }

  private said(commit: number, at: number): AtlasSaying[] {
    const sayings: AtlasSaying[] = [];
    for (let i = this.public.length - 1; i >= 0; i--) {
      const said = this.public[i]!;
      if (said.commit > commit) continue;
      if (said.at < at - LATELY_MS) break;
      sayings.unshift(said);
    }
    return sayings;
  }

  /** The words and the money of the last minutes before a commit. */
  lately(commit: number, state: OpenSocietyState): AtlasLately {
    const at = this.times[commit]!;
    return {
      sayings: this.said(commit, at),
      payments: this.street.payments(at - LATELY_MS, at, commit, state),
    };
  }

  private rememberReviewAuthors(commit: OpenSocietyCommit): void {
    for (const event of commit.reviewEvents ?? [])
      if (event.type === 'AttestedReviewPosted')
        this.reviewAuthors.set(event.review.id, event.review.authorId);
  }

  private recordCounters(commit: OpenSocietyCommit, state: OpenSocietyState): void {
    let total = this.counters.trades.total;
    let insideTown = this.counters.trades.insideTown;
    for (const trade of committedTradeRecords(commit, state)) {
      if (trade.orderId !== undefined) {
        if (this.countedOrders.has(trade.orderId)) continue;
        this.countedOrders.add(trade.orderId);
      }
      total += 1;
      if (trade.insideTown) insideTown += 1;
    }
    this.counters = {
      trades: { total, insideTown },
      speech: {
        inPerson: this.counters.speech.inPerson + (commit.inPersonStatements?.length ?? 0),
        directMessages: this.counters.speech.directMessages + sayings(messagesOf(commit)).length,
      },
    };
  }

  private pushQuote(residentId: string, entry: ObservationQuote): void {
    const quotes = this.quotes.get(residentId) ?? [];
    quotes.push(entry);
    this.quotes.set(residentId, quotes);
  }

  private pushInteraction(
    seq: number,
    at: number,
    kind: SocietyRelationshipKind,
    residentId: string,
    otherId: string,
    factId: string,
  ): void {
    if (residentId === otherId) return;
    this.interactions.push({ at, seq, kind, residentId, otherId, factId });
  }

  /** The relationship edges the town currently records, independent of any window. */
  structuralRelationships(
    state: OpenSocietyState,
    residentId: string,
  ): readonly {
    readonly otherId: string;
    readonly kind: SocietyRelationshipKind;
    readonly factId: string;
  }[] {
    const found: { otherId: string; kind: SocietyRelationshipKind; factId: string }[] = [];
    for (const partnership of Object.values(state.households?.partnerships ?? {})) {
      if (partnership.status !== 'active' || !partnership.memberIds.includes(residentId)) continue;
      for (const otherId of partnership.memberIds)
        if (otherId !== residentId)
          found.push({ otherId, kind: 'partner', factId: `household:${partnership.id}` });
    }
    for (const kin of Object.values(state.households?.kin ?? {})) {
      if (!kin.memberIds.includes(residentId)) continue;
      for (const otherId of kin.memberIds)
        if (otherId !== residentId) found.push({ otherId, kind: 'kin', factId: `kin:${kin.id}` });
    }
    for (const enterprise of Object.values(state.world.enterprises ?? {})) {
      if ((enterprise.employeeAgentIds as readonly string[]).includes(residentId))
        found.push({
          otherId: enterprise.enterpriseId,
          kind: 'employer',
          factId: `enterprise:${enterprise.enterpriseId}`,
        });
    }
    return found;
  }
}
