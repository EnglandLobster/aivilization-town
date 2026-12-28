/**
 * Executors of binding deals: `propose_agreement` and `respond_agreement`.
 */
import { partyIdsFor, townRepresentativeOf } from '../../agreements/agreementPolicy';
import { agreementParties } from '@aivilization/agreements';
import { enterpriseMayOperate } from '@aivilization/enterprise';
import { refusal } from '@aivilization/sim-core';
import { ToolRefusal } from '../../arguments';
import { assertDirectMessageReachable } from '../../communicationTools';
import {
  homesOfYard,
  holdsTitle,
  placeOfHome,
  propertyName,
  propertyNamed,
} from '../../housing/homeNames';
import { leasesBetween } from '../../housing/renting';
import { readTime } from '../../units/humanUnits';
import { explainRefusal } from '../refusals';
import {
  aiErr,
  type AiToolResult,
  centsToYuan,
  dayLengthOfState,
  explained,
  formatTownTime,
  placeNameOf,
  resolveEnterprise,
  resolvePlace,
  resolveResident,
  aiOk,
} from '../selfHeal';
import type { ToolParam } from '../toolContract';
import {
  type AiNativeCallFn,
  dayLengthOf,
  featureCall,
  type ToolContext,
  type ToolInput,
  wrapResult,
} from './shared';
import {
  affairsElsewhereOf,
  BUILDERS_PARTY,
  civTownText,
  isAgentOnOutwork,
  livesInTown,
  readCivMigration,
  TOWN_PARTY,
} from '@aivilization/world';
import { askedFor, BUILDERS_NAME, houseNamed, isBuilders } from '../../housing/ordinaryHomes';
import { townShopLeases } from '../../housing/townLeases';
import { execTalk, isHere, peopleNamed, type Person } from './talk';
import { execFulfillOrder } from './trade';
import { offerCertificate } from './certificates';

/** Which argument carries each value a town's agreement template asks for. */
export const TEMPLATE_VALUE_ARGUMENTS: Readonly<Record<string, ToolParam<'propose_agreement'>>> = {
  amount: 'amount_yuan',
  repay: 'repay_yuan',
  unitPrice: 'unit_price_yuan',
  due: 'due_time',
  commodity: 'commodity',
  quantity: 'quantity',
  task: 'task',
  everyDays: 'every_days',
  until: 'until_time',
  count: 'times',
  place: 'place_id',
  collateral: 'collateral',
  collateralQuantity: 'collateral_quantity',
};

/**
 * An offer is made to somebody: to their face, or by private message, with the same reach, wakes
 * and waiting as anything else one person says to another. Whoever cannot be told is not asked.
 */
export function execProposeAgreement(
  input: ToolInput<'propose_agreement'>,
  call: AiNativeCallFn,
): AiToolResult {
  const same = saidTwice(input);
  if (same !== undefined) return same;
  if (
    input.args.template === 'bond' ||
    input.args.template === 'share' ||
    input.args.template === 'policy'
  )
    return offerCertificate(input, call);
  if (input.args.to_person === undefined)
    return aiErr('missing-argument', '没写跟谁签。', '在 to_person 写上对方。');
  const toPersonGiven = input.args.to_person;
  const several = input.args.template === 'joint';
  // The town's places are let by whoever acts for it.
  const mayor = townRepresentativeOf(input.state.world);
  const args =
    input.args.template === 'rent' && isTheTown(toPersonGiven) && mayor !== undefined
      ? { ...input.args, to_person: mayor }
      : { ...input.args, to_person: toPersonGiven };
  if (isBuilders(args.to_person)) return offerToBuilders(input, call);
  if (args.template === 'end' && isTheTown(args.to_person)) return giveBackTownShop(input);
  const found = peopleNamed(input, args.to_person);
  if (!found.ok) return found.err;
  const [first, second] = found.people;
  if (
    args.template === 'end' &&
    args.ref_id === undefined &&
    first !== undefined &&
    first.id === townRepresentativeOf(input.state.world) &&
    leasesBetween(input.state, input.actorId, first.id).length === 0 &&
    townShopsOf(input).length > 0
  )
    return giveBackTownShop(input);
  if (first === undefined || (second !== undefined && !several))
    return aiErr(
      'invalid-argument',
      first === undefined ? '没写跟谁签。' : `「${args.template}」是两个人之间的约定。`,
      first === undefined ? '在 to_person 写上对方。' : '几个人一起签用 template="joint"。',
    );
  return offerAndTell(input, call, found.people, args.text, () =>
    several ? offerToSeveral(input, call, found.people) : offerTo({ ...input, args }, call, first),
  );
}

