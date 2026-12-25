/**
 * Many short lives of a town in which people do anything the contract lets them, and life gets in
 * the way: whoever they deal with sleeps, travels, moves away, falls ill or dies; places are full,
 * shelves empty, purses too; the power goes. After every step, and at the end, the town is held to
 * a few laws (`laws.ts`). Everything follows from the seed; a broken law is lived again with ever
 * fewer steps, until none can go, and what is left is written down to be played again.
 */
import { isDeepStrictEqual } from 'node:util';
import {
  domesticMoney,
  type OpenSocietyManifest,
  type OpenSocietyRuntime,
} from '@aivilization/worker';
import { isResidentPresent } from '@aivilization/world';
import { brainRng, type BrainRng } from '../brains/random';
import { callText, nextOf } from '../rehearsal/follower';
import { goodsAsked, receiptAgainstChange, townTime, wantOfGoods } from '../rehearsal/truth';
import { writtenCalls, type WrittenCall } from '../rehearsal/writtenCalls';
import { County, HOUR_MS } from '../county';
import {
  codeIn,
  goHome,
  LAWS,
  onlyForAbsence,
  RECKONINGS,
  tried,
  wake,
  type Answer,
  type Fault,
  type Law,
  type Pursuit,
  withoutASide,
} from './laws';
import {
  adultsIn,
  askedNow,
  canAct,
  carriedOut,
  castOf,
  guestsIn,
  goodsKnown,
  isFree,
  isUnderWay,
  reaches,
  somethingToDo,
  troubleFor,
  type Act,
  type Move,
  type Scene,
} from './moves';

/** Something about a town's people before it opens that no act of theirs brings about. */
export type Lot = {
  readonly town: number;
  /** Which of its people, counted by ID. */
  readonly person: number;
  readonly body?: { readonly health: number; readonly energy: number; readonly satiety: number };
  readonly goods?: { readonly good: string; readonly quantity: number };
};
type Step = { readonly n: number; readonly move: Move; readonly made: readonly string[] };
/** A life of a town, written down: played again it goes the same way. */
export type Life = {
  readonly seed: string;
  readonly residents: number;
  readonly towns: number;
  readonly lots: readonly Lot[];
  readonly steps: readonly Step[];
  /** What it is looked over for at the end. */
  readonly laws: readonly Law[];
};
export type Broken = { readonly fault: Fault; readonly life: Life };

const FIRST_REFUSED = /argument|unknown-tool/u;
/** What they are at, whom they look after, what they have no strength, money or room for: true. */
const THEIR_OWN =
  /^(?:agent-busy|outwork-away|in-transit.*|labor-effort-spent|migration:dependents|place-full)$|balance|funds|(?:fare|payer)-short/u;
const CAST = { alone: 8, amongTowns: 6 };

const opened =
  (lots: readonly Lot[], names: Map<string, number>) =>
  (manifest: OpenSocietyManifest, town: string): OpenSocietyManifest => {
    if (!names.has(town)) names.set(town, names.size);
    const agents = { ...manifest.initialWorld.agents };
    const ids = Object.keys(agents).sort();
    for (const { town: at, person, body, goods } of lots) {
      const id = ids[person % ids.length]!;
      const one = agents[id]!;
      if (at !== names.get(town)) continue;
      agents[id] = {
        ...one,
        ...(body === undefined ? {} : { physiology: { ...one.physiology, ...body } }),
        ...(goods === undefined
          ? {}
          : {
              inventory: {
                ...one.inventory,
                [goods.good]: (one.inventory[goods.good] ?? 0) + goods.quantity,
              },
            }),
      };
    }
    return { ...manifest, initialWorld: { ...manifest.initialWorld, agents } };
  };

/** A county being lived in, held to the laws at every step. */
class Living {
  readonly steps: Step[] = [];
  readonly found: { readonly fault: Fault; readonly after: number }[] = [];
  /** What agreements and cases are called now that were called otherwise when this was written down. */
  private readonly names = new Map<string, string>();
  /** The answer somebody has just read, while nothing has happened since. */
  private read: { readonly who: string; readonly text: string } | undefined;
  /** The town stopped and does not go on. */
  dead = false;
  constructor(
    readonly county: County,
    /** Looks for this one alone: what takes a trial is tried for nothing else. */
    private readonly only?: Fault,
  ) {}
  private looksFor(law: Law, key: string): boolean {
    return this.only === undefined || (this.only.law === law && this.only.key === key);
  }

