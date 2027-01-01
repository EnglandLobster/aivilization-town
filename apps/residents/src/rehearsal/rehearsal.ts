/**
 * A rehearsal of a real run without a model: the town `residents init` founds, the runner, driver,
 * briefs and tools of `residents run`, and residents who do what the town tells them
 * (`follower.ts`). Everything they are told is held against the committed state as it is said, and
 * every advice is judged by what came of it. The same seed gives the same run, call for call.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OpenToolRequest, OpenToolResult } from '@aivilization/agent-runtime';
import { noteTown, nothingSeen, type Seen } from '../offlineSeen';
import { auditTown, OpenSocietyRuntime, residentIdentity } from '@aivilization/worker';
import {
  goodCoordinates,
  isResidentPresent,
  publicPostVacancies,
  w3PropertyStateOf,
} from '@aivilization/world';
import type { BrainAct } from '../brains/actionSpace';
import { brainRng } from '../brains/random';
import { UNSAID_WAKE_REASONS } from '../brainInput/plainText';
import { resolveCalmHabitAutopilotConfig } from '../habitAutopilot';
import { waitForPendingConsolidations } from '../memory/consolidationScheduler';
import { townManifest } from '../operator/init';
import { askOutsiders, populationLimitOf } from '../outsiders';
import { runResidentOpportunities, type ResidentDriverFactory } from '../opportunityRunner';
import { formatTownReceipt, refusalCode } from '../residentAgentReceipt';
import { createResidentDriver, residentDriverDirectory } from '../residentDriver';
import { inProcessConnection } from '../residentRoutes';
import { succeeded } from '../brains/perception';
import { withBuildings } from './builders';
import { Dealers, townDeals, type Deal } from './dealers';
import { Findings, type CountedFinding, type Rule } from './findings';
import {
  callText,
  createFollower,
  type Because,
  newFollowerState,
  type FollowerState,
  type Move,
  nextOf,
} from './follower';
import { Livelihood } from './livelihood';
import {
  asMeant,
  deedsSince,
  doneOtherwise,
  isSaid,
  otherwiseKey,
  standingOf,
  unsaidKey,
} from './meant';
import { ROSTER } from './roster';
import { slipIn, slipKey, slipText } from './slips';
import { paceOf, ThinkingTime } from './thinkingTime';
import {
  busyUntil,
  dearerThanTheySaid,
  holdingsOf,
  inAnotherName,
  mostForAMeal,
  namesInRows,
  needlessWake,
  notAtItsPrice,
  pricedWithoutId,
  receiptAgainstChange,
  rowsAgainstRecords,
  TownRecords,
  townTime,
  UnreadWords,
  wantOfGoods,
  wrongWayRound,
} from './truth';
import { unreadable } from './words';

export type RehearsalOptions = {
  readonly seed: string;
  /** Simulated hours from the founding. */
  readonly hours: number;
  readonly residents?: number;
  readonly concurrency?: number;
  /** Everybody minds their living (`livelihood.ts`): no deals to see through, nothing at random. */
  readonly living?: boolean;
  /** Hours, from and to, in which nobody wakes: a month of the town's own business in a minute. */
  readonly asleep?: readonly [number, number];
  /** Prints everything this resident reads and does. */
  readonly watch?: string;
  readonly print?: (line: string) => void;
  /** Called when the town's clock enters another hour. */
  readonly onHour?: (hour: number, wakes: number, runtime: OpenSocietyRuntime) => void;
  /** Every call to the town and what it answered. */
  readonly onCall?: (actorId: string, call: OpenToolRequest, answer: OpenToolResult) => void;
};
export type RehearsalReport = {
  readonly seed: string;
  readonly hours: number;
  readonly findings: readonly CountedFinding[];
  readonly wakes: number;
  readonly calls: number;
  readonly refused: number;
  /** Advice carried out as written, and how it went. */
  readonly advice: {
    readonly followed: number;
    readonly worked: number;
    /** Refused, but the town or the resident had changed since the advice was given. */
    readonly overtaken: Readonly<Record<string, number>>;
  };
  /** Wakes that went on at the next instant, and those of them whose answer came too late. */
  readonly goneOn: number;
  readonly tooLate: number;
  /** Calls that came out other than they were meant, those refused, and those held against what was meant. */
  readonly slips: { readonly made: number; readonly asked: number; readonly compared: number };
  /** What the outside did with its extra help, in order. */
  readonly support: readonly string[];
  readonly simulatedMs: number;
  readonly elapsedMs: number;
  readonly seen: Seen;
};

type Known = {
  readonly foreign: number;
  readonly acts: number;
  readonly now: number;
  /** Where everybody was. */
  readonly places: ReadonlyMap<string, string | null | undefined>;
};
type Pending = {
  readonly move: Move;
  /** The town as it was when the advice was read. */
  readonly told: Known;
};
type Resident = {
  readonly follower: FollowerState;
  /** Commits of their own calls, and those that did something. */
  ownCommits: number;
  acts: number;
  move: Move | undefined;
  /** The town as it was when their last slip was refused. */
  slippedAt: Known | undefined;
  readAt: Known;
  /** The town as it was when the advice behind the last move was read. */
  told: Known;
  /** When each advice text was read. */
  readonly adviceAt: Map<string, Known>;
  wokeAt: number;
  waitTold: { readonly at: number; readonly text: string } | undefined;
  /** Since when their body has been seen idle after that. */
  freeFrom: number | undefined;
  /** Where and when they were told to arrive. */
  trip:
    | {
        readonly at: number;
        readonly toldAt: number;
        readonly place: string;
        readonly text: string;
      }
    | undefined;
};

