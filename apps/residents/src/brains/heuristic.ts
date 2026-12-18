import type { ChatMessage } from '@aivilization/llm';
import { latestSelf, latestTime, moneyAmount, toolResult, type SelfState } from './perception';
import { OBSERVE_SELF, type BrainInput, type BrainReply } from './zeroIntelligence';

/**
 * `heuristic-v1`: four myopic rules, the floor any cognition has to beat. Hungry → eat what you
 * hold, else buy the food you last ate; tired or night → sleep until morning; no job → apply for
 * the best-paid opening you have read; working hours → work your job; a large pile of one good →
 * sell half. Then wait until the next thing on that list. It reads only the conversation (its own
 * observations and results), like every brain.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const HUNGRY = 45;
/** Staple foods the heuristic tries to buy before it has eaten anything (a scripted floor). */
const STAPLES = ['大米', '挂面', '面粉', '豆腐', '蔬菜', '鸡蛋', '猪肉'];
const TIRED = 30;
const PATIENT_HEALTH = 60;

const call = (name: string, args: Record<string, unknown>): BrainReply => ({
  kind: 'call',
  name,
  arguments: JSON.stringify(args),
});
const town = (command: string, args: Record<string, unknown>) => call('town', { command, args });

/** Goods eaten (ok) and goods the town refused to feed on, from this conversation's results. */
function foodKnowledge(messages: readonly ChatMessage[]) {
  const eaten: string[] = [];
  const inedible = new Set<string>();
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]!;
    if (message.role !== 'assistant') continue;
    for (const toolCall of message.toolCalls ?? []) {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(toolCall.arguments) as Record<string, unknown>;
      } catch {
        continue;
      }
      const result = toolResult(messages[index + 1]);
      const good = typeof args.commodityName === 'string' ? args.commodityName : undefined;
      if (good === undefined) continue;
      if (toolCall.name === 'life_eat') {
        if (result?.ok) eaten.push(good);
        // Only a refusal about the good itself marks it inedible (not a busy body or a missing unit).
        else if (!/busy|insufficient|not enough|inventory/iu.test(result?.error ?? ''))
          inedible.add(good);
      }
    }
  }
  return { eaten, inedible };
}

type Opening = { readonly occupationName: string; readonly wage: number };

/**
 * Openings the resident has read: private postings with a free slot (`wageOffer`, `openSlots`),
 * and the public occupations the town reference lists with their wage and a non-zero admission
 * capacity per cycle.
 */
function openingsRead(messages: readonly ChatMessage[]): readonly Opening[] {
  const found = new Map<string, number>();
  const add = (name: string, wage: number) => found.set(name, Math.max(found.get(name) ?? 0, wage));
  const walk = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value !== null && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      const wage = moneyAmount(record.wageOffer);
      if (
        typeof record.occupationName === 'string' &&
        wage !== undefined &&
        (typeof record.openSlots !== 'number' || record.openSlots > 0)
      )
        add(record.occupationName, wage);
      Object.values(record).forEach(walk);
    }
  };
  for (const message of messages) {
    const result = toolResult(message);
    if (result?.ok) walk(result.data);
    if (message.role !== 'user') continue;
    const wages = /occupation public-wage\/prerequisite-good: ([^\n]+)/u.exec(message.content);
    if (wages === null) continue;
    const capacity = /per occupation per cycle (\d+)(?: \(except ([^)]*)\))?/u.exec(
      message.content,
    );
    const closed = new Set(
      (capacity?.[2] ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => / 0$/u.test(entry))
        .map((entry) => entry.replace(/ 0$/u, '')),
    );
    if (capacity !== null && Number(capacity[1]) === 0) continue;
    for (const entry of wages[1]!.split(';')) {
      const match = /^\s*(\S+) (\d+(?:\.\d+)?)\//u.exec(entry);
      if (match !== null && !closed.has(match[1]!)) add(match[1]!, Number(match[2]));
    }
  }
  return [...found].map(([occupationName, wage]) => ({ occupationName, wage }));
}