  /** A town that has stopped tells no time any more. */
  private when = 0;
  private get time(): string {
    if (!this.dead) this.when = this.county.now;
    return townTime(this.when);
  }
  private note(fault: Fault): void {
    if (!this.found.some((one) => one.fault.key === fault.key && one.fault.law === fault.law))
      this.found.push({ fault, after: this.steps.length });
  }
  /** Runs something of the town's own; whatever it throws has stopped the town. */
  private async stands(what: string, run: () => void | Promise<void>): Promise<void> {
    void this.time;
    try {
      await run();
    } catch (error) {
      this.dead = true;
      const fact = error instanceof Error ? (error.stack ?? error.message) : String(error);
      const [first] = fact.split('\n');
      this.note({
        law: 'books',
        key: `镇停了：${first!.replace(/\d+/gu, '#').replace(/[\w-]*#[\w:#.-]*/gu, '#')}`,
        who: '-',
        when: this.time,
        told: what,
        fact: fact.split('\n').slice(0, 6).join('\n'),
      });
    }
  }
  private records(): readonly string[] {
    return this.county.names.flatMap((town) => {
      const { agreements } = this.county.town(town).state;
      return [
        ...Object.keys(agreements?.agreements ?? {}),
        ...Object.keys(agreements?.cases ?? {}),
      ].map((id) => `${town} ${id}`);
    });
  }

  /** `choose`: what they do is decided when they have read their brief. */
  async take(
    move: Move,
    n: number,
    { made, choose }: { readonly made?: readonly string[]; readonly choose?: Chooser } = {},
  ): Promise<Answer | undefined> {
    const known = new Set(this.records());
    let done: Move = move;
    let answer: Answer | undefined;
    if (move.kind === 'pass') await this.stands('过日子', () => this.county.pass(move.hours));
    else if (move.kind === 'cut')
      await this.stands('断电重开', async () => {
        const before = this.county.names.map((town) => this.county.town(town).state);
        await this.county.cut();
        if (this.county.names.length > 1) return;
        const [now] = this.county.names.map((town) => this.county.town(town).state);
        if (!isDeepStrictEqual(before[0], now)) throw new Error('重开后不是断电前的那个镇');
      });
    else {
      const act = made === undefined ? move : this.renamed(move);
      const runtime = this.county.town(act.town);
      if (canAct(runtime.state, act.who))
        await this.stands(callText({ ...act.call }), async () => {
          let chosen: Chosen = { call: act.call, told: act.told };
          const woke = wake(
            runtime,
            act.who,
            `chaos-${n}`,
            (brief) => {
              if (choose !== undefined) chosen = choose(brief);
              // A request is JSON; and what stops the town is written down before it does.
              chosen = { ...chosen, call: JSON.parse(JSON.stringify(chosen.call)) as Act['call'] };
              const { told: _told, ...rest } = move as Act;
              void _told;
              done = {
                ...rest,
                call: chosen.call,
                ...(chosen.told === undefined ? {} : { told: chosen.told }),
              };
              return chosen.call;
            },
            act.twice,
          );
          answer = woke;
          await this.judge({ ...act, ...chosen } as Act, woke);
        });
    }
    if (move.kind !== 'act') this.read = undefined;
    const fresh = this.dead ? [] : this.records().filter((id) => !known.has(id));
    made?.forEach((id, at) => this.names.set(id, fresh[at]?.split(' ')[1] ?? '没有这回事'));
    this.steps.push({ n, move: done, made: made ?? fresh });
    if (!this.dead)
      for (const town of this.county.names) {
        const { state } = this.county.town(town);
        const [held, supply] = [domesticMoney(state), state.world.moneySupply];
        if (held !== supply)
          this.note({
            law: 'books',
            key: '各人手里的钱加起来不是镇上的总数',
            who: '-',
            when: this.time,
            told: `总数 ${supply} 分`,
            fact: `加起来 ${held} 分`,
          });
        for (const { what, id, gone } of withoutASide(state))
          this.note({
            law: 'sides',
            key: `${what}：有一边已经不在了`,
            who: gone,
            when: this.time,
            told: id,
            fact: `${done.kind === 'act' ? callText(done.call) : done.kind} 以后，${gone} 没有了，${id} 还在`,
          });
      }
    return answer;
  }