/** Goods have a price or stay whose they are; a total beside a price and a quantity has to agree. */
function saidTwice({ args }: ToolInput<'propose_agreement'>): AiToolResult | undefined {
  const { template, amount_yuan: total, quantity, unit_price_yuan: each } = args;
  if (template === 'supply' && each === undefined && args.stays_mine !== true)
    return aiErr(
      'missing-argument',
      '没写一份多少钱。',
      '卖给对方就补上 unit_price_yuan；货还是交货一方的、只是给对方保管或加工，就写 stays_mine=true。',
    );
  if ((template !== 'sale' && template !== 'supply') || total === undefined || each === undefined)
    return undefined;
  const comesTo = Math.round(quantity! * each * 100) / 100;
  return Math.abs(comesTo - total) < 0.01
    ? undefined
    : aiErr(
        'invalid-argument',
        `${quantity} 份、每份 ${each} 元，一次是 ${comesTo} 元，和 amount_yuan 写的 ${total} 元对不上；没有提出。`,
        '改对其中一个；amount_yuan 是一次的总价，也可以不写。',
      );
}

/** The end of a lease: the day it names, or so many times its rent is paid. */
const lastRentDay = (from: number, times: number, every: number, dayMs: number) =>
  from + Math.round(times * every * dayMs);

function leaseEnd(
  { every_days: every, times, until_time: until }: ToolInput<'propose_agreement'>['args'],
  from: number | undefined,
  now: number,
  dayMs: number,
): number | undefined {
  const named = readTime(until, now, dayMs);
  if (times === undefined || every === undefined || from === undefined) return named;
  const counted = lastRentDay(from, times, every, dayMs);
  // Said both ways, they have to be the same payments.
  if (named !== undefined && Math.ceil((named - from) / (every * dayMs)) !== times)
    return undefined;
  return named ?? counted;
}

const isTheTown = (ref: string): boolean =>
  ref.trim() === TOWN_PARTY || /^(?:镇上|镇里|公家|镇政府|镇公共账户.*)$/u.test(ref.trim());

/** The town's shops the firms somebody runs are in. */
function townShopsOf({ state, actorId }: ToolContext) {
  const mine = new Set(partyIdsFor(state, actorId));
  return townShopLeases(state).filter(({ right }) => mine.has(right.customerId));
}

/** A lease of the town's shop ends the day its tenant says so. */
function giveBackTownShop(input: ToolInput<'propose_agreement'>): AiToolResult {
  const { args, state } = input;
  const place = args.place_id === undefined ? undefined : resolvePlace(state, args.place_id);
  if (place !== undefined && !place.ok) return place.err;
  const shops = townShopsOf(input).filter((one) => place === undefined || one.placeId === place.id);
  const places = [...new Set(shops.map(({ placeId }) => placeId))];
  const [placeId] = places;
  if (placeId === undefined)
    return explained(refusal('rent:no-lease-between-you'), dayLengthOfState(state));
  if (places.length > 1)
    return aiErr(
      'which-lease',
      `你向镇上租着 ${places.length} 处铺面。`,
      `在 place_id 写上退的是哪一处：${places.map((id) => `${placeNameOf(state, id)}（${id}）`).join('、')}。`,
    );
  const { enterpriseId } = shops.find((one) => one.placeId === placeId)!;
  const done = input.hooks.onGiveBackTownShop({
    actorId: input.actorId,
    enterpriseId,
    placeId,
    requestId: input.requestId,
  });
  if (!done.ok) return done;
  const { name } = state.world.enterprises[enterpriseId]!;
  return aiOk(done.data, [
    `${placeNameOf(state, placeId)}（${placeId}）退给镇上了，以后的租金不用再付，已经付的不退`,
    `「${name}」还在，但没有铺面了：另找地方用 manage_enterprise(action="move", place_id="<地点ID>")，没有铺面也能在集市卖货`,
  ]);
}