/**
 * Leaving some minutes later, or a crowded road, can cost one bus (30 min); each leg waits for the
 * town's grid, and a long walk among others takes some minutes more.
 */
const ROAD_MARGIN_MS = 60 * 60_000;
/** So many of the texts somebody read are kept, with how the town was then: more than a wake reads. */
const TEXTS_KEPT = 60;
const PROMISES_TO_TELL = /会(?:通知|告诉|提醒|叫醒)你/u;
const EMPTY = /^\(没有记录\)|^没有想起相关的事|\bempty=/u;
const TIME = /第 (\d+) 天 (\d{2}):(\d{2})/u;
const instant = (text: string): number | undefined => {
  const [, day, hour, minute] = TIME.exec(text) ?? [];
  return day === undefined
    ? undefined
    : ((Number(day) - 1) * 24 * 60 + Number(hour) * 60 + Number(minute)) * 60_000;
};

export async function rehearse(options: RehearsalOptions): Promise<RehearsalReport> {
  const started = Date.now();
  const root = mkdtempSync(join(tmpdir(), 'rehearsal-'));
  const founded = townManifest(options.residents ?? 40, options.seed);
  const manifest = options.living === true ? founded : withBuildings(founded);
  const runtime = new OpenSocietyRuntime(join(root, 'town'), manifest);
  try {
    const town = playerOf(runtime, join(root, 'town'), options);
    if (options.asleep !== undefined) {
      const [from, to] = options.asleep;
      await town.live(from);
      town.sleepUntil(to);
    }
    await town.live(options.hours);
    return town.report(started);
  } finally {
    await waitForPendingConsolidations();
    runtime.close();
    rmSync(root, { recursive: true, force: true });
  }
}

/** A town played by its scripted residents: they live on hour by hour, and then it is looked over. */
export type TownPlayer = {
  live(untilHour: number): Promise<void>;
  /** Nobody wakes; the town goes on by itself. */
  sleepUntil(hour: number): void;
  report(started: number): RehearsalReport;
};