  /** The same act by today's names for what it is about. */
  private renamed(act: Act): Act {
    const written = JSON.stringify(act).replace(
      /(?<![\w-])[AC]\d+(?![\w-])/gu,
      (id) => this.names.get(`${act.town} ${id}`) ?? id,
    );
    return JSON.parse(written) as Act;
  }

  private async judge(act: Act, answer: Answer & { again?: Answer['after'] }): Promise<void> {
    const { who, town, told } = act;
    const { name: tool, args } = act.call;
    const { state } = this.county.town(town);
    const { ok, text, before, after, brief } = answer;
    const call = callText(act.call);
    const when = this.time;
    const fault = (law: Law, key: string, said: string, fact: string) =>
      this.note({ law, key, who, when, told: `${call}\n${said}`, fact });
    if ('cause' in answer.raw)
      fault('told', `没有说法的拒绝：${String(answer.raw.cause)}`, text, String(answer.raw.cause));
    if (answer.again !== undefined && !isDeepStrictEqual(answer.again, after))
      fault('books', `${tool} 同一个请求来两次，记了两次`, text, JSON.stringify(answer.again));
    for (const wrong of receiptAgainstChange({
      tool,
      ok,
      text,
      asked: JSON.stringify(args),
      now: this.county.now,
      before,
      after,
    }))
      fault('told', wrong.key, text, wrong.fact);
    if (!ok && goodsAsked(args) !== undefined)
      for (const wrong of wantOfGoods({ state, actorId: who, tool, args, text }))
        fault('told', wrong.key, text, wrong.fact);
    if (!ok)
      for (const [, name] of text.matchAll(/没有叫「([^「」]+)」的(?:商品|东西|货)/gu))
        if (goodsKnown(state).some((good) => good.split('#')[0] === name))
          fault('told', `${tool} 说没有这样东西，其实有`, text, `镇上有「${name}」`);
    const saidJustNow =
      told !== undefined &&
      (brief.includes(told.text) || (this.read?.who === who && this.read.text.includes(told.text)));
    const code = answer.code ?? '';
    if (!ok && saidJustNow && !THEIR_OWN.test(code)) {
      // What they filled in themselves is theirs; that the call takes the argument is the town's word.
      const written = plainly(told.text);
      if (FIRST_REFUSED.test(code)) {
        if (!told.holes.includes(''))
          fault('told', `叫人 ${written}，照做却是 ${code}`, text, told.text);
      } else if (
        told.holes.length === 0 &&
        this.looksFor('told', `叫人 ${written}，照做一天也办不成：${code}`)
      ) {
        // Refused, they do what they are told to do first: it has to come to the end some time.
        const asks: Pursuit = {
          who,
          wants: () => act.call,
          has: (now) => !canAct(now, who),
          asked: true,
        };
        const left = await tried(this.county, town, (trial) => trial.pursue([asks], 24, 3));
        for (const words of left.values())
          if (!THEIR_OWN.test(codeIn(words)))
            fault('told', `叫人 ${written}，照做一天也办不成：${code}`, text, words);
      }
    }
    this.read = { who, text };
    const body = this.county.town(town).state.residents[who]?.body?.intent;
    // Told of something on the very moment, they may think again: that is no broken word.
    if (
      ok &&
      tool === 'go_to' &&
      body?.status === 'stopped' &&
      body.stop?.at === this.county.now &&
      // The journey this call began, not a habit that set off just then.
      body.createdRevision >= before.revision &&
      body.stop.reason !== 'interrupted'
    )
      fault(
        'told',
        `说这就动身，当场就停下：${body.stop.reason.replace(/[\w-]*\d+/gu, '#')}`,
        text,
        JSON.stringify(body.stop),
      );
    if (ok) return;
    const home = state.world.agents[who]?.residenceLocationId;
    const goesHome = tool === 'go_to' && home != null && args['destination'] === home;
    if (goesHome && this.looksFor('home', `一天多了还进不了家：${answer.code}`)) {
      const left = await tried(this.county, town, (trial) => trial.pursue([goHome(who)], 24, 2));
      for (const words of left.values())
        fault('home', `一天多了还进不了家：${answer.code}`, text, words);
    }
    if (tool === 'respond_agreement' && args['answer'] === 'accept' && this.only?.law !== 'told') {
      const wrong = await onlyForAbsence(this.county, town, who, act.call, answer.code!);
      if (wrong !== undefined) this.note(wrong);
    }
  }