/** A home in an ordinary house, or the end of its lease: whoever built it signs there and then. */
function offerToBuilders(
  input: ToolInput<'propose_agreement'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { args, state } = input;
  const to: Person = { id: BUILDERS_PARTY, name: BUILDERS_NAME };
  const signed = (offered: AiToolResult): AiToolResult => {
    if (!offered.ok) return offered;
    const { agreement } = (offered.data ?? {}) as { readonly agreement?: string };
    if (agreement === undefined) return offered;
    const answer = input.hooks.onBuildersSign({
      agreementId: agreement,
      requestId: `${input.requestId}:signed`,
    });
    return answer.ok
      ? { ...offered, effects: [...(offered.effects ?? []), '开发商当场签了'] }
      : answer;
  };
  if (args.template === 'end') return signed(offerToEndLease(input, call, to));
  if (args.template !== 'rent' || args.my_side === 'provide')
    return aiErr(
      'invalid-argument',
      '开发商不在镇上，只出租普通楼里的空房，别的约签不了。',
      '租房：propose_agreement(template="rent", my_side="pay", to_person="开发商", …)；退租：template="end"。',
    );
  const dayMs = dayLengthOf(input);
  const now = state.world.clock.now;
  const from = readTime(args.due_time, now, dayMs);
  const until = leaseEnd(args, from, now, dayMs);
  const houseId = houseNamed(args.place_id ?? '');
  const home = input.hooks.onOrdinaryHome({
    actorId: input.actorId,
    requestId: `${input.requestId}:home`,
    ...(houseId === undefined ? {} : { houseId: `h${houseId}` }),
    refuse: ({ monthlyCents }) => {
      if (from === undefined || until === undefined || until <= from) return undefined;
      const askedCents = askedFor(
        monthlyCents,
        args.every_days === undefined ? until - from : args.every_days * dayMs,
      );
      const offeredCents = Math.round((args.amount_yuan ?? 0) * 100);
      return offeredCents < askedCents
        ? refusal('rent:below-asking', { askedCents, offeredCents })
        : undefined;
    },
  });
  if (home === undefined) return explained(refusal('rent:no-ordinary-home'), dayMs);
  if ('refused' in home) return explained(home.refused, dayMs);
  const { placeId } = home;
  const { quantity: _beds, ...rest } = args;
  void _beds;
  const done = signed(
    offerToRent({ ...input, state: home.state, args: { ...rest, place_id: placeId } }, call, to),
  );
  return done.ok
    ? {
        ...done,
        effects: [
          ...(done.effects ?? []),
          isAgentOnOutwork(input.state.world, input.actorId)
            ? '你在外地，回镇以后就能搬进去'
            : from !== undefined && from > now
              ? `${formatTownTime(from, dayMs)} 起能搬进去，地方是 ${placeId}`
              : `现在就能搬进去：go_to(destination="${placeId}")，到了再 manage_property(action="home_move", place_id="${placeId}")`,
        ],
      }
    : done;
}

/** Makes an offer to people and says it to them: everybody is told, or nobody is asked. */
export function offerAndTell(
  input: ToolContext,
  call: AiNativeCallFn,
  people: readonly Person[],
  text: string,
  offer: () => AiToolResult,
): AiToolResult {
  const { state } = input;
  for (const to of people) {
    if (state.nearby !== undefined && isHere(input, to.id)) continue;
    try {
      assertDirectMessageReachable(state, input.actorId, to.id);
    } catch (error) {
      if (!(error instanceof ToolRefusal)) throw error;
      const { message, next } = explainRefusal(error.refused, dayLengthOfState(state));
      const who = people.length > 1 ? `${to.name}：` : '';
      return aiErr(error.reason, `${who}${message}约定没有提出。`, next ?? '先见到对方再提。');
    }
  }
  const offered = offer();
  if (!offered.ok) return offered;
  const { proposed, agreement, already } = (offered.data ?? {}) as {
    readonly proposed?: string;
    readonly agreement?: string;
    readonly already?: string;
  };
  if (already !== undefined) return offered;
  const ref = proposed ?? agreement;
  // Whoever reads it in another town answers it from there, by the name it has there.
  const away = people.some(({ id }) => livesInTown(state.world, id) !== undefined);
  const here = away ? readCivMigration(state.world)?.federation?.townId : undefined;
  const said = `${text}（我正式提了约定${ref === undefined ? '' : ` ${here === undefined ? '' : `${here}/`}${ref}`}，等你答复）`;
  const told = execTalk(
    { ...input, args: { text: said, to_person: people.map(({ id }) => id).join('、') } },
    call,
  );
  const { note } = ((told.ok ? told.data : undefined) ?? {}) as { readonly note?: string };
  return {
    ...offered,
    effects: [
      ...(offered.effects ?? []),
      told.ok
        ? `${(told.effects ?? []).join('；')}：「${said}」${note === undefined ? '' : `。${note}`}`
        : `这份约定已经记下，但话没有带到：${told.message}`,
    ],
  };
}

