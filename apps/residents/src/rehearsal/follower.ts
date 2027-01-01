/**
 * A resident who does what the town tells them: every call written in a brief, a receipt or a
 * refusal is made, as written, and what was refused is tried again once the advice was carried out.
 * Between that they live by the four rules of `heuristic-v2` and try any act of the contract at
 * random, so that the town has something to answer. They know only the conversation they are sent.
 * Now and then a call comes out other than they mean it (`slips.ts`): told it was done they take it
 * for done, and refused they make the call they meant.
 */
import { QUERY_TOPICS } from '@aivilization/worker';
import type { ChatCompletionClient, ChatMessage, ModelAdmission } from '@aivilization/llm';
import { BRAIN_ACTS, drawCall, poolOf, type BrainAct } from '../brains/actionSpace';
import { heuristic } from '../brains/heuristic';
import { harvest, isWakeMessage, latestSelf, succeeded, wakePosition } from '../brains/perception';
import { brainRng, type BrainRng } from '../brains/random';
import { DEFAULT_STEPS_PER_WAKE } from '../brains/zeroIntelligence';
import { refusalCode } from '../residentAgentReceipt';
import type { Slip } from './slips';
import { argumentsIn, writtenCalls, type WrittenCall } from './writtenCalls';

export type Call = { readonly name: string; readonly args: Readonly<Record<string, unknown>> };
/** Why a call was made, when the town asked for it. */
export type Because = {
  /** The call as the town wrote it. */
  readonly written: WrittenCall;
  /** Where: the brief of the wake, or the answer to `after`. */
  readonly source: string;
  readonly after?: Call;
  /** The code of the refusal that gave the advice. */
  readonly refusedFor?: string;
  /** The resident filled in what the town left open. */
  readonly filled: boolean;
};
export type Move = Call & {
  readonly because?: Because;
  /** The refused call tried again after its advice was carried out. */
  readonly again?: { readonly advice: Because; readonly answer: string };
  /** It is not what they mean: that is `meant`, and it is made when the town refuses this. */
  readonly slip?: { readonly is: Slip; readonly meant: readonly Move[] };
  /** Got wrong before and refused: this time they look what they write. */
  readonly isRight?: boolean;
};

/** One advice, all its steps, is carried out this often per resident; the rest are the same words again. */
const TIMES_EACH = 2;
const MOST_ACTS = 14;
const shape = (text: string) => text.replace(/\d+(?:\.\d+)?/gu, '#');
export const callText = ({ name, args }: Call): string => `${name}(${JSON.stringify(args)})`;

/** As long as people really speak, with what matters at the end, and no two alike. */
const somethingToSay = (rng: BrainRng) =>
  `跟你商量个事。我这边想先试几天，活不重，帮着搬货、看柜台都行，不用一上来就定死。你要是方便，咱们说清楚：一天做 ${rng.int(2, 8)} 小时，给 ${rng.int(100, 9999)} 元，行不行？`;

export type FollowerState = {
  readonly pools: Map<string, string[]>;
  readonly followed: Map<string, number>;
  /** What to do once the body is free again. */
  agenda: Move[];
  seen: number;
  opening: string;
  /** The town they were in when they last woke. */
  town: string;
  acts: number;
  /** Something began that takes the body, and they carry on regardless. */
  busy: boolean;
  planned: number;
  /** What this wake opened with. */
  brief: string;
  last: Move | undefined;
  /** What was done in this wake, as the town confirmed it. */
  did: string[];
  ended: boolean;
};
const freshState = (): FollowerState => ({
  pools: new Map(),
  followed: new Map(),
  agenda: [],
  seen: 0,
  opening: '',
  town: '',
  acts: 0,
  busy: false,
  planned: 0,
  brief: '',
  last: undefined,
  did: [],
  ended: false,
});

export type FollowerOptions = {
  readonly actorId: string;
  readonly town: string;
  readonly seed: string;
  readonly state: FollowerState;
  /** How often each act was tried so far, by everybody. */
  readonly asked: Map<BrainAct, number>;
  /** How often somebody bought each kind of thing by its ID. */
  readonly bought: Map<string, number>;
  /** Somebody with a deal to see through does that, and otherwise waits for its next turn. */
  readonly dealing?: (brief: string) => { readonly move: () => Move | undefined } | undefined;
  /** Somebody who minds their living (`livelihood.ts`) does that instead of anything at random. */
  readonly living?: (brief: string) => Move | undefined;
  /** Tells the rehearsal which move the next town call is. */
  readonly onMove: (move: Move) => void;
  /** What the resident is sent, once each. */
  readonly onRead: (role: ChatMessage['role'], text: string) => void;
  /** The call as it comes out, if it is not as they mean it; `asksOnly`: one the town has to ask about. */
  readonly slip: (
    meant: Call,
    asksOnly: boolean,
  ) => { readonly call: Call; readonly slip: Slip } | undefined;
  /** Resolves when the resident has thought: whether the town still stands where they were asked. */
  readonly think: (admission: ModelAdmission | undefined) => Promise<boolean>;
};
export const newFollowerState = freshState;