  /** The end of it: what is still open is brought to an end in copies, and the books are read. */
  async lookOver(laws: readonly Law[], seed: string): Promise<void> {
    if (this.dead) return;
    for (const law of laws) {
      if (law === 'books') {
        await this.stands('查账', () => {
          for (const fact of this.county.faults())
            this.note({
              law,
              key: `查账：${fact.split(':', 1)[0]}`,
              who: '-',
              when: this.time,
              told: '查账',
              fact,
            });
        });
        continue;
      }
      const reckoning = RECKONINGS[law];
      if (reckoning === undefined) continue;
      const rng = brainRng(`${seed}|${law}`);
      const town = rng.pick(this.county.names)!;
      await this.stands(LAWS[law], async () => {
        const wrong = await tried(this.county, town, (trial) => reckoning(trial, rng));
        for (const one of wrong) this.note(one);
      });
    }
  }
}
/** The calls a text tells somebody to make now: of a sentence that goes on to a second, the first. */
const firstCalls = (text: string): readonly WrittenCall[] =>
  text
    .split(/[。；\n]/u)
    .flatMap((sentence) => writtenCalls(sentence).slice(0, 1))
    .filter(({ name }) => name !== 'query_table');
type Chosen = { readonly call: Act['call']; readonly told: WrittenCall | undefined };
type Chooser = (brief: string) => Chosen;
const plainly = (text: string) => text.replace(/"[^"]*"/gu, '"…"').replace(/\d+(?:\.\d+)?/gu, '#');

function begun(
  { seed, residents, towns, lots }: Pick<Life, 'seed' | 'residents' | 'towns' | 'lots'>,
  only?: Fault,
): Living {
  const opening = opened(lots, new Map());
  return new Living(County.found({ seed, residents, towns, opening }), only);
}

export type LifeOptions = {
  readonly seed: string;
  readonly residents: number;
  readonly towns: number;
  /** How many times something happens. */
  readonly length: number;
};
const LAST: readonly Law[] = ['home', 'out', 'paid', 'goods'];