/** One agreement among several people: a table of who pays whom, signed by all or by nobody. */
function offerToSeveral(
  input: ToolInput<'propose_agreement'>,
  call: AiNativeCallFn,
  people: readonly Person[],
): AiToolResult {
  const { args } = input;
  const payments: Record<string, unknown>[] = [];
  for (const row of args.payments!) {
    const from = resolveResident(input.state, row.from_person, { manifest: input.manifest });
    if (!from.ok) return from.err;
    const to =
      row.to_person.trim() === TOWN_PARTY
        ? { ok: true as const, id: TOWN_PARTY }
        : resolveResident(input.state, row.to_person, { manifest: input.manifest });
    if (!to.ok) return to.err;
    payments.push({
      from: from.id,
      to: to.id,
      amount: row.amount_yuan,
      due: row.due_time,
      ...(row.every_days === undefined ? {} : { everyDays: row.every_days }),
      ...(row.times === undefined ? {} : { count: row.times }),
      ...(row.until_time === undefined ? {} : { until: row.until_time }),
    });
  }
  const result = call('agreements.propose', {
    to: people.map(({ id }) => id),
    text: args.text,
    payments,
    ...(args.expires_time === undefined ? {} : { expires: args.expires_time }),
    ...(args.ref_id === undefined ? {} : { replaces: args.ref_id }),
  });
  const { terms } = (result.data ?? {}) as { readonly terms?: string };
  return wrapResult(
    result,
    `已向 ${people.map(({ name }) => name).join('、')} 提出一起签的约定，全部签了才生效${terms === undefined ? '' : `。${terms}`}`,
  );
}

/** The way out of what takes everybody's signature, for whoever gets no answer. */
export const sueFor = (personId: string): string =>
  `court_case(action="file", against="${personId}", text="<怎么回事、想怎么了结>")`;

/** What two people decide about themselves: no money, no term, only the other's yes. */
const COUPLE_OFFERS = {
  marriage: { operation: 'couple.marry', words: '结为夫妻' },
  child: { operation: 'couple.child', words: '要一个孩子' },
  divorce: { operation: 'couple.part', words: '离婚' },
} as const;

function offerTo(
  input: ToolInput<'propose_agreement'>,
  call: AiNativeCallFn,
  to: Person,
): AiToolResult {
  const { args } = input;
  if (args.template === 'rent') return offerToRent(input, call, to);
  if (args.template === 'end') return offerToEnd(input, call, to);
  if (args.template === 'marriage' || args.template === 'divorce' || args.template === 'child') {
    const { operation, words } = COUPLE_OFFERS[args.template];
    return wrapResult(
      featureCall(call, operation, { partnerId: to.id, note: args.text }),
      `向 ${to.name} 提出${words}${args.template === 'divorce' ? `；一直不答复的话，可以请法官判离：${sueFor(to.id)}` : ''}`,
    );
  }
  const place = args.place_id === undefined ? undefined : resolvePlace(input.state, args.place_id);
  if (place !== undefined && !place.ok) return place.err;
  const firms: Record<string, string> = {};
  for (const [name, ref] of [
    ['asEnterprise', args.as_enterprise_id],
    ['theirEnterprise', args.their_enterprise_id],
  ] as const) {
    if (ref === undefined) continue;
    const firm = resolveEnterprise(input.state, ref);
    if (!firm.ok) return firm.err;
    firms[name] = firm.id;
  }
  // What is pledged says itself whether it is a property or goods.
  const { collateral, ...rest } = args;
  const property =
    collateral === undefined
      ? undefined
      : propertyNamed(input.state.world, input.manifest.townDefinition, collateral)?.propertyId;
  if (collateral !== undefined && property === undefined && args.collateral_quantity === undefined)
    return aiErr(
      'missing-argument',
      `没写押多少${collateral}。`,
      '押货要写 collateral_quantity；押房产就把 collateral 填成房产编号。',
    );
  const given = {
    ...rest,
    // Work not described apart is what the offer says it is.
    ...(args.template === 'paid_task' ? { task: args.task ?? args.text } : {}),
    ...(property !== undefined || collateral === undefined ? {} : { collateral }),
    ...(place === undefined ? {} : { place_id: place.id }),
  };
  const values = Object.fromEntries(
    Object.entries(TEMPLATE_VALUE_ARGUMENTS).flatMap(([name, key]) =>
      given[key] === undefined ? [] : [[name, given[key]]],
    ),
  );
  return proposeTemplate(input, call, to, {
    template: args.template,
    text: args.text,
    values: {
      ...values,
      ...(property === undefined ? {} : { property }),
      ...(args.stays_mine === true ? { stays: 'yes' } : {}),
    },
    ...(args.my_side === undefined ? {} : { side: args.my_side }),
    ...firms,
    ...(args.expires_time === undefined ? {} : { expires: args.expires_time }),
    ...(args.ref_id === undefined ? {} : { replaces: args.ref_id }),
  });
}