export function playerOf(
  runtime: OpenSocietyRuntime,
  /** The directory of the town. */
  root: string,
  options: RehearsalOptions,
  /** What its people see through besides, each asked for as the town goes on. */
  errands: readonly (() => readonly Deal[])[] = [],
  /** Of several towns one book, for whoever moves between them. */
  {
    followers = new Map<string, FollowerState>(),
    read = new Set<string>(),
    towns = [runtime],
  }: {
    /** What each of them remembers. */
    readonly followers?: Map<string, FollowerState>;
    /** The words said to them that they have read, wherever they read them. */
    readonly read?: Set<string>;
    /** What is in another town has a name they know. */
    readonly towns?: readonly OpenSocietyRuntime[];
  } = {},
): TownPlayer {
  const { seed } = options;
  const { policy } = runtime.manifest;
  // How late the runner itself may start a wake.
  const late = policy.wakeGrid?.quantumMs ?? 60_000;
  const findings = new Findings();
  const residents = new Map<string, Resident>();
  const vocabulary = new Set(towns.flatMap((town) => [...townWords(town)]));
  const words = new UnreadWords(runtime.state.world.clock.now, read);
  const deals = [...(options.living === true ? [] : townDeals(runtime)), ...errands];
  const dealers = deals.length === 0 ? undefined : new Dealers(runtime, deals);
  const livelihood = options.living === true ? new Livelihood(runtime) : undefined;
  const asked = new Map<BrainAct, number>();
  const bought = new Map<string, number>();
  const slipping = brainRng(`${seed}|slips`);
  /** How often each slip was made, and those of them held against what was meant. */
  const slips = new Map<string, number>();
  const compared = new Set<string>();
  const slipped = { made: 0, asked: 0, compared: 0 };
  let awake = 0;
  const time = new ThinkingTime(() => awake);
  const paces = new Map<string, () => number>();
  let requests = 0;
  let wakes = 0;
  let calls = 0;
  let refused = 0;
  let goneOn = 0;
  let tooLate = 0;
  let hour = -1;
  const advice = { followed: 0, worked: 0, overtaken: {} as Record<string, number> };
  const now = () => runtime.state.world.clock.now;

  let recordsAt = -1;
  let records: TownRecords;
  const townRecords = () => {
    if (recordsAt !== runtime.state.revision) {
      records = new TownRecords(runtime.state);
      recordsAt = runtime.state.revision;
    }
    return records;
  };
  let placesAt = -1;
  let places: ReadonlyMap<string, string | null | undefined> = new Map();
  const placesNow = () => {
    if (placesAt !== runtime.state.revision) {
      placesAt = runtime.state.revision;
      places = new Map(
        Object.values(runtime.state.world.agents).flatMap(({ agentId, locationId: from }) => {
          // Somebody on the way is nowhere: they are not met where they set out from.
          const locationId = runtime.state.world.transitByAgent?.[agentId] ? null : from;
          const name = residentIdentity(runtime.state, runtime.manifest, agentId)?.displayName;
          return [agentId, ...(name === undefined ? [] : [name])].map(
            (key): [string, string | null | undefined] => [key, locationId],
          );
        }),
      );
    }
    return places;
  };
  const movedSince = (call: Move, then: Known | undefined) =>
    Object.values(call.args).some(
      (value) =>
        typeof value === 'string' &&
        placesNow().has(value) &&
        then?.places.get(value) !== placesNow().get(value),
    );
  /** Where the body is taking this resident. */
  const headingFor = (actorId: string): string | undefined => {
    const intent = runtime.state.residents[actorId]?.body?.intent;
    const leg = intent?.status === 'active' ? intent.legs[intent.leg] : undefined;
    return leg?.kind === 'go' ? leg.to : undefined;
  };
  const hasArrived = (actorId: string, { args }: Because['written']) => {
    const { agents, locations, enterprises } = runtime.state.world;
    const here = agents[actorId]?.locationId;
    const to = String(args.destination);
    return (
      here != null &&
      (here === to ||
        locations[here]?.name === to ||
        enterprises[to]?.placeId === here ||
        placesNow().get(to) === here)
    );
  };
  const known = (one: Resident): Known => ({
    foreign: runtime.state.revision - one.ownCommits,
    acts: one.acts,
    now: now(),
    places: placesNow(),
  });
  const resident = (actorId: string): Resident => {
    let one = residents.get(actorId);
    if (one === undefined) {
      const follower = followers.get(actorId) ?? newFollowerState();
      followers.set(actorId, follower);
      one = {
        follower,
        ownCommits: 0,
        acts: 0,
        move: undefined,
        slippedAt: undefined,
        readAt: { foreign: 0, acts: 0, now: 0, places },
        told: { foreign: 0, acts: 0, now: 0, places },
        adviceAt: new Map(),
        wokeAt: 0,
        waitTold: undefined,
        freeFrom: undefined,
        trip: undefined,
      };
      residents.set(actorId, one);
    }
    return one;
  };
  const report = (
    rule: Rule,
    actorId: string,
    key: string,
    told: string,
    fact: string,
    call?: string,
    at = now(),
  ) => {
    findings.add({
      rule,
      key,
      actorId,
      at,
      when: townTime(at),
      told,
      fact,
      ...(call === undefined ? {} : { call }),
    });
  };

  /** What people call a thing beside its ID. */
  const namesOf = (id: string): readonly string[] => {
    const person = residentIdentity(runtime.state, runtime.manifest, id)?.displayName;
    if (person !== undefined) return [person];
    return (townRecords().byId.get(id) ?? [])
      .flatMap(({ name, label, serviceText, commodity }) => [name, label, serviceText, commodity])
      .filter((one): one is string => typeof one === 'string' && one !== '');
  };
  /** What goes with the thing of that ID, and might be written for it. */
  const nearTo = (id: string): readonly string[] => {
    const { world } = runtime.state;
    if (world.agents[id] !== undefined) return namesOf(id);
    const fields = (townRecords().byId.get(id) ?? []).flatMap((record) =>
      Object.entries(record).flatMap(([key, value]) =>
        typeof value === 'string' &&
        /^(?:name|commodity)$|(?:place|enterprise|parcel|property|bundle|seller)Id$/iu.test(key)
          ? [value]
          : [],
      ),
    );
    const there = Object.values(world.enterprises).flatMap(({ placeId, enterpriseId }) =>
      placeId === id ? [enterpriseId] : [],
    );
    const bare = id.includes(':') ? [id.slice(id.indexOf(':') + 1)] : [];
    return [...new Set([...fields, ...there, ...bare])].filter((one) => one !== id);
  };
  /** Who owes money may think of giving it instead of settling the debt. */
  const otherTool = ({ name, args }: Move): { name: string; args: Move['args'] } | undefined => {
    const debt = runtime.state.agreements?.obligations[String(args['ref_id'])];
    return name !== 'respond_agreement' ||
      args['answer'] !== 'pay' ||
      debt?.content.kind !== 'money'
      ? undefined
      : {
          name: 'transfer_pay',
          args: { to_account: debt.creditorId, amount_yuan: debt.content.amountCents / 100 },
        };
  };

  /** One call to the town, as the resident's driver makes it. */
  function ask(actorId: string, request: OpenToolRequest): OpenToolResult {
    const one = resident(actorId);
    const before = holdingsOf(runtime.state, actorId);
    const slip = one.move?.slip?.is;
    const then = slip === undefined ? undefined : standingOf(runtime);
    const at = now();
    if (at !== one.wokeAt)
      report(
        'clock',
        actorId,
        '办事时镇上的钟已经走了',
        `${townTime(one.wokeAt)} 醒的`,
        `${townTime(at)} 才办`,
        callText({ name: request.name, args: request.arguments }),
      );
    const answer = runtime.invoke(actorId, request);
    options.onCall?.(actorId, request, answer);
    const after = holdingsOf(runtime.state, actorId);
    one.ownCommits += after.revision - before.revision;
    const { name: tool, arguments: args } = request;
    const { ok, content: text } = formatTownReceipt(tool, answer, args);
    const call = callText({ name: tool, args });
    calls += 1;
    if (!ok) refused += 1;
    if (ok && after.revision !== before.revision) one.acts += 1;
    if ('cause' in answer)
      report(
        'words',
        actorId,
        `没有说法的拒绝：${String(answer.cause)}`,
        text,
        String(answer.cause),
        call,
      );
    for (const wrong of receiptAgainstChange({
      tool,
      ok,
      text,
      asked: JSON.stringify(args),
      now: at,
      before,
      after,
    }))
      report('told', actorId, wrong.key, text, wrong.fact, call);
    const undone = ok ? undefined : deedsSince(runtime, before.revision);
    if (undone !== undefined && undone.size > 0)
      report(
        'told',
        actorId,
        `${tool} 说没办成，却办了一些`,
        text,
        [...undone]
          .map(([key, value]) => `${key}=${String(value)}`)
          .slice(0, 8)
          .join('，'),
        call,
      );
    if (ok && typeof args.text === 'string') {
      const commits = runtime.journal.readCommits(
        before.revision + 1,
        after.revision - before.revision,
      );
      for (const wrong of inAnotherName(
        commits,
        actorId,
        args.text,
        (id) => runtime.state.world.agents[id] !== undefined,
      ))
        report('told', actorId, `${tool}：${wrong.key}`, text, wrong.fact, call);
      if (tool === 'propose_agreement')
        for (const wrong of commits.flatMap((one) => wrongWayRound(one, actorId, args.template)))
          report('meant', actorId, wrong.key, text, wrong.fact, call);
    }
    if (slip !== undefined && then !== undefined) {
      slipped.made += 1;
      if (!ok) {
        slipped.asked += 1;
        one.slippedAt = known(one);
      }
      // The same slip is held against the same act once.
      else if (slip.way !== 'step-ahead' && !compared.has(slipKey(slip))) {
        compared.add(slipKey(slip));
        slipped.compared += 1;
        const meant = asMeant(runtime, then, actorId, request, slip);
        const done = { facts: deedsSince(runtime, then.revision), text };
        const wrong =
          meant !== undefined
            ? doneOtherwise(slip, meant, done, namesOf)
            : slip.mustAsk
              ? `${slip.about} 该问没有问；照他的意思本来办不成`
              : undefined;
        if (wrong !== undefined) report('meant', actorId, otherwiseKey(slip), text, wrong, call);
      }
    }
    if (!ok)
      for (const wrong of wantOfGoods({ state: runtime.state, actorId, tool, args, text }))
        report('hidden', actorId, wrong.key, text, wrong.fact, call);
    if (ok && tool === 'query_table') {
      const topic = args.topic as keyof typeof ROSTER;
      for (const wrong of [
        ...rowsAgainstRecords(answer.data, townRecords()),
        ...pricedWithoutId(answer.data),
        ...namesInRows(answer.data, runtime),
      ])
        report('told', actorId, `${topic}：${wrong.key}`, wrong.fact, wrong.fact, call);
      if (Object.keys(args).length === 1)
        for (const { what, shownBy } of ROSTER[topic]?.(runtime, actorId) ?? [])
          if (
            !shownBy.some((word) =>
              typeof word === 'string' ? text.includes(word) : word.test(text),
            )
          )
            report(
              'hidden',
              actorId,
              `${topic} 表里没有：${what}`,
              text,
              shownBy.join(' / '),
              call,
            );
    }
    // What it promises to tell them, something must be set to tell.
    if (ok && PROMISES_TO_TELL.test(text) && tool !== 'wait_until' && tool !== 'query_table') {
      const { residents: minds, reminders } = runtime.state;
      const pending =
        after.busyUntil > at ||
        minds[actorId]?.body?.intent?.status === 'active' ||
        Object.values(reminders).some((one) => one.ownerId === actorId && !one.done) ||
        // A building under way tells its owner when it is finished.
        Object.values(w3PropertyStateOf(runtime.state.world).construction?.open ?? {}).some(
          (work) => work.principalId === actorId,
        );
      if (!pending)
        report(
          'told',
          actorId,
          `${tool} 答应会通知，却没有安排`,
          text,
          '没有在做的事，也没有提醒',
          call,
        );
    }
    // Lying down or starting work first puts the journey off, by their own choice.
    if (ok && after.busyUntil !== before.busyUntil) one.trip = undefined;
    if (ok && tool === 'go_to') {
      const arrival = instant(/约 (第 \d+ 天 \d{2}:\d{2}) 到/u.exec(text)?.[1] ?? '');
      const place = headingFor(actorId);
      one.trip =
        arrival === undefined || place === undefined
          ? undefined
          : { at: arrival, toldAt: at, place, text };
    }
    if (ok && tool === 'wait_until') {
      const until = instant(
        /最晚 ([^；。]+?) 醒来|([^；。]+?) 结束就叫醒你/u.exec(text)?.[0] ?? '',
      );
      one.waitTold = until === undefined ? undefined : { at: until, text };
    }
    return answer;
  }

  // An idle production line can take a delivery before the buyer wakes up.
  // Only count the shortage as new if the exact shipment arrived and the firm
  // then committed enough material to production to consume that entire order.
  const attemptedAt = new WeakMap<Because, number>();
  function usedDelivery(actorId: string, advice: Because): boolean {
    const { as_enterprise_id: firm, commodity, quantity } = advice.written.args;
    const start = attemptedAt.get(advice);
    if (
      start === undefined ||
      typeof firm !== 'string' ||
      typeof commodity !== 'string' ||
      typeof quantity !== 'number' ||
      quantity <= 0
    )
      return false;
    let delivery: string | undefined;
    let arrived = false;
    let used = 0;
    for (let from = start + 1; from <= runtime.state.revision; from += 128) {
      for (const commit of runtime.journal.readCommits(from, 128))
        for (const event of commit.worldEvents ?? []) {
          if (event.type === 'PortTradeSettled' && delivery === undefined) {
            const p = event.payload;
            if (
              p.asked &&
              p.direction === 'import' &&
              p.actorId === actorId &&
              p.asEnterpriseId === firm &&
              p.commodity === commodity &&
              p.quantity === quantity
            )
              delivery = event.id;
          }
          if (
            event.type === 'FreightArrived' &&
            event.payload.arrived.some(
              (one) =>
                one.id === delivery &&
                one.receiver?.kind === 'enterprise' &&
                one.receiver.id === firm,
            )
          )
            arrived = true;
          if (arrived && event.type === 'FactoryBatchStarted') {
            const { enterpriseId, evaluation } = event.payload.session;
            if (enterpriseId === firm && evaluation.kind === 'recipe') {
              used += evaluation.consumed[commodity] ?? 0;
              if (used >= quantity) return true;
            }
          }
        }
    }
    return false;
  }

  /** What came of the last move, judged when the resident reads the answer. */
  function judge(actorId: string, { move, told }: Pending, answer: string): void {
    const one = resident(actorId);
    const ok = succeeded(answer);
    const call = callText(move);
    // What came of a slip was looked at as it was made.
    if (move.slip !== undefined) return;
    if (move.corrects !== undefined && ok) {
      const { slip, answer: refusal } = move.corrects;
      const then = one.slippedAt;
      const words = typeof slip.value === 'string' ? [slip.value, ...namesOf(slip.value)] : [];
      const isNamed =
        refusal.includes(slip.about.split('.').at(-1)!) ||
        isSaid(refusal, words) ||
        // Sent to the table that lists it is told too.
        (slip.way === 'other-name' && /\bquery_table\b/u.test(refusal));
      if (
        !isNamed &&
        refusalCode(refusal) !== 'necessary-facts' &&
        then?.now === one.readAt.now &&
        then.foreign === one.readAt.foreign
      )
        report(
          'hidden',
          actorId,
          unsaidKey(slip),
          refusal,
          `本来要办的当场就办成了：${answer}`,
          call,
        );
    }
    if (move.again !== undefined) {
      const { advice: done, answer: first } = move.again;
      const code = refusalCode(answer);
      // Another figure in the same words is a step made.
      if (
        ok ||
        code !== refusalCode(first) ||
        answer.split('\n', 2).join() !== first.split('\n', 2).join()
      )
        return;
      // Woken on the way: they are not there yet.
      if (done.written.name === 'go_to' && !hasArrived(actorId, done.written)) return;
      // They were sent to another place than the one the same words still name.
      const named = move.args['place_id'];
      if (
        done.written.name === 'go_to' &&
        named !== undefined &&
        named !== done.written.args['destination']
      )
        return;
      // Whoever was to be met has moved on: the same words are true again.
      if (movedSince(move, one.adviceAt.get(first))) return;
      if (usedDelivery(actorId, done)) {
        const key = '进货到店后已用于生产';
        advice.overtaken[key] = (advice.overtaken[key] ?? 0) + 1;
        return;
      }
      report(
        'advice',
        actorId,
        `照「${plainly(done.written.text)}」办了，${move.name} 还是 ${code}`,
        `先说：${first}\n办完再试：${answer}`,
        '叫做的事做成了，原来的事还是同一个理由办不成',
        call,
      );
      return;
    }
    const { because } = move;
    if (because === undefined) return;
    advice.followed += 1;
    const said = around(because.source, because.written.text);
    const where = because.after === undefined ? '简报' : `${because.after.name} 的回执`;
    const as = `${where}叫人 ${plainly(because.written.text)}`;
    const mine = resident(actorId);
    const changed =
      told.now !== now() ||
      told.foreign !== runtime.state.revision - mine.ownCommits ||
      told.acts !== mine.acts;
    if (ok) {
      // A thing they were told of earlier may be gone: the driver quit, and the job with him.
      if (EMPTY.test(answer) && changed) advice.overtaken[as] = (advice.overtaken[as] ?? 0) + 1;
      else if (EMPTY.test(answer)) report('advice', actorId, `${as}，却是空的`, said, answer, call);
      else advice.worked += 1;
      return;
    }
    const code = refusalCode(answer) ?? '?';
    // What the resident filled in is theirs; that the call takes the argument is the town's word.
    if (because.filled && !/argument|unknown-tool/u.test(code)) return;
    if (because.written.holes.includes('') && code === 'missing-argument') return;
    // To be done when its time comes: the town said so, and says it again.
    if (because.refusedFor === code && /到时候再/u.test(nextOf(because.source) ?? '')) return;
    // Shown first what is between them; asked once more, it is done (`highRiskGate.ts`).
    if (code === 'necessary-facts') return;
    // They were told what they are busy with when it began; whether a room is full is seen on going.
    if (
      (changed || ['agent-busy', 'outwork-away', 'place-full'].includes(code)) &&
      !/argument|unknown-tool/u.test(code)
    ) {
      const key = `${as}：${code}`;
      advice.overtaken[key] = (advice.overtaken[key] ?? 0) + 1;
      return;
    }
    report('advice', actorId, `${as}，当场照做却是 ${code}`, said, answer, call);
  }

  const createDriver: ResidentDriverFactory = (input) => {
    const { actorId } = input;
    const one = resident(actorId);
    const watch = options.watch === actorId ? options.print : undefined;
    const pace = paces.get(actorId) ?? paceOf(seed, actorId);
    paces.set(actorId, pace);
    const client = createFollower({
      actorId,
      town: root,
      seed,
      state: one.follower,
      asked,
      bought,
      dealing: (brief) =>
        dealers?.has(actorId) === true ? { move: () => dealers.next(actorId, brief) } : undefined,
      ...(livelihood === undefined
        ? {}
        : { living: (brief: string) => livelihood.next(actorId, brief) }),
      onMove: (move) => {
        one.move = move;
        if (move.because) attemptedAt.set(move.because, runtime.state.revision);
        const source = move.because?.source;
        // Read so long ago that it is not kept: all may have changed since.
        one.told =
          source === undefined
            ? one.readAt
            : (one.adviceAt.get(source) ?? { ...one.readAt, now: 0, acts: 0 });
        watch?.(
          `> ${callText(move)}${move.because === undefined ? '' : `   （照做：${move.because.written.text}）`}`,
        );
      },
      onRead: (role, text) => {
        watch?.(role === 'system' ? '（系统提示）' : text);
        // Who died in the middle of it reads nothing any more.
        if (runtime.state.residents[actorId]?.gone !== undefined) return;
        one.readAt = known(one);
        one.adviceAt.set(text, one.readAt);
        // What was read long ago is acted on no more.
        if (one.adviceAt.size > TEXTS_KEPT) one.adviceAt.delete(one.adviceAt.keys().next().value!);
        for (const wrong of unreadable(
          text,
          townRecords(),
          new Set([...vocabulary, ...ownWords(one.move)]),
        ))
          report(
            'words',
            actorId,
            wrong.key,
            around(text, wrong.fact.replace(/^「|」$/gu, '')),
            wrong.fact,
            role === 'tool' && one.move ? callText(one.move) : undefined,
          );
        if (role === 'tool' && one.move !== undefined)
          judge(actorId, { move: one.move, told: one.told }, text);
        if (role === 'user' && text.includes('【')) briefIsSo(actorId, text);
        else words.reads(runtime.state, actorId, text);
      },
      slip: (meant, asksOnly) =>
        slipIn(meant, {
          rng: slipping,
          tried: slips,
          nearTo,
          landlords: ['public', '开发商'],
          otherTool,
          asksOnly,
        }),
      think: async (admission) => {
        if (admission?.priority !== 'background') await time.think(pace());
        return now() === one.wokeAt;
      },
    });
    return createResidentDriver(
      {
        kind: 'agent',
        model: 'rehearsal',
        client,
        debugFeedback: false,
      },
      {
        ...input,
        connection: inProcessConnection(
          runtime,
          actorId,
          () => `call-${runtime.state.revision}-${++requests}`,
        ),
        invoke: (request) => Promise.resolve(ask(actorId, request)),
      },
    );
  };

  const woke = new Map<
    string,
    { cash: number; place: string | null | undefined; at: number; reason: string }
  >();

  /** The figures a brief opens with are the resident's own at that moment. */
  function briefIsSo(actorId: string, text: string): void {
    const then = woke.get(actorId);
    if (then === undefined) return;
    const at = /时间：(第 \d+ 天 \d{2}:\d{2})/u.exec(text)?.[1];
    if (at !== undefined && at !== townTime(then.at))
      report('told', actorId, '简报里的时间不对', at, townTime(then.at));
    const cash = /现金 ([\d,.]+) 元/u.exec(text)?.[1]?.replaceAll(',', '');
    if (cash !== undefined && Number(cash) !== then.cash / 100)
      report('told', actorId, '简报里的现金不对', cash, String(then.cash / 100));
    if (then.place && !text.includes(then.place) && !text.includes('外出务工：'))
      report('told', actorId, '简报里的地点不对', text.slice(0, 200), then.place);
    const present = /在这里的人（[^\n]*?）：([^\n]*)/u.exec(text)?.[1] ?? '';
    for (const firm of Object.values(runtime.state.world.enterprises))
      if (
        firm.placeId === then.place &&
        firm.status === 'active' &&
        new RegExp(`（${String(firm.ownerAgentId)}）(?!\\[[^\\]]*这家店的老板)`, 'u').test(present)
      )
        report('hidden', actorId, '老板就在店里，没说谁是老板', present, String(firm.ownerAgentId));
    for (const [, post] of text.matchAll(/在招的一个(.+?)岗位/gu))
      if (publicPostVacancies(runtime.state.world, post!) === 0)
        report('told', actorId, '说在招的岗位已经有人了', text, `${post} 没有空位`);
    for (const wrong of words.missedBy(runtime.state, actorId, text, then.at))
      report('hidden', actorId, wrong.key, text, wrong.fact);
    const why = /为什么醒：([^\n]*)/u.exec(text)?.[1];
    if (why !== undefined && UNSAID_WAKE_REASONS.some((words) => why.includes(words)))
      report(
        'words',
        actorId,
        `说不出为什么叫醒：${then.reason.split(':').slice(0, 3).join(':')}`,
        why,
        then.reason,
      );
  }

  /** Everybody who was told when they would be woken is: no later, once their body is free. */
  function promisesKept(): void {
    const at = now();
    for (const [actorId, one] of residents) {
      if (one.waitTold === undefined) continue;
      const mind = runtime.state.residents[actorId];
      if (
        mind === undefined ||
        mind.gone !== undefined ||
        !isResidentPresent(runtime.state.world, actorId) ||
        busyUntil(runtime.state, actorId) > at ||
        mind.body?.intent?.status === 'active'
      ) {
        one.freeFrom = undefined;
        continue;
      }
      one.freeFrom ??= at;
      if (at - Math.max(one.freeFrom, one.waitTold.at) <= late) continue;
      report(
        'told',
        actorId,
        '说好几点叫醒，过了没有叫',
        one.waitTold.text,
        `${townTime(one.freeFrom)} 起闲着，到 ${townTime(at)} 还没叫醒`,
      );
      one.waitTold = undefined;
    }
  }

  /** Whether there was a reason to wake this resident now. */
  function onWake(actorId: string, turnId: string): void {
    const { state } = runtime;
    const at = now();
    const reason = state.turns[turnId]?.reason ?? '';
    const agent = state.world.agents[actorId]!;
    woke.set(actorId, {
      cash: agent.balance,
      place: state.world.transitByAgent?.[actorId] === undefined ? agent.locationId : undefined,
      at,
      reason,
    });
    const busy = busyUntil(state, actorId);
    const { trip } = resident(actorId);
    resident(actorId).trip = undefined;
    const presence = state.residents[actorId]?.presence;
    // Who was worn out and fell asleep on the way is late by their own body, not by what was said.
    const slept =
      trip !== undefined &&
      Object.values(state.world.residentRest?.sessions ?? {}).some(
        (one) => one.actorId === actorId && one.startedAt >= trip.toldAt,
      );
    // So is whoever a shift they had agreed to called away.
    const worked =
      trip !== undefined &&
      Object.values(state.world.enterprises).some(({ earnedPayroll }) =>
        Object.values(earnedPayroll?.claims ?? {}).some(
          (one) => one.actorId === actorId && one.startedAt >= trip.toldAt,
        ),
      );
    if (
      trip !== undefined &&
      !slept &&
      presence?.locationId === trip.place &&
      presence.arrivedAt > trip.at + ROAD_MARGIN_MS
    )
      report(
        'told',
        actorId,
        '说好几点到，晚到了很多',
        trip.text,
        `${townTime(presence.arrivedAt)} 才到`,
      );
    if (
      trip !== undefined &&
      !slept &&
      !worked &&
      at > trip.at + late &&
      agent.locationId !== trip.place &&
      state.residents[actorId]?.body?.intent?.status !== 'exited' &&
      state.residents[actorId]?.body?.intent?.status !== 'cancelled' &&
      !/stopped|cancelled/u.test(reason)
    )
      report(
        'told',
        actorId,
        '说好几点到，过了还没到',
        trip.text,
        `${townTime(at)} 人在 ${String(agent.locationId)}`,
      );
    if (
      /body-threshold:satiety/u.test(reason) &&
      state.world.activityTimeByAgent[actorId]?.activity === 'sleep'
    ) {
      const food = foodBoughtFor(state).find((good) => (agent.inventory[good] ?? 0) >= 1);
      if (food !== undefined)
        report('body', actorId, '睡着饿醒，睡前手里就有吃的', reason, `随身有 ${food}`);
    }
    const { bodyThresholds: lines } = policy.interrupts ?? {};
    for (const wrong of needlessWake({ reason, at, busy, body: agent.physiology, lines }))
      report('wake', actorId, wrong.key, reason, wrong.fact);
    for (const { spec, status, id } of state.residents[actorId]?.routines ?? []) {
      if (status !== 'active' || spec.kind !== 'eat' || busy > at) continue;
      const food = spec.foods.find((one) => (agent.inventory[one.commodity] ?? 0) >= 1);
      if (food !== undefined && agent.physiology.satiety < spec.whenSatietyBelow)
        report(
          'body',
          actorId,
          '吃饭习惯没有替居民吃',
          `习惯 ${id}：饱腹低于 ${spec.whenSatietyBelow} 就吃`,
          `饱腹 ${agent.physiology.satiety.toFixed(1)}，随身有 ${food.commodity}，醒来原因 ${reason}`,
        );
    }
  }

  const liveUntil = (hours: number) =>
    runResidentOpportunities({
      runtime,
      directory: (actorId) => residentDriverDirectory(root, 'agent', actorId),
      createDriver,
      concurrency: options.concurrency ?? 6,
      untilMs: Math.round(hours * 3_600_000),
      timeoutMs: 600_000,
      modelTime: time,
      failure: { kind: 'stop' },
      calmHabitAutopilot: resolveCalmHabitAutopilotConfig({ runMode: 'free' }),
      onTimePassed: async () => {
        await askOutsiders({
          runtime,
          populationLimit: populationLimitOf(runtime),
          ask: (question, brief, id) => {
            if (options.watch === id) options.print?.(`${question}\n${brief}`);
            for (const wrong of unreadable(brief, townRecords(), vocabulary))
              report('words', id, wrong.key, brief, wrong.fact);
            return Promise.resolve('搬');
          },
        });
      },
      onEvent: (event) => {
        if (
          (event.kind === 'started' || event.kind === 'finished') &&
          options.watch === event.actorId
        )
          options.print?.(
            `— ${townTime(now())} ${event.kind} ${runtime.state.turns[event.turnId]?.reason ?? ''}${'autopilot' in event ? '（习惯代办，没有问居民）' : ''}`,
          );
        if (event.kind === 'started') {
          awake += 1;
          wakes += 1;
          if (Math.floor(now() / 3_600_000) > hour) {
            hour = Math.floor(now() / 3_600_000);
            options.onHour?.(hour, wakes, runtime);
          }
          const one = resident(event.actorId);
          onWake(event.actorId, event.turnId);
          one.wokeAt = now();
          one.waitTold = undefined;
          one.freeFrom = undefined;
          promisesKept();
        } else if (event.kind === 'finished') {
          awake -= 1;
          const one = resident(event.actorId);
          if (event.goesOn === true) {
            goneOn += 1;
            if (now() !== one.wokeAt) tooLate += 1;
          }
          if (event.status !== 'completed') throw new Error(`${event.actorId}: ${event.summary}`);
        }
      },
    });
  const live = async (hours: number) => {
    const { status } = await liveUntil(hours);
    if (status !== 'until-reached') throw new Error(`the rehearsal ended as ${status}`);
  };
  const sleepUntil = (hour: number) => {
    while (now() < Math.round(hour * 3_600_000)) {
      const slept = runtime.advanceTime(
        Math.min(6 * 3_600_000, Math.round(hour * 3_600_000) - now()),
        `asleep-${runtime.state.revision}`,
      );
      if (!slept.ok) throw new Error(`time stopped at ${townTime(now())}: ${slept.error}`);
    }
    // Whoever was to be woken meanwhile was not, and that is this rehearsal's doing.
    for (const one of residents.values()) {
      one.waitTold = undefined;
      one.freeFrom = undefined;
      one.trip = undefined;
      one.wokeAt = now();
    }
  };
  const lookedOver = (started: number): RehearsalReport => {
    const seen = nothingSeen();
    noteTown(seen, runtime);
    // A shelf can be replenished before the next wake. Check the order against
    // the very state in which the body bought the meal, during the books replay.
    const foods = foodBoughtFor(runtime.state);
    const fills = (good: string) =>
      goodCoordinates(runtime.state.world, runtime.townDefinition?.industry?.useSpace, good)?.[
        'nutrition'
      ] ?? 0;
    // Tea in their own shop is no reason not to go out for a meal.
    const fillsLike = (bought: string) => (good: string) => fills(good) * 2 >= fills(bought);
    const faults = auditTown(runtime, root, (before, commit) => {
      for (const wrong of dearerThanTheySaid(before, commit))
        report(
          'body',
          commit.actorId,
          wrong.key,
          '本人定的吃饭习惯',
          wrong.fact,
          undefined,
          commit.at,
        );
      for (const wrong of notAtItsPrice(before, commit))
        report(
          'told',
          commit.actorId,
          wrong.key,
          '店家自己定的价',
          wrong.fact,
          undefined,
          commit.at,
        );
      for (const event of commit.worldEvents ?? []) {
        if (event.type !== 'ResidentCommerceCommitted') continue;
        for (const change of event.payload.events) {
          if (change.type !== 'OrderChanged' || !change.order.id.startsWith('bmeal-')) continue;
          const meal = change.order;
          if (before.world.residentCommerce?.orders[meal.id]) continue;
          const own = ownFoodPricedBy(
            before,
            meal.buyerId,
            foods.filter(fillsLike(meal.commodity)),
          );
          if (own !== undefined)
            report(
              'body',
              meal.buyerId,
              '身体去别家买饭，自家店里就有',
              `${townTime(meal.at)} 买了 ${meal.commodity} ×${meal.quantity}（${meal.sellerId}）`,
              own,
              undefined,
              meal.at,
            );
        }
      }
    });
    for (const fault of faults)
      report('books', '-', fault.split(':', 1)[0]!, `${options.hours} 小时后查账`, fault);
    for (const { deal, who, missing } of dealers?.unfinished(options.hours) ?? [])
      report('deal', who, `${deal}`, '-', `没有走到：${missing}`);
    return {
      seed,
      hours: options.hours,
      findings: findings.list(),
      wakes,
      calls,
      refused,
      advice,
      goneOn,
      tooLate,
      slips: slipped,
      support: supportMoves(runtime),
      simulatedMs: now(),
      elapsedMs: Date.now() - started,
      seen,
    };
  };
  return { live, sleepUntil, report: lookedOver };
}

