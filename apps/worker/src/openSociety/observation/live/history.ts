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
import { CommittedRecords } from '../../committedRecords';
import { DayPages } from './dayPages';
import { WakeIndex } from './wakes';
import { DayIndex } from './dayIndex';
import { StreetIndex } from './streetIndex';
import { atlasFacts } from './atlasFacts';
import { AtlasAddresses, atlasMoment } from './atlas';
import { counterpartyOf, transactionsOf } from './events';
import { observerCurrency, observerDayLengthMs } from './source';
import { committedTradeRecords } from './trades';
import { StoryIndex } from './storyIndex';
import { openingHomesOf } from '../../housing/homeNames';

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

export type ObservationCounters = {
  readonly trades: { readonly total: number; readonly insideTown: number };
  readonly speech: { readonly inPerson: number; readonly directMessages: number };
};

/** The timeline can stop at least this often. */
const FRAME_EVERY_COMMITS = 50;
/** States of the town kept to go back from; with twice as many every other one is let go. */
const STATES_KEPT = 48;
/** States somebody was shown last: dragging goes on from where it was. */
const STATES_SHOWN = 3;
const LATELY_MS = 20 * 60_000;

const messagesOf = (commit: OpenSocietyCommit) =>
  (commit.informationEvents ?? []).flatMap((event) =>
    event.type === 'MessageSent' ? [event.message] : [],
  );