/** Proposes one of the town's own forms of agreement to one person. */
export function proposeTemplate(
  input: ToolContext,
  call: AiNativeCallFn,
  to: Person,
  offer: Readonly<Record<string, unknown>> & { readonly template: string; readonly text: string },
): AiToolResult {
  const template = input.manifest.townDefinition?.gen2?.agreements?.templates.find(
    (entry) => entry.id === offer.template,
  );
  if (template === undefined)
    return aiErr(
      'agreement-template-not-here',
      `本镇没有「${offer.template}」这种约定。`,
      '用 propose_agreement(template="promise", …) 把约定写成一句承诺。',
    );
  const result = call('agreements.propose', { to: [to.id], ...offer });
  const { proposed, terms } = (result.data ?? {}) as {
    readonly proposed?: string;
    readonly terms?: string;
  };
  const alike = Object.values(input.state.agreements?.agreements ?? {})
    .filter(
      (agreement) =>
        agreement.status === 'open' &&
        agreement.id !== proposed &&
        agreement.templateId === template.id &&
        agreementParties(agreement).includes(input.actorId) &&
        agreementParties(agreement).includes(to.id),
    )
    .map((agreement) => agreement.id)
    .sort((a, b) => a.localeCompare(b, 'en'));
  // Only what one proposed oneself can be taken back.
  const mine = alike.find(
    (id) => input.state.agreements?.agreements[id]?.proposerId === input.actorId,
  );
  return wrapResult(
    result,
    `已向 ${to.name} 提出「${template.label}」，等对方答复${
      alike.length === 0
        ? ''
        : `。你们之间还有没答复的同类约定 ${alike.join('、')}${
            mine === undefined
              ? '，是对方提的，等你答复'
              : `，不要的可用 respond_agreement(ref_id="${mine}", answer="withdraw") 撤回`
          }`
    }${terms === undefined ? '' : `。${terms}`}`,
  );
}