/** The note somebody living their life leaves: what they did, in the words of the receipts. */
const diaryOf = (did: readonly string[]): string =>
  did.length === 0 ? '这会儿没有要办的事，歇着。' : `刚才：${did.join('；')}。`.slice(0, 400);

const goodsOf = ({ args }: Call) => args.item_or_offer_id ?? args.commodity ?? args.item;
export const nextOf = (answer: string): string | undefined => /^Next: (.*)$/mu.exec(answer)?.[1];
const WAKES_LATER = /第 \d+ 天 \d{2}:\d{2}(?= (?:到(?!期)|结束))/u;

export function createFollower(options: FollowerOptions): ChatCompletionClient {
  const { state, seed, actorId } = options;
  let requests = 0;

  /** Fills what the town left open from the candidates it offered, else from what tables showed. */
  function filled(
    written: WrittenCall,
    source: string,
    after: Call | undefined,
    rng: BrainRng,
  ): Call | undefined {
    // `<对方ID>` after a call that named somebody is that person.
    const named = (hole: string) =>
      Object.entries(after?.args ?? {}).find(
        ([name, value]) =>
          typeof value === 'string' &&
          (poolOf(name) === poolOf(hole) || (hole === 'destination' && poolOf(name) === 'person')),
      )?.[1];
    const offered = /^Candidates:\n((?:- .*\n?)+)/mu.exec(source)?.[1];
    const candidates = [...(offered ?? '').matchAll(/^- ([^:\n]+?)(?::|$)/gmu)].map((m) => m[1]!);
    const args: Record<string, unknown> = { ...written.args };
    for (const hole of written.holes) {
      if (hole === '') continue;
      if (/_yuan$/u.test(hole)) args[hole] = 5;
      else if (/quantity|hours|days|uses|times|slots|sqm/u.test(hole)) args[hole] = 1;
      else if (/^(?:text|title|task|what|plan|firm_name|summary|note|purpose)$/u.test(hole))
        args[hole] = hole === 'text' ? `我是 ${actorId}，照镇上说的办` : '照镇上说的办';
      else if (/_time$/u.test(hole)) args[hole] = '3 小时后';
      else {
        const value =
          named(hole) ?? rng.pick(candidates) ?? rng.pick(state.pools.get(poolOf(hole)) ?? []);
        if (value === undefined) return undefined;
        args[hole] = value;
      }
    }
    return { name: written.name, args };
  }

  /** `改传 hours=8` is the refused call with that argument. */
  function amended(advice: string, after: Call): WrittenCall[] {
    const prose = writtenCalls(advice).reduce((left, one) => left.replace(one.text, ''), advice);
    const changes = argumentsIn(after.name, prose);
    return Object.keys(changes).length === 0
      ? []
      : [
          {
            name: after.name,
            args: { ...after.args, ...changes },
            holes: [],
            text: Object.entries(changes)
              .map(([name, value]) => `${name}=${JSON.stringify(value)}`)
              .join(', '),
          },
        ];
  }

  /** The calls a text tells the resident to make, those carried out least often first. */
  function told(source: string, after: Move | undefined, rng: BrainRng): Move[] {
    const answer = after === undefined ? undefined : refusalCode(source);
    // What a refusal says before `Next:` names the call it refused.
    const advice = answer === undefined ? source : (/^Next: .*$/mu.exec(source)?.[0] ?? '');
    // Only a refusal says what to write otherwise; a receipt says what was done.
    const all = [
      ...writtenCalls(advice),
      ...(after === undefined || answer === undefined ? [] : amended(advice, after)),
    ];
    // Steps the town wrote one after the other are one advice: carried out from the first, or not.
    const advices: WrittenCall[][] = [];
    for (const written of all)
      if (written.then) advices.at(-1)!.push(written);
      else advices.push([written]);
    const timesDone = (steps: readonly WrittenCall[]) => {
      const key = shape(steps.map(({ text }) => text).join(' '));
      return { key, times: state.followed.get(key) ?? 0 };
    };
    // What a refusal names second is for whoever did the first.
    if (answer !== undefined && timesDone(advices[0] ?? []).times >= TIMES_EACH) return [];
    return advices.flatMap((steps): Move[] => {
      const { key, times } = timesDone(steps);
      if (times >= TIMES_EACH) return [];
      const moves: Move[] = [];
      for (const written of steps) {
        const call = filled(written, source, after, rng);
        // What comes after a step they cannot make is not for them either.
        if (call === undefined) break;
        moves.push({
          ...call,
          because: {
            written,
            source,
            // An amended call keeps the resident's own other arguments.
            filled: written.holes.length > 0 || !written.text.startsWith(written.name),
            ...(after === undefined ? {} : { after: { name: after.name, args: after.args } }),
            ...(answer === undefined ? {} : { refusedFor: answer }),
          },
        });
      }
      if (moves.length > 0) state.followed.set(key, times + 1);
      return moves;
    });
  }

  /** Of a few IDs, one of the kind of thing (a counter, a stall, a card) asked for least. */
  function leastAsked(ids: readonly string[], rng: BrainRng): string | undefined {
    const kindOf = (id: string) => /^[a-z]*/u.exec(id)![0];
    const times = (id: string) => options.bought.get(kindOf(id)) ?? 0;
    const kinds = [...new Map(ids.map((id) => [kindOf(id), id])).values()];
    const [kind] = kinds.sort((a, b) => times(a) - times(b));
    const id = rng.pick(ids.filter((one) => kindOf(one) === kindOf(kind ?? '')));
    if (id !== undefined) options.bought.set(kindOf(id), times(id) + 1);
    return id;
  }

  function wander(messages: readonly ChatMessage[], rng: BrainRng): Move {
    // Shopping for something the tables named: what most people do most often.
    if (rng.chance(0.15)) {
      // By its name, or by the ID the table gave it.
      const item = rng.chance(0.5)
        ? leastAsked(state.pools.get('offer_id') ?? [], rng)
        : rng.pick(state.pools.get('commodity') ?? []);
      if (item !== undefined)
        return { name: 'market_buy', args: { item_or_offer_id: item, quantity: rng.int(1, 3) } };
    }
    // People talk, to whoever is here or to somebody they know of.
    if (rng.chance(0.15)) {
      const person = rng.chance(0.5) ? rng.pick(state.pools.get('person') ?? []) : undefined;
      return {
        name: 'talk',
        args: {
          text: somethingToSay(rng),
          ...(person === undefined ? {} : { to_person: person }),
        },
      };
    }
    if (rng.chance(0.45)) {
      const position = wakePosition(messages);
      if (position.kind === 'step') {
        const reply = heuristic({
          messages,
          position,
          pools: state.pools,
          rng,
          wakeRng: rng,
          stepsPerWake: DEFAULT_STEPS_PER_WAKE,
        });
        if (reply.kind === 'call' && reply.name !== 'wait_until')
          return { name: reply.name, args: JSON.parse(reply.arguments) as Record<string, unknown> };
      }
    }
    // Asleep or at work they may still think of somewhere to go.
    const destination = rng.pick(state.pools.get('place') ?? []);
    if (state.busy && destination !== undefined && rng.chance(0.4))
      return { name: 'go_to', args: { destination } };
    // Of a few acts at random, the one the town has been asked for least: the run covers them all.
    const [act] = [0, 1, 2, 3]
      .map(() => rng.pick(BRAIN_ACTS)!)
      .sort((a, b) => (options.asked.get(a) ?? 0) - (options.asked.get(b) ?? 0));
    options.asked.set(act!, (options.asked.get(act!) ?? 0) + 1);
    const drawn = drawCall(act!, {
      rng,
      pools: state.pools,
      mostYuan: Math.max(1, (latestSelf(messages)?.cashYuan ?? 0) / 4),
      optionalShare: 0.4,
    });
    const args = JSON.parse(drawn.arguments) as Record<string, unknown>;
    if (drawn.name === 'talk' && 'text' in args) args.text = somethingToSay(rng);
    // What they make themselves they may call by the name of what is sold.
    if ('recipe_name' in args && rng.chance(0.5))
      args.recipe_name = rng.pick(state.pools.get('commodity') ?? []) ?? args.recipe_name;
    return { name: drawn.name, args };
  }

  /** An errand kept from the wake before and told again in this one is done once. */
  const onceEach = (moves: readonly Move[]): Move[] =>
    moves.filter(
      ({ because }, i) =>
        because === undefined ||
        moves.findIndex((one) => one.because?.written.text === because.written.text) === i,
    );

  /** Ends the wake; one who is busy waits for the very time the town named. */
  function rest(messages: readonly ChatMessage[], rng: BrainRng): Move {
    const last = messages.at(-1);
    const until =
      last?.role === 'tool' && succeeded(last.content)
        ? WAKES_LATER.exec(last.content)?.[0]
        : undefined;
    const night = (latestSelf(messages)?.hour ?? 12) >= 22;
    return {
      name: 'wait_until',
      args: {
        summary: options.living === undefined ? '照镇上说的办，办到这里' : diaryOf(state.did),
        until_time: rng.chance(0.2)
          ? `${rng.int(1, 6) * 5} 分钟后`
          : (until ?? (night ? '明天 07:00' : `${rng.int(1, 5)} 小时后`)),
      },
    };
  }

  /** Reads what came of a move and what to do about it: whether the body is taken from here on. */
  function learn(move: Move, answer: string, rng: BrainRng): boolean {
    if (move.slip !== undefined && !succeeded(answer)) {
      state.agenda.unshift(...move.slip.meant.map((one) => ({ ...one, isRight: true })));
      return false;
    }
    if (!succeeded(answer)) {
      // What the same advice said to do next was for after this.
      const failed = move.because?.source;
      if (failed !== undefined)
        state.agenda = state.agenda.filter((one) => one.because?.source !== failed);
      // Told the same again, they start with the first step again.
      state.agenda = state.agenda.filter((one) => one.because?.source !== answer);
      const code = refusalCode(answer);
      const depth = move.because?.refusedFor === code ? 0 : 3;
      state.agenda.unshift(...told(answer, move, rng).slice(0, depth));
      return false;
    }
    // Gone somewhere else meanwhile, they are not where another advice had them go first.
    if (move.name === 'go_to')
      state.agenda = state.agenda.filter(
        ({ because }) =>
          because?.written.then !== true ||
          because.source === move.because?.source ||
          !writtenCalls(because.source).some(({ name }) => name === 'go_to'),
      );
    const [did] = answer.split(/[\n；。]/u, 1);
    // A receipt that opens with a field of its record says nothing a person would write down.
    if (move.name !== 'query_table' && !/^\w+=/u.test(did!)) state.did.push(did!);
    // The advice worked: now what it was for.
    const before = move.because?.after;
    if (
      before !== undefined &&
      move.because?.refusedFor !== undefined &&
      move.name !== 'query_table' &&
      // The town says so when an act only prepares the first one.
      /先|再|到了|补齐/u.test(nextOf(move.because.source) ?? '') &&
      move.name !== before.name &&
      // An advice that writes the call again, corrected, has it on the agenda already.
      !writtenCalls(nextOf(move.because.source) ?? '').some(({ name }) => name === before.name) &&
      // A good got another way is the end the first call had.
      !(before.name === 'market_buy' && goodsOf(before) === goodsOf(move))
    )
      state.agenda.unshift({
        ...before,
        again: { advice: move.because, answer: move.because.source },
      });
    // Whoever lives by their own lights takes from a receipt that it was done, no more.
    if (options.living === undefined) state.agenda.push(...told(answer, move, rng).slice(0, 2));
    return WAKES_LATER.test(answer) || answer.includes('到了会叫醒你');
  }

  /** The call as it comes out of them. Who sees a deal through does not let it go wrong unasked. */
  function spoken(meant: Move, rng: BrainRng): Move {
    if (meant.isRight === true || meant.again !== undefined) return meant;
    // Told to go there and then do it, some do it from where they are.
    const [step] = state.agenda;
    if (
      meant.name === 'go_to' &&
      step?.because?.written.then === true &&
      step.because.source === meant.because?.source &&
      rng.chance(0.2)
    ) {
      state.agenda.shift();
      const is: Slip = {
        way: 'step-ahead',
        about: meant.name,
        meant,
        value: Object.values(meant.args)[0],
        mustAsk: false,
      };
      return { name: step.name, args: step.args, slip: { is, meant: [meant, step] } };
    }
    const slipped = options.slip(meant, options.dealing?.(state.brief) !== undefined);
    return slipped === undefined
      ? meant
      : { ...slipped.call, slip: { is: slipped.slip, meant: [meant] } };
  }

  function next(messages: readonly ChatMessage[], rng: BrainRng): Move {
    const last = messages.at(-1)!;
    if (last.role === 'user' && isWakeMessage(last.content)) {
      const before = messages.at(-2);
      const isGoingOn =
        before?.role === 'tool' && state.last !== undefined && state.last.name !== 'wait_until';
      if (isGoingOn) {
        // The clock went on in the middle of it: they go on from what they did last.
        learn(state.last!, before.content, rng);
      } else {
        state.acts = 0;
        state.did = [];
        state.planned = rng.int(2, 9);
      }
      state.brief = last.content;
      // Woken on the road or in the middle of something: errands wait.
      state.busy = /地点：路上|正在做：/u.test(last.content);
      state.last = undefined;
      // What they were told to do in the town they left is said there of what is there.
      if (state.town !== options.town) state.agenda = [];
      state.town = options.town;
      // What was left waits first: the errand the resident travelled for.
      state.agenda =
        options.living === undefined
          ? onceEach([...state.agenda.slice(0, 4), ...told(last.content, undefined, rng)]).slice(
              0,
              6,
            )
          : isGoingOn
            ? state.agenda
            : [];
      // Life goes on: what they were told last week they may be told again.
      if (options.living !== undefined) state.followed.clear();
    } else if (last.role === 'tool' && state.last !== undefined) {
      // Busy from here on: the rest of the agenda waits for the next wake.
      // Some forget it and carry on, as a real resident did.
      if (learn(state.last, last.content, rng)) {
        if (!rng.chance(0.2)) return rest(messages, rng);
        state.busy = true;
      }
    }
    state.acts += 1;
    if (state.agenda[0]?.isRight === true) return state.agenda.shift()!;
    if (state.acts > MOST_ACTS) return rest(messages, rng);
    const dealing = options.dealing?.(state.brief);
    if (dealing !== undefined) {
      // One thing at a time: what became of it is in the next brief.
      const move = state.acts === 1 && !state.busy ? dealing.move() : undefined;
      if (move !== undefined) return move;
      return {
        name: 'wait_until',
        args: { summary: '等对方', until_time: `${rng.int(2, 4) * 10} 分钟后` },
      };
    }
    if (options.living !== undefined) {
      const errand = state.busy ? undefined : (state.agenda.shift() ?? options.living(state.brief));
      return errand ?? rest(messages, rng);
    }
    // Many begin by looking something up; it is also how they come to know IDs.
    if (state.acts === 1 && rng.chance(0.4))
      return { name: 'query_table', args: { topic: rng.pick(QUERY_TOPICS) } };
    // The errands wait until the body is free.
    const planned = state.busy ? undefined : state.agenda.shift();
    if (planned !== undefined) return planned;
    return state.acts > state.planned ? rest(messages, rng) : wander(messages, rng);
  }

  return {
    url: 'rehearsal://follower',
    complete: async (request) => {
      const { messages } = request;
      const usage = {
        promptTokens: Math.ceil(JSON.stringify(messages).length / 4),
        cachedPromptTokens: 0,
        completionTokens: 16,
      };
      const text = (content: string) => ({
        model: request.model,
        message: { role: 'assistant' as const, content },
        finishReason: 'stop' as const,
        usage,
      });
      // The night's memory consolidation asks through the same client; there is nothing to add.
      if (request.admission?.priority === 'background') return text('');
      const opening = String(messages[1]?.content ?? '').slice(0, 256);
      // A folded conversation, or one gone on with, starts anew: what it kept was read when it was new.
      if (state.seen > messages.length || state.opening !== opening)
        state.seen = messages.length <= 2 ? 0 : messages.length - 1;
      state.opening = opening;
      for (const message of messages.slice(state.seen)) {
        if (message.role === 'tool') harvest(state.pools, message.content);
        if (message.role !== 'assistant') options.onRead(message.role, message.content);
      }
      state.seen = messages.length + 1;
      const isInTime = await options.think(request.admission);
      requests += 1;
      if (!isInTime) {
        // Nothing of this is heard; they are asked again about the town as it is now.
        state.seen = messages.length - (messages.at(-1)?.role === 'user' ? 1 : 0);
        return text('');
      }
      if (wakePosition(messages).kind === 'closing')
        return text(options.living === undefined ? '照镇上说的办，办到这里' : diaryOf(state.did));
      const rng = brainRng(`${seed}|${actorId}|${state.acts}|${messages.length}|${opening}`);
      const move = spoken(next(messages, rng), rng);
      state.last = move;
      options.onMove(move);
      return {
        ...text(''),
        message: {
          role: 'assistant' as const,
          content: null,
          toolCalls: [
            {
              id: `move-${messages.length}-${requests}`,
              name: move.name,
              arguments: JSON.stringify(move.args),
            },
          ],
        },
        finishReason: 'tool_calls' as const,
      };
    },
  };
}