/** A life nobody planned. */
export async function livedAtRandom(options: LifeOptions): Promise<{
  readonly broken: readonly Broken[];
  readonly lived: number;
}> {
  const { seed, residents, towns, length } = options;
  const rng = brainRng(`chaos|${seed}`);
  const lots = lotsFor(rng, options);
  const living = begun({ seed, residents, towns, lots });
  try {
    const { county } = living;
    const cast = new Map(
      county.names.map((town) => {
        return [
          town,
          castOf(county.town(town).state, towns > 1 ? CAST.amongTowns : CAST.alone, rng),
        ] as const;
      }),
    );
    /** Of several towns one is where most of it happens: its people go out, and are missed there. */
    const home = rng.pick(county.names)!;
    let n = 0;
    const act = async (town: string, who: string, choose: Chooser, twice = false) => {
      const move = { kind: 'act', town, who, call: { name: '', args: {} } } as const;
      return living.take({ ...move, ...(twice ? { twice } : {}) }, (n += 1), { choose });
    };
    for (let round = 0; round < length && !living.dead; round += 1) {
      if (rng.chance(0.1)) {
        const hours = rng.pick(towns > 1 ? [1, 1, 1, 2, 6] : [0.25, 0.25, 0.5, 1, 3, 9, 20])!;
        await living.take({ kind: 'pass', hours }, (n += 1));
        continue;
      }
      if (rng.chance(0.02)) {
        await living.take({ kind: 'cut' }, (n += 1));
        continue;
      }
      const visited = county.names.filter((name) => guestsIn(county.town(name).state).length > 0);
      const town = rng.chance(0.65)
        ? home
        : ((rng.chance(0.7) ? rng.pick(visited) : undefined) ?? rng.pick(county.names)!);
      const runtime = county.town(town);
      const people = [...cast.get(town)!, ...guestsIn(runtime.state)]
        .filter((id) => canAct(runtime.state, id))
        // Whoever is on their way somewhere mostly gets there first.
        .filter((id) => !isUnderWay(runtime.state, id) || rng.chance(0.15));
      const anybody = () => rng.pick(adultsIn(runtime.state));
      const asked = askedNow(runtime.state).filter((id) => canAct(runtime.state, id));
      const me =
        (rng.chance(0.25) ? rng.pick(asked) : undefined) ??
        (rng.chance(0.9) ? rng.pick(people) : undefined) ??
        anybody();
      // Whoever they have it to do with may be out of town, asleep or dead: that is when it shows.
      const others = cast.get(rng.chance(0.85) ? town : rng.pick(county.names)!)!;
      const rest = others.filter((id) => id !== me);
      const within = rest.filter((id) => me !== undefined && reaches(runtime.state, me, id));
      const busy = rest.filter((id) => !isFree(runtime.state, id));
      const away = busy.filter((id) => !isResidentPresent(runtime.state.world, id));
      const other = rng.pick(
        busy.length > 0 && rng.chance(0.35)
          ? away.length > 0 && rng.chance(0.7)
            ? away
            : busy
          : within.length > 0 && rng.chance(0.8)
            ? within
            : rest,
      );
      if (me === undefined || other === undefined) continue;
      const scene: Scene = { runtime, me, other, rng };
      if (rng.chance(towns > 1 ? 0.2 : 0.1)) {
        for (const [who, call] of troubleFor(scene, people))
          if (!living.dead) await act(town, who, () => ({ call, told: undefined }));
        continue;
      }
      let answer = await act(
        town,
        me,
        (brief) => {
          const acts = firstCalls(brief);
          const told = rng.chance(0.3) ? rng.pick(acts) : undefined;
          const call = told && carriedOut(told, scene);
          return call === undefined
            ? { call: somethingToDo(scene), told: undefined }
            : { call, told };
        },
        rng.chance(0.05),
      );
      // Refused, most do what they are told to do about it.
      for (let deep = 0; deep < 2 && answer?.ok === false && rng.chance(0.7); deep += 1) {
        const [told] = firstCalls(nextOf(answer.text) ?? '');
        const call = told && carriedOut(told, scene);
        if (call === undefined || living.dead) break;
        answer = await act(town, me, () => ({ call, told }));
      }
    }
    const steps = [...living.steps];
    // Each is tried out over days in a copy: two of them for every life.
    const first = rng.int(0, LAST.length - 1);
    const laws = [LAST[first]!, LAST[(first + 1 + rng.int(0, LAST.length - 2)) % LAST.length]!];
    await living.lookOver(['books', ...laws], seed);
    const broken = living.found.map(({ fault, after }) => ({
      fault,
      life: {
        seed,
        residents,
        towns,
        lots,
        steps: steps.slice(0, after + 1),
        laws: after === steps.length ? [fault.law] : [],
      },
    }));
    return { broken, lived: steps.length };
  } finally {
    living.county.close();
  }
}
/** Some are ill or worn out when it begins, and some have something few others have. */
function lotsFor(rng: BrainRng, { towns, seed, residents }: LifeOptions): readonly Lot[] {
  const county = County.found({ seed, residents, towns: 1, opening: (manifest) => manifest });
  const goods = goodsKnown(county.town(county.names[0]!).state);
  county.close();
  return Array.from({ length: 6 * towns }, (_, at): Lot => {
    const person = rng.int(0, residents - 1);
    return {
      town: at % towns,
      person,
      ...(at % 3 === 0
        ? { body: { health: rng.int(3, 40), energy: rng.int(5, 60), satiety: rng.int(5, 60) } }
        : { goods: { good: rng.pick(goods)!, quantity: rng.int(1, 6) } }),
    };
  });
}