/** The lease of a place, or of some beds of a home, for a time: to them, or from them. */
function offerToRent(
  input: ToolInput<'propose_agreement'>,
  call: AiNativeCallFn,
  to: Person,
): AiToolResult {
  const { args, state } = input;
  const wanted = args.place_id!;
  const lets = args.my_side === 'provide';
  const definition = input.manifest.townDefinition;
  const named = propertyNamed(state.world, definition, wanted);
  const place = named === undefined ? resolvePlace(state, wanted) : undefined;
  if (place !== undefined && !place.ok) return place.err;
  // Of a yard with several homes, the lease says whose home it is.
  const yard = place === undefined ? [] : homesOfYard(state.world, definition, place.id);
  const theirs = yard.filter(({ record }) =>
    holdsTitle(state.world, record, lets ? input.actorId : to.id),
  );
  if (yard.length > 1 && theirs.length > 1)
    return aiErr(
      'which-home',
      `${placeNameOf(state, place!.id)}里${lets ? '你' : to.name}有 ${theirs.length} 套房：${theirs.map(({ name }) => name).join('、')}。`,
      `把要租的那一套写进 place_id，例如 place_id="${theirs[0]!.name}"。`,
    );
  const home = yard.length > 1 ? theirs[0]?.record : named;
  const dayMs = dayLengthOf(input);
  const now = state.world.clock.now;
  const from = readTime(args.due_time, now, dayMs);
  const until = leaseEnd(args, from, now, dayMs);
  const { times, every_days: every } = args;
  const ends = readTime(args.until_time, now, dayMs);
  // Each of the two can be read; they are not the same payments.
  if (from !== undefined && ends !== undefined && ends > from && until === undefined)
    return aiErr(
      'invalid-argument',
      `对不上：${times} 次、每 ${every} 天一次，是到 ${formatTownTime(lastRentDay(from, times!, every!, dayMs), dayMs)} 为止，你写的是到 ${formatTownTime(ends, dayMs)}。没有提出。`,
      '两样留一样：按次数算就去掉 until_time，按日子算就去掉 times。',
    );
  if (from === undefined || until === undefined || until <= from) {
    const begins = readTime('明天 08:00', now, dayMs)!;
    const example = lastRentDay(begins, times ?? 1, every ?? 1, dayMs);
    return aiErr(
      'invalid-argument',
      `租期读不懂：从「${args.due_time}」起，到「${args.until_time ?? '没写'}」${args.times === undefined ? '' : `，付 ${args.times} 次，每 ${args.every_days ?? '（没写）'} 天一次`}。`,
      `写清哪天止，例如 due_time="明天 08:00", until_time="${formatTownTime(example, dayMs)}"；或写 every_days 和 times。两样都写就要对得上。`,
    );
  }
  const { quantity: beds, every_days: everyDays } = args;
  const { deposit_yuan: deposit = 0 } = args;
  const what =
    home === undefined
      ? placeNameOf(state, place!.id)
      : propertyName(state.world, definition, home.propertyId);
  const old = args.ref_id === undefined ? undefined : state.agreements?.agreements[args.ref_id];
  if (args.ref_id !== undefined && old?.status !== 'open')
    return explained(refusal('agreement:replaces-nothing-of-yours'), dayMs);
  const offered = wrapResult(
    featureCall(call, 'place.rent', {
      counterpartyId: to.id,
      tenantId: lets ? to.id : input.actorId,
      note: args.text,
      asset:
        home === undefined
          ? { kind: 'space', id: place!.id }
          : { kind: 'property', id: home.propertyId },
      from,
      to: until,
      price: args.amount_yuan,
      ...(everyDays === undefined ? {} : { everyMs: Math.round(everyDays * dayMs) }),
      ...(beds === undefined ? {} : { beds }),
      ...(deposit === 0 ? {} : { deposit }),
    }),
    `向 ${to.name} 提出${lets ? '把' : '租用'} ${what}${beds === undefined ? '（整处，租期内别人租不了）' : `的 ${beds} 张床`}${lets ? '租给对方' : ''}，租金${everyDays === undefined ? `共 ${args.amount_yuan} 元，签成就付` : `每 ${everyDays} 天 ${args.amount_yuan} 元，签成就付第一次，以后到期镇上自动划`}${deposit === 0 ? '；没有押金' : `；押金 ${deposit} 元，签成就付，租期满了镇上自动退`}`,
  );
  if (!offered.ok || old === undefined) return offered;
  // The one offer in the other's place: whoever made it takes it back, whoever was asked says no.
  const gone =
    old.proposerId === input.actorId
      ? call('agreements.withdraw', { ref: old.id })
      : call('agreements.respond', { ref: old.id, answer: 'decline' });
  return gone.ok
    ? { ...offered, effects: [...(offered.effects ?? []), `代替 ${old.id}，那份作废`] }
    : offered;
}

/** Something in force is over: a lease by its own act, with its deposit; any other deal as signed. */
function offerToEnd(
  input: ToolInput<'propose_agreement'>,
  call: AiNativeCallFn,
  to: Person,
): AiToolResult {
  const { args, state, actorId } = input;
  const { ref_id: ref, text } = args;
  const isLease =
    ref === undefined ||
    leasesBetween(state, actorId, to.id).some(({ leaseId }) => leaseId === ref);
  if (isLease) return offerToEndLease(input, call, to);
  if (args.deposit_yuan !== undefined || args.place_id !== undefined)
    return aiErr(
      'argument-not-used-here',
      `${ref} 不是租约，没有押金和地方要还；没有提出。`,
      '去掉 place_id 和 deposit_yuan 再提。',
    );
  return proposeTemplate(input, call, to, { template: 'end', text, values: {}, replaces: ref });
}

/** A lease over before its time, and how much of its deposit goes back. */
function offerToEndLease(
  input: ToolInput<'propose_agreement'>,
  call: AiNativeCallFn,
  to: Person,
): AiToolResult {
  const { args, state } = input;
  const definition = input.manifest.townDefinition;
  const ref = args.place_id;
  const home = ref === undefined ? undefined : propertyNamed(state.world, definition, ref);
  const place = ref === undefined || home !== undefined ? undefined : resolvePlace(state, ref);
  if (place !== undefined && !place.ok) return place.err;
  const wanted =
    home === undefined ? place?.id : placeOfHome(state.world, definition, home.parcelId);
  const leases = leasesBetween(state, input.actorId, to.id).filter(
    ({ leaseId, placeId }) =>
      (args.ref_id === undefined || leaseId === args.ref_id) &&
      (wanted === undefined || placeId === undefined || placeId === wanted),
  );
  const [lease] = leases;
  if (lease === undefined)
    return explained(refusal('rent:no-lease-between-you'), dayLengthOfState(state));
  if (leases.length > 1)
    return aiErr(
      'which-lease',
      `你和${to.name}之间有 ${leases.length} 份还在期内的租约。`,
      `在 place_id 写上退的是哪一处：${leases.map(({ placeId }) => (placeId === undefined ? '' : `${placeNameOf(state, placeId)}（${placeId}）`)).join('、')}。`,
    );
  const held = centsToYuan(lease.depositCents);
  const back = args.deposit_yuan ?? held;
  return wrapResult(
    featureCall(call, 'place.give_back', {
      counterpartyId: to.id,
      leaseId: lease.leaseId,
      deposit: back,
      note: args.text,
    }),
    `向 ${to.name} 提出提前退租：租约 ${lease.leaseId} 到此为止，以后的租金不用再付${held === 0 ? '' : `；押金 ${held} 元里退 ${back} 元`}；对方签了才算`,
  );
}