function residentIds(state: OpenSocietyState): string[] {
  return Object.keys(state.residents).sort((left, right) => left.localeCompare(right));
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

/** The state after a commit, to go on from. */
type Held = { readonly commit: number; readonly state: OpenSocietyState };

/**
 * The observer's replay: committed records in sequence order, a pure applier and what the page asks
 * for by person and day. It takes no lock and writes nothing; reading stops before an incomplete tail,
 * so a town that is being written is read as of its last complete commit.
 *
 * What it holds does not grow with the records: they stay on disk and are read again from their
 * place; so many states are kept and no more, further apart the longer the town has lived; days gone
 * by are packed. The residents' money statements, most of an old town's state, are not kept: nobody
 * reads them here.
 */
export class ObservationHistory {
  readonly root: string;
  readonly manifest: OpenSocietyManifest;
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
  readonly wakes = new WakeIndex();
  private readonly records: CommittedRecords;
  readonly addresses = new AtlasAddresses();
  private state: OpenSocietyState;
  /** `times[commit]`, where commit 0 is the founding state. */
  private readonly times: number[] = [];
  private held: Held[] = [];
  private heldEvery = 1;
  private shown: Held[] = [];
  private readonly atlasFrames: AtlasMoment[] = [];
  private readonly ledger = new DayPages<Record<string, ObservationLedgerLine[]>>(() => ({}));
  private readonly quotes = new Map<string, ObservationQuote[]>();
  /** What was said to people's faces and posted where all can read. Letters and whispers are not. */
  private readonly public: AtlasSaying[] = [];
  /** Of the last daytime with talk in the streets, the frame with the most people in them. */
  private liveliest: { commit: number; day: number; out: number; heard: number } | undefined;
  private readonly interactions: ObservationInteraction[] = [];
  private readonly balances = new Map<string, number>();
  private readonly reviewAuthors = new Map<string, string>();
  private counters: ObservationCounters = {
    trades: { total: 0, insideTown: 0 },
    speech: { inPerson: 0, directMessages: 0 },
  };
  private readonly countedOrders = new Set<string>();
  /** The counters from a commit on, where they changed. */
  private readonly counted: { readonly commit: number; readonly counters: ObservationCounters }[] =
    [];
  private readonly dayLength: number;
  private readonly foundingNames: ReadonlyMap<string, string>;
  private readonly foundingMoneySupply: number;
  private lastSequence = 0;

  constructor(
    root: string,
    manifest: OpenSocietyManifest,
    /** Whoever else wants every record, once and in order. */
    private readonly onRecord: (commit: OpenSocietyCommit) => void = () => undefined,
  ) {
    this.records = new CommittedRecords(root);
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
    this.currency = observerCurrency(manifest);
    this.dayLength = observerDayLengthMs(manifest);
    this.stories = new StoryIndex(
      manifest,
      openingHomesOf(manifest.townDefinition),
      this.dayLength,
      (parcelId) => parcelName(this.map, parcelId),
    );
    const { ledger: _statements, ...opening } = initialOpenSocietyState(manifest);
    void _statements;
    this.state = opening;
    this.street = new StreetIndex(manifest, this.state);
    this.addresses.record(this.state);
    this.foundingMoneySupply = this.state.world.moneySupply;
    const foundingAt = this.state.world.clock.now;
    this.times.push(foundingAt);
    this.atlasFrames.push({ commit: 0, at: foundingAt });
    this.held.push({ commit: 0, state: this.state });
    this.counted.push({ commit: 0, counters: this.counters });
    for (const residentId of residentIds(this.state))
      this.balances.set(residentId, this.state.world.agents[residentId]?.balance ?? 0);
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

  /**
   * Reads the records not read yet, for so many milliseconds where that is said. True when there is no
   * complete one left.
   */
  refresh(forMs = Infinity): boolean {
    const until = performance.now() + forMs;
    return this.records.readOn(
      (commit) => this.apply(commit),
      () => performance.now() < until,
    );
  }

  /** How much of the town's records was read. */
  progress() {
    return this.records.progress();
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
    const target = this.clampCommit(commit);
    let i = this.counted.length - 1;
    while (this.counted[i]!.commit > target) i--;
    return this.counted[i]!.counters;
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

  framesAfter(commit: number): AtlasMoment[] {
    return this.atlasFrames.filter((f) => f.commit > commit);
  }

  atlasThrough(commit: number): AtlasMoment[] {
    const frames = this.atlasFrames.filter((f) => f.commit <= commit);
    if (frames.at(-1)?.commit !== commit) frames.push({ commit, at: this.times[commit]! });
    return frames;
  }

  /** The records of so many commits, read from the disk one after the other. */
  commits(from: number, to: number): Iterable<OpenSocietyCommit> {
    return this.records.range(from, this.clampCommit(to));
  }

  commitOf(commit: number): OpenSocietyCommit {
    return this.records.at(commit);
  }

  /** The state after exactly `commit`, replayed from the nearest one before it that is held. */
  stateAt(commit: number): OpenSocietyState {
    const target = this.clampCommit(commit);
    if (target === this.lastSequence) return this.state;
    let from = this.held[0]!;
    for (const one of [...this.held, ...this.shown])
      if (one.commit <= target && one.commit > from.commit) from = one;
    let { state } = from;
    for (const record of this.commits(from.commit + 1, target))
      state = applyOpenSocietyCommit(state, record);
    if (from.commit !== target)
      this.shown = [{ commit: target, state }, ...this.shown].slice(0, STATES_SHOWN);
    return state;
  }

  timeOf(commit: number): number {
    return this.times[this.clampCommit(commit)]!;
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

  ledgerFor(
    residentId: string,
    from: number,
    to: number,
    seq: number,
  ): readonly ObservationLedgerLine[] {
    const lines: ObservationLedgerLine[] = [];
    for (let day = this.days.dayAt(from); day <= this.days.dayAt(to); day++)
      lines.push(...(this.ledger.read(day)?.[residentId] ?? []));
    return lines.filter((line) => line.seq <= seq && line.at >= from && line.at <= to);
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
    this.onRecord(commit);
    this.rememberReviewAuthors(commit);
    const next = applyOpenSocietyCommit(this.state, commit);
    const residents = residentIds(next);
    const at = next.world.clock.now;
    this.recordLedger(next, residents, commit, at);
    this.recordSpeech(commit);
    this.recordPublic(commit, next);
    this.wakes.record(commit);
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
      commit.sequence % FRAME_EVERY_COMMITS === 0 ||
      changedDay
    )
      this.showFrame(moment ?? { commit: commit.sequence, at }, next);
    this.addresses.record(next, this.state);
    this.state = next;
    this.lastSequence = commit.sequence;
    this.times.push(at);
    if (this.counted.at(-1)!.counters !== this.counters)
      this.counted.push({ commit: commit.sequence, counters: this.counters });
    if (commit.sequence % this.heldEvery === 0) {
      this.held.push({ commit: commit.sequence, state: next });
      if (this.held.length === 2 * STATES_KEPT) {
        this.held = this.held.filter((_, i) => i % 2 === 0);
        this.heldEvery *= 2;
      }
    }
  }

  private recordLedger(
    state: OpenSocietyState,
    residents: readonly string[],
    commit: OpenSocietyCommit,
    at: number,
  ): void {
    const page = this.ledger.write(this.days.dayAt(at));
    const transactions = transactionsOf(commit);
    for (const residentId of residents) {
      const agent = state.world.agents[residentId];
      if (agent === this.state.world.agents[residentId] && this.balances.has(residentId)) continue;
      const before = this.balances.get(residentId);
      const after = agent?.balance ?? before ?? 0;
      this.balances.set(residentId, after);
      if (before === undefined) continue;
      const delta = after - before;
      if (!Number.isFinite(delta) || Math.abs(delta) < 1e-9) continue;
      (page[residentId] ??= []).push({
        residentId,
        seq: commit.sequence,
        at,
        direction: delta > 0 ? 'in' : 'out',
        amount: Math.abs(delta),
        currency: this.currency,
        counterparty: counterpartyOf(commit, transactions(), residentId),
        description: commit.capability,
        factId: `f-${commit.sequence}-ledger-${residentId}`,
      });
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

  private showFrame(frame: AtlasMoment, state: OpenSocietyState): void {
    this.atlasFrames.push(frame);
    const { commit, at } = frame,
      hour = ((at % this.dayLength) / this.dayLength) * 24;
    if (hour < 8.5 || hour > 15.5) return;
    const heard = new Set(this.said(commit, at).map(({ resident }) => resident));
    if (heard.size === 0) return;
    const out = new Set(
      Object.keys(state.residents).filter((id) => {
        if (!isResidentPresent(state.world, id)) return false;
        const { stage } = residentActivityStage(state, id);
        return (
          /^(?:walking|riding|waiting-transit|leaving)$/u.test(stage) ||
          (stage !== 'sleeping' && openAir.test(state.world.agents[id]?.locationId ?? 'unknown'))
        );
      }),
    );
    const one = {
      commit,
      day: Math.floor(at / this.dayLength),
      out: out.size,
      heard: [...heard].filter((id) => out.has(id)).length,
    };
    const best = this.liveliest;
    if (
      one.heard > 0 &&
      (best === undefined ||
        one.day > best.day ||
        one.out > best.out ||
        (one.out === best.out && one.heard > best.heard))
    )
      this.liveliest = one;
  }

  /** Of the last daytime with talk in the streets, the frame with the most people in them. */
  lively(): number | undefined {
    return this.liveliest?.commit;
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
    const inPerson = commit.inPersonStatements?.length ?? 0;
    const directMessages = sayings(messagesOf(commit)).length;
    const { trades, speech } = this.counters;
    if (total === trades.total && inPerson + directMessages === 0) return;
    this.counters = {
      trades: { total, insideTown },
      speech: {
        inPerson: speech.inPerson + inPerson,
        directMessages: speech.directMessages + directMessages,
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