/** Plays a life that was written down; `onStep` hears every call and its answer. */
export async function livedAgain(
  life: Life,
  onStep?: (when: string, move: Move, answer: Answer | undefined) => void,
  /** Stops when it meets this one again. */
  only?: Fault,
): Promise<readonly Fault[]> {
  const living = begun(life, only);
  const faults = () => living.found.map(({ fault }) => fault);
  const met = () => faults().some(({ law, key }) => law === only?.law && key === only.key);
  try {
    for (const { n, move, made } of life.steps) {
      if (living.dead || met()) return faults();
      const when = townTime(living.county.now);
      const answer = await living.take(move, n, { made });
      onStep?.(when, living.steps.at(-1)!.move, answer);
    }
    await living.lookOver(life.laws, life.seed);
    return faults();
  } finally {
    living.county.close();
  }
}

/** The same fault with as few steps as it takes, as far as the time given reaches. */
export async function shortened(
  { fault, life }: Broken,
  deadline: number,
): Promise<{ readonly broken: Broken; readonly whole: boolean }> {
  const same = (faults: readonly Fault[]) =>
    faults.some(({ law, key }) => law === fault.law && key === fault.key);
  const breaks = async (candidate: Life) => same(await livedAgain(candidate, undefined, fault));
  let best = life;
  const left = () => Date.now() < deadline;
  const without = async (key: 'steps' | 'lots') => {
    for (let size = best[key].length; size >= 1 && left(); ) {
      let shorter = false;
      for (let to = best[key].length; to > 0 && left(); to -= size) {
        const from = Math.max(0, to - size);
        const kept = (best[key] as readonly unknown[]).filter((_, at) => at < from || at >= to);
        const candidate = { ...best, [key]: kept } as Life;
        if (await breaks(candidate)) {
          best = candidate;
          shorter = true;
        }
      }
      if (size === 1 && !shorter) return;
      size = size === 1 ? 1 : Math.ceil(size / 2);
    }
  };
  if (!(await breaks(life))) return { broken: { fault, life }, whole: false };
  /** Leaves out all of these at once, if it still breaks without them. */
  const drop = async (which: (move: Move) => boolean) => {
    const steps = best.steps.filter(({ move }) => !which(move));
    if (!left() || steps.length === best.steps.length) return;
    const candidate = { ...best, steps };
    if (await breaks(candidate)) best = candidate;
  };
  const doer = (move: Move) => (move.kind === 'act' ? move.who : move.kind);
  await without('lots');
  // Most people had nothing to do with it: out they go, everything they did.
  await drop((move) => move.kind === 'act' && move.who !== fault.who);
  for (const who of new Set(best.steps.map(({ move }) => doer(move))))
    await drop((move) => doer(move) === who);
  await without('steps');
  await without('lots');
  return { broken: { fault, life: best }, whole: left() };
}

const stepText = ({ move }: Step): string =>
  move.kind === 'pass'
    ? `过 ${move.hours} 小时`
    : move.kind === 'cut'
      ? '断电，重开'
      : `${move.town === 'town' ? '' : `${move.town} `}${move.who}: ${callText(move.call)}${move.twice === true ? '（同一请求发两次）' : ''}`;
export const lifeText = ({ lots, steps }: Life): string =>
  [
    ...lots.map((lot) => `开头：第 ${lot.person} 人 ${JSON.stringify(lot.body ?? lot.goods)}`),
    ...steps.map((step, at) => `${at + 1}. ${stepText(step)}`),
  ].join('\n');
export const faultText = ({ law, key, who, when, told, fact }: Fault): string =>
  [
    `[${LAWS[law]}] ${key}`,
    `  ${who}，${when}`,
    ...[`镇上说：${told}`, `实际上：${fact}`].map(
      (line) => `  ${line.replace(/\n/gu, '\n    ').slice(0, 1200)}`,
    ),
  ].join('\n');