/**
 * The deal of another town that a reference names: `hewan/A12`, or A12 where none here has it; the
 * next thing that is to be done under it, where it was signed already (`A12.1`).
 */
function affairMeant({ state, actorId }: ToolContext, ref: string) {
  const { obligations = {}, agreements = {} } = state.agreements ?? {};
  const mine = partyIdsFor(state, actorId);
  const deal = agreements[obligations[ref]?.source.id ?? ref];
  if (deal !== undefined && agreementParties(deal).some((id) => mine.includes(id)))
    return undefined;
  if (obligations[ref] !== undefined && deal === undefined) return undefined;
  const all = affairsElsewhereOf(state.world, actorId);
  const names = ({ townId, affair }: (typeof all)[number]) => [affair.id, `${townId}/${affair.id}`];
  return (
    all.find((one) => names(one).includes(ref)) ??
    all.find((one) => names(one).some((name) => name.startsWith(`${ref}.`)))
  );
}

function answerElsewhere(
  input: ToolInput<'respond_agreement'>,
  call: AiNativeCallFn,
  { townId, affair }: NonNullable<ReturnType<typeof affairMeant>>,
): AiToolResult {
  const { answer, due_time: due } = input.args;
  const { world } = input.state;
  const town = civTownText(world, townId);
  if (answer === 'pay' && affair.kind === 'debt')
    return wrapResult(
      featureCall(call, 'affair.pay', { affairId: affair.id }),
      `把 ${centsToYuan(affair.amountCents)} 元汇去${town}，到了这笔就结清`,
    );
  if (answer === 'pay' || answer === 'assign' || answer === 'enforce' || answer === 'claim')
    return aiErr(
      'affair-not-from-here',
      `${affair.id} 是在${town}签的，这件事要到那边办。`,
      affair.kind === 'delivery'
        ? '货到时候自动装车，不用另外交。'
        : `go_to(destination="${townId}")，到了再办。`,
    );
  if (affair.kind !== 'offer' && ['accept', 'decline', 'withdraw'].includes(answer))
    return aiErr(
      'affair-settled-already',
      `${town}的 ${affair.id} 是说定了的事，不用再答复。`,
      affair.kind === 'debt'
        ? `到期自动还；想提前还：respond_agreement(ref_id="${townId}/${affair.id}", answer="pay")。`
        : '到时候照约定办就行。',
    );
  const dueAt = readTime(due, world.clock.now, dayLengthOf(input));
  if (answer === 'extend' && dueAt === undefined)
    return explained(refusal('obligation:due-unreadable'), dayLengthOfState(input.state));
  const said = {
    accept: '答应',
    decline: '不答应',
    withdraw: '撤回',
    confirm: '确认做到了',
    forgive: '免了',
    extend: `延期到 ${due}`,
  }[answer];
  const pays =
    affair.kind === 'offer' && answer === 'accept'
      ? affair.paysCents
      : affair.kind === 'deed' && answer === 'confirm'
        ? affair.priceCents
        : undefined;
  return wrapResult(
    featureCall(call, 'affair.answer', {
      townId,
      affairId: affair.id,
      answer,
      ...(dueAt === undefined ? {} : { dueAt }),
    }),
    `对${town}的 ${affair.id} 说「${said}」，话送过去约一小时，到了才算数${pays === undefined ? '' : `；要当场付的 ${centsToYuan(pays)} 元一起汇去`}；办没办成，过后醒来时看得到`,
  );
}