/** Goods this wake tried to buy, and the one it bought (the last accepted buy). */
function tradesThisWake(input: BrainInput): readonly string[] {
  return input.messages.slice(input.position.wakeAt + 1).flatMap((message) =>
    message.role === 'assistant'
      ? (message.toolCalls ?? []).flatMap((toolCall) => {
          if (toolCall.name !== 'market_trade') return [];
          try {
            const args = JSON.parse(toolCall.arguments) as { commodityName?: unknown };
            return typeof args.commodityName === 'string' ? [args.commodityName] : [];
          } catch {
            return [];
          }
        })
      : [],
  );
}
function boughtThisWake(input: BrainInput): string | undefined {
  const messages = input.messages;
  for (let index = messages.length - 1; index > input.position.wakeAt; index--) {
    const message = messages[index]!;
    if (message.role !== 'assistant') continue;
    const toolCall = message.toolCalls?.[0];
    if (toolCall?.name !== 'market_trade' || toolResult(messages[index + 1])?.ok !== true) continue;
    try {
      const args = JSON.parse(toolCall.arguments) as { commodityName?: unknown; side?: unknown };
      if (args.side === 'buy' && typeof args.commodityName === 'string') return args.commodityName;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** Calls of this wake so far, by name. */
function wakeCalls(input: BrainInput): readonly string[] {
  return input.messages
    .slice(input.position.wakeAt + 1)
    .flatMap((message) =>
      message.role === 'assistant' ? (message.toolCalls ?? []).map((c) => c.name) : [],
    );
}
/** Occupations applied for on the current simulated day (an application lasts a cycle). */
function appliedToday(messages: readonly ChatMessage[], now: number): ReadonlySet<string> {
  const applied = new Set<string>();
  let at = 0;
  for (const message of messages) {
    if (message.role !== 'assistant') {
      const seen = /simulationTime[^\d]{0,3}(\d+)/u.exec(message.content ?? '');
      if (seen !== null) at = Number(seen[1]);
      continue;
    }
    for (const toolCall of message.toolCalls ?? [])
      if (toolCall.name === 'business_apply-job' && Math.floor(at / DAY) === Math.floor(now / DAY))
        try {
          const name = (JSON.parse(toolCall.arguments) as { occupationName?: unknown })
            .occupationName;
          if (typeof name === 'string') applied.add(name);
        } catch {
          // a malformed earlier call names nothing
        }
  }
  return applied;
}

/** Whether the resident already read the job postings today. */
function readPostingsToday(messages: readonly ChatMessage[], now: number): boolean {
  let at = 0;
  for (const message of messages) {
    if (message.role !== 'assistant') {
      const seen = /simulationTime[^\d]{0,3}(\d+)/u.exec(message.content ?? '');
      if (seen !== null) at = Number(seen[1]);
      continue;
    }
    if (
      Math.floor(at / DAY) === Math.floor(now / DAY) &&
      (message.toolCalls ?? []).some(
        (toolCall) => toolCall.name === 'town' && toolCall.arguments.includes('postings'),
      )
    )
      return true;
  }
  return false;
}

/**
 * The clinic the latest wake brief pointed an ill resident to ("你病了：去 镇卫生院（county-clinic）
 * 看病..."). Gen2 place menus name the place and its location id; a resident at or near the clinic
 * can travel there, then see the doctor.
 */
function clinicOffered(messages: readonly ChatMessage[]): 'here' | string | undefined {
  const message = [...messages].reverse().find((entry) => entry.role === 'user');
  if (message === undefined || typeof message.content !== 'string') return undefined;
  if (/在这里看病[，,]/u.test(message.content)) return 'here';
  const lines = /你病了[：:]?\s*去\s*[^（(\n]{1,40}[（(]([A-Za-z0-9_-]+)[）)]\s*看病[^\n]*/gu;
  let first: string | undefined;
  for (const match of message.content.matchAll(lines)) {
    first ??= match[1];
    // One clinic on the menu can be closed while another has a doctor or nurse on duty.
    if (!/没有医生护士在班/u.test(match[0])) return match[1];
  }
  return first;
}

const hourOf = (now: number) => Math.floor((now % DAY) / HOUR);
const nextHour = (now: number, hour: number) => {
  const dayStart = now - (now % DAY);
  const at = dayStart + hour * HOUR;
  return at > now ? at : at + DAY;
};
const wait = (until: number, summary: string) => call('schedule_wait', { until, summary });

/** The one act this rule set takes now, or undefined when nothing applies. */
function act(input: BrainInput, self: SelfState, now: number): BrainReply | undefined {
  const messages = input.messages;
  const done = wakeCalls(input);
  const hour = hourOf(now);
  const food = foodKnowledge(messages);
  if (self.satiety < HUNGRY && !done.includes('life_eat')) {
    // A purchase takes a few minutes of the body: eat it when the trade is done (next wake).
    if (boughtThisWake(input) !== undefined) return wait(now + 15 * 60_000, 'heuristic-v1');
    const held = Object.keys(self.inventory).filter((good) => !food.inedible.has(good));
    const preferred = [...food.eaten].reverse().find((good) => held.includes(good)) ?? held[0];
    if (preferred !== undefined) return call('life_eat', { commodityName: preferred, quantity: 1 });
    const tried = new Set(tradesThisWake(input));
    // The food last eaten, else the staples in the order a county kitchen keeps them, then any good
    // the conversation has named; one unit at a time, the next one when the market refuses.
    const named = input.pools.get('commodity') ?? [];
    const good = [...new Set([...[...food.eaten].reverse(), ...STAPLES, ...named])].find(
      (g) => !food.inedible.has(g) && !tried.has(g),
    );
    if (good !== undefined && tried.size < 3)
      return call('market_trade', { commodityName: good, quantity: 1, side: 'buy' });
  }
  const clinic = clinicOffered(messages);
  if (clinic !== undefined && (clinic !== 'here' || self.health < PATIENT_HEALTH)) {
    if (clinic !== 'here' && self.locationId !== clinic) {
      if (!done.includes('travel_go'))
        return call('travel_go', { targetLocationId: clinic, reason: '看病' });
      // Travel takes simulated time; wake after the walk/ride rather than retrying on stale location.
      return wait(now + 2 * 60 * 60_000, 'heuristic-v1');
    }
    if (!done.includes('life_doctor')) return call('life_doctor', { durationSeconds: 3600 });
  }
  if ((self.energy < TIRED || hour >= 22 || hour < 6) && !done.includes('life_sleep')) {
    const seconds = Math.max(1800, Math.min(28_800, Math.round((nextHour(now, 6) - now) / 1000)));
    return call('life_sleep', { durationSeconds: seconds });
  }
  if (self.job === null) {
    const openings = openingsRead(messages);
    const applied = appliedToday(messages, now);
    const best = [...openings]
      .filter((opening) => !applied.has(opening.occupationName))
      .sort((a, b) => b.wage - a.wage || a.occupationName.localeCompare(b.occupationName))[0];
    if (best !== undefined && !done.includes('business_apply-job'))
      return call('business_apply-job', { occupationName: best.occupationName });
    if (!done.includes('town') && !readPostingsToday(messages, now))
      return town('city query', { app: 'work', operation: 'postings' });
  }
  if (
    self.job !== null &&
    hour >= 8 &&
    hour < 18 &&
    self.energy >= TIRED &&
    !done.includes('business_work')
  ) {
    const seconds = Math.max(
      1800,
      Math.min(4 * 3600, Math.round((nextHour(now, 18) - now) / 1000)),
    );
    return call('business_work', { occupationName: self.job, laborSeconds: seconds });
  }
  const pile = Object.entries(self.inventory)
    .filter(([good, quantity]) => quantity >= 5 && !food.eaten.includes(good))
    .sort((a, b) => b[1] - a[1])[0];
  if (pile !== undefined && !done.includes('market_trade'))
    return call('market_trade', {
      commodityName: pile[0],
      quantity: Math.floor(pile[1] / 2),
      side: 'sell',
    });
  return undefined;
}

export function heuristicV1(input: BrainInput): BrainReply {
  const { position, messages } = input;
  if (position.step === 0) return OBSERVE_SELF;
  const self = latestSelf(messages);
  const now = latestTime(messages);
  if (self !== undefined && position.step < 6) {
    const next = act(input, self, now);
    if (next !== undefined) return next;
  }
  const hour = hourOf(now);
  const until =
    hour >= 22 || hour < 6
      ? nextHour(now, 6)
      : hour < 8
        ? nextHour(now, 8)
        : Math.min(now + 2 * HOUR, nextHour(now, 22));
  return wait(until, 'heuristic-v1');
}