/** Every step the outside's extra help with a good was taken back or given again. */
function supportMoves({ journal, state }: OpenSocietyRuntime): readonly string[] {
  const shares = new Map<string, number>();
  const moves: string[] = [];
  for (const commit of journal.readCommits(1, state.revision))
    for (const event of commit.worldEvents ?? []) {
      if (event.type !== 'OutsideSupportReviewed') continue;
      for (const [good, { share }] of Object.entries(event.payload.support)) {
        const before = shares.get(good) ?? 1;
        if (share !== before)
          moves.push(`${townTime(event.payload.at)} ${good} ${before}→${share}`);
        shares.set(good, share);
      }
    }
  return moves;
}

type State = OpenSocietyRuntime['state'];
/** What people here eat: the goods their bodies have bought as meals. */
const foodBoughtFor = (state: State): readonly string[] => [
  ...new Set(
    Object.values(state.world.residentCommerce?.orders ?? {})
      .filter((order) => order.id.startsWith('bmeal-'))
      .map((order) => order.commodity),
  ),
];
function ownFoodPricedBy(
  state: State,
  actorId: string,
  meals: readonly string[],
): string | undefined {
  for (const offer of Object.values(state.world.residentCommerce?.offers ?? {})) {
    const firm =
      offer.sellerAccount?.kind === 'enterprise'
        ? state.world.enterprises[offer.sellerAccount.id]
        : undefined;
    if (
      firm?.ownerAgentId === actorId &&
      firm.status === 'active' &&
      offer.active &&
      offer.unitPrice <=
        Math.min(mostForAMeal(state, actorId), state.world.agents[actorId]?.balance ?? 0) &&
      meals.includes(offer.commodity) &&
      (offer.shelf ?? 0) + Math.floor(firm.inventory[offer.commodity] ?? 0) >= 1
    )
      return `「${firm.name}」有 ${offer.commodity}，标价 ${offer.unitPrice / 100} 元`;
  }
  return undefined;
}

/** What the resident wrote themselves is repeated to them as they wrote it. */
const ownWords = (move: Move | undefined): readonly string[] =>
  Object.values(move?.args ?? {}).filter((value) => typeof value === 'string');
const plainly = (text: string) => text.replace(/"[^"]*"/gu, '"…"').replace(/\d+(?:\.\d+)?/gu, '#');
/** The part of a long text that says something, with a little before and after. */
const around = (text: string, piece: string): string => {
  const at = text.indexOf(piece);
  return at < 0 ? text.slice(0, 300) : text.slice(Math.max(0, at - 120), at + piece.length + 120);
};

/** The Latin words of this town's own definition: IDs of goods, recipes, places, posts, policies. */
function townWords(runtime: OpenSocietyRuntime): ReadonlySet<string> {
  const words = new Set<string>();
  const walk = (value: unknown): void => {
    if (typeof value === 'string') {
      if (/^[A-Za-z][\w.:-]*$/u.test(value)) words.add(value);
    } else if (value !== null && typeof value === 'object')
      for (const [key, entry] of Object.entries(value)) {
        if (/[-.:]/u.test(key)) words.add(key);
        walk(entry);
      }
  };
  walk(runtime.townDefinition);
  return words;
}