export function execRespondAgreement(
  input: ToolInput<'respond_agreement'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { answer, due_time: due, to_person: toRef } = input.args;
  const elsewhere = affairMeant(input, input.args.ref_id);
  if (elsewhere !== undefined) return answerElsewhere(input, call, elsewhere);
  const ref = input.args.ref_id;
  const order = input.state.world.residentCommerce?.orders[ref];
  if (order !== undefined) {
    if (answer !== 'confirm' && answer !== 'accept')
      return aiErr(
        'order-not-agreement',
        `${ref} 是买卖订单，不是约定。`,
        `订单用 fulfill_order(action="refund", order_id="${ref}") 等动作办理。`,
      );
    const acts = (partyId: string, firmId: string | undefined) => {
      const firm = firmId === undefined ? undefined : input.state.world.enterprises[firmId];
      return (
        partyId === input.actorId ||
        (firm !== undefined && enterpriseMayOperate(firm, input.actorId, 'trade'))
      );
    };
    const sells = acts(order.sellerId, order.sellerAccount?.id);
    const buys = acts(order.buyerId, order.buyerAccount?.id);
    return execFulfillOrder(
      {
        ...input,
        args: {
          action: sells && !buys && order.status === 'paid' ? 'deliver' : 'confirm_receipt',
          order_id: ref,
        },
      },
      call,
    );
  }
  const bankruptcyFirm = Object.values(input.state.world.enterprises).find(
    (e) => e.bankruptcy !== undefined && e.bankruptcy.caseId === ref,
  );
  if (bankruptcyFirm !== undefined) {
    if (bankruptcyFirm.bankruptcy!.phase !== 'reorganizing')
      return aiErr(
        'bankruptcy-plan-closed',
        `破产案件 ${ref} 的重整表决已经结束，当前不能再投票。`,
        '表决结果和清偿分配见 query_table(topic="bank")。',
      );
    if (answer !== 'accept' && answer !== 'decline')
      return aiErr(
        'bankruptcy-plan-vote-choice',
        '重整方案只能投赞成或反对。',
        `赞成用 respond_agreement(ref_id="${ref}", answer="accept")，反对用 answer="decline"。`,
      );
    return input.hooks.onFirmBankruptcy({
      action: 'vote',
      firmId: bankruptcyFirm.enterpriseId,
      actorId: input.actorId,
      choice: answer === 'accept' ? 'yes' : 'no',
      requestId: input.requestId,
    });
  }
  switch (answer) {
    case 'accept': {
      const result = call('agreements.respond', { ref, answer });
      if (!result.ok) return wrapResult(result);
      // What it settled at once and what the town will do later is for both to know.
      const {
        later = [],
        waitingFor,
        ...data
      } = (result.data ?? {}) as {
        readonly later?: readonly string[];
        readonly waitingFor?: string;
      };
      if (waitingFor !== undefined)
        return { ok: true, data, effects: [`签了约定 ${ref}`, waitingFor] };
      return { ok: true, data, effects: [`接受约定 ${ref}`, ...later] };
    }
    case 'decline': {
      return wrapResult(call('agreements.respond', { ref, answer }), `谢绝约定 ${ref}`);
    }
    case 'withdraw': {
      return wrapResult(call('agreements.withdraw', { ref }), `撤回约定 ${ref}`);
    }
    case 'claim': {
      const result = featureCall(call, 'cert.claim', { ref });
      const data = (result.data ?? {}) as { readonly summary?: string };
      return wrapResult(result, data.summary ?? `保单 ${ref} 理赔已办理`);
    }
    case 'pay':
      return performance(call('obligations.settle', { ref }), `履行义务 ${ref}`);
    case 'confirm':
      return performance(
        call('obligations.release', { ref, act: 'confirm' }),
        `确认对方已完成 ${ref}`,
      );
    case 'forgive':
    case 'extend':
    case 'assign':
    case 'enforce': {
      const person =
        toRef === undefined
          ? undefined
          : resolveResident(input.state, toRef, { manifest: input.manifest });
      if (person !== undefined && !person.ok) return person.err;
      return wrapResult(
        call('obligations.release', {
          ref,
          act: answer,
          ...(due === undefined ? {} : { due }),
          ...(person === undefined ? {} : { to: person.id }),
        }),
        {
          forgive: `免除义务 ${ref}`,
          extend: `义务 ${ref} 延期到 ${due}`,
          assign: `把 ${ref} 的债权转给 ${person?.name}`,
          enforce: `对 ${ref} 收走抵押物`,
        }[answer],
      );
    }
  }
}

/** The receipt of an obligation performed: what it moved, in words. */
function performance(result: ReturnType<AiNativeCallFn>, summary: string): AiToolResult {
  if (!result.ok) return wrapResult(result);
  const { did, ...data } = (result.data ?? {}) as { readonly did?: string };
  return { ok: true, data, effects: [did === undefined ? summary : `${summary}：${did}`] };
}
