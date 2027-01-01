/**
 * Executors of binding deals: `propose_agreement` and `respond_agreement`.
 */
import {
  firmAccountsOf,
  partyIdsFor,
  personOfParty,
  townRepresentativeOf,
} from '../../agreements/agreementPolicy';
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
import { innkeeperOf, ownersOf } from '../../housing/holding';
import { leasesBetween } from '../../housing/renting';
import type { ServiceAssetRef } from '@aivilization/services';
import { readTime } from '../../units/humanUnits';
import { explainRefusal } from '../refusals';
import {
  aiErr,
  type AiToolErr,
  type AiToolResult,
  centsToYuan,
  residentNameOf,
  dayLengthOfState,
  explained,
  formatTownTime,
  placeNameOf,
  resolveEnterprise,
  resolvePlace,
  resolveResident,
  aiOk,
} from '../selfHeal';
import { DEAL_FORMS, type ToolParam } from '../toolContract';
import {
  type AiNativeCallFn,
  dayLengthOf,
  featureCall,
  type ToolContext,
  type ToolInput,
  type ActingContext,
  notUsedHere,
  wrapResult,
} from './shared';
import {
  affairsElsewhereOf,
  BUILDERS_PARTY,
  civTownText,
  enterprisePartyId,
  isAgentOnOutwork,
  livesInTown,
  parseEnterprisePartyId,
  readCivMigration,
  TOWN_PARTY,
} from '@aivilization/world';
import {
  askedFor,
  BUILDERS_NAME,
  houseNamed,
  isBuilders,
  isOrdinaryHome,
} from '../../housing/ordinaryHomes';
import { townShopLeases } from '../../housing/townLeases';
import { execTalk, isHere, peopleNamed, type Person } from './talk';
import { execFulfillOrder } from './trade';
import { offerCertificate } from './certificates';

/** Which argument carries each value a town's agreement template asks for. */
const TEMPLATE_VALUE_ARGUMENTS: Readonly<Record<string, ToolParam<'propose_agreement'>>> = {
  amount: 'amount_yuan',
  repay: 'repay_yuan',
  due: 'due_time',
  payDue: 'pay_time',
  commodity: 'commodity',
  quantity: 'quantity',
  task: 'text',
  everyDays: 'every_days',
  count: 'times',
  place: 'place_id',
  collateral: 'collateral',
  collateralQuantity: 'collateral_quantity',
};

/** Somebody a deal is made with: who answers for them, and whose money and goods are in it. */
type Party = Person & { readonly account: string };

const isTheTown = (ref: string): boolean =>
  ref.trim() === TOWN_PARTY ||
  /^(?:镇上|镇里|公家|镇政府|镇长|mayor|镇公共账户.*)$/iu.test(ref.trim());

/**
 * Whom a deal is with, by the one name it was given: a person, for themselves; a firm by its own
 * name, for the firm; or the town, for which its mayor signs. No firm of theirs is put in unasked.
 */
function partyNamed(
  input: ToolContext,
  ref: string,
): { readonly ok: true; readonly party: Party } | { readonly ok: false; readonly err: AiToolErr } {
  const { state } = input;
  const called = (id: string) => `${residentNameOf(state, id, input.manifest)}（${id}）`;
  if (isTheTown(ref)) {
    const mayor = townRepresentativeOf(state.world);
    return mayor === undefined
      ? {
          ok: false,
          err: aiErr(
            'no-mayor',
            '镇长的位子空着，眼下没有人能替镇上签约。',
            '什么时候选出来见 query_table(topic="gov")。',
          ),
        }
      : {
          ok: true,
          party: { id: mayor, name: `镇上（镇长 ${called(mayor)} 代签）`, account: TOWN_PARTY },
        };
  }
  if (isBuilders(ref))
    return {
      ok: true,
      party: { id: BUILDERS_PARTY, name: BUILDERS_NAME, account: BUILDERS_PARTY },
    };
  const written = ref.trim().replace(/^enterprise:/u, '');
  const firm = Object.values(state.world.enterprises).find(
    ({ status, name, enterpriseId }) =>
      status === 'active' && [enterpriseId, name, `${name}（${enterpriseId}）`].includes(written),
  );
  if (firm !== undefined) {
    const account = enterprisePartyId(firm.enterpriseId);
    const id = personOfParty(state.world, account);
    return {
      ok: true,
      party: { id, name: `「${firm.name}」（${called(id)} 代签）`, account },
    };
  }
  const found = peopleNamed(input, ref);
  if (!found.ok) return found;
  const [person, another] = found.people;
  return person === undefined || another !== undefined
    ? {
        ok: false,
        err: aiErr(
          'invalid-argument',
          person === undefined ? '没写跟谁签。' : '这是两方之间的约定，to_person 只写一方。',
          person === undefined ? '在 to_person 写上对方。' : '几个人一起签用 template="joint"。',
        ),
      }
    : { ok: true, party: { ...person, account: person.id } };
}

/** Whose deal it is on this side: the firm they named as theirs, or they themselves. */
function ownAccount({
  args,
  state,
  actorId,
}: ToolInput<'propose_agreement'>):
  | { readonly ok: true; readonly account: string; readonly firmId?: string }
  | { readonly ok: false; readonly err: AiToolErr } {
  if (args.as_enterprise_id === undefined) return { ok: true, account: actorId };
  const firm = resolveEnterprise(state, args.as_enterprise_id);
  if (!firm.ok) return firm;
  const account = enterprisePartyId(firm.id);
  if (partyIdsFor(state, actorId).includes(account)) return { ok: true, account, firmId: firm.id };
  const firms = firmAccountsOf(state, [actorId]).map((id) => {
    const one = state.world.enterprises[parseEnterprisePartyId(id)!]!;
    return `${one.name}（${one.enterpriseId}）`;
  });
  return {
    ok: false,
    err: explained(
      refusal('agreement:not-their-firm', { whose: 'mine', firms }),
      dayLengthOfState(state),
    ),
  };
}

/**
 * An offer is made to somebody: to their face, or by private message, with the same reach, wakes
 * and waiting as anything else one person says to another. Whoever cannot be told is not asked.
 */
export function execProposeAgreement(
  input: ToolInput<'propose_agreement'>,
  call: AiNativeCallFn,
): AiToolResult {
  const offered = propose(input, call);
  const { template, as_enterprise_id: firm } = input.args;
  // Whoever runs a shop reads whose deal this is: nothing puts the shop in for them.
  return offered.ok &&
    firm === undefined &&
    (template in DEAL_FORMS || template === 'rent') &&
    firmAccountsOf(input.state, [input.actorId]).length > 0
    ? {
        ...offered,
        effects: [
          ...(offered.effects ?? []),
          '这份约算你个人的，钱和货走你自己手里；是店里的事，就撤回，加上 as_enterprise_id 重提',
        ],
      }
    : offered;
}

function propose(input: ToolInput<'propose_agreement'>, call: AiNativeCallFn): AiToolResult {
  const { args } = input;
  const { template, to_person: named, text } = args;
  if (template === 'bond' || template === 'share' || template === 'policy')
    return offerCertificate(input, call);
  if (template === 'rent' || template === 'rent_out') return offerToRent(input, call);
  if (named === undefined)
    return aiErr('missing-argument', '没写跟谁签。', '在 to_person 写上对方。');
  if (template === 'joint') {
    const found = peopleNamed(input, named);
    if (!found.ok) return found.err;
    return offerAndTell(input, call, found.people, text, () =>
      offerToSeveral(input, call, found.people),
    );
  }
  const found = partyNamed(input, named);
  if (!found.ok) return found.err;
  const { party } = found;
  if (template === 'end') {
    // A firm gives its shop back to the town by itself; any other lease of the two takes both.
    const withTown =
      party.account === TOWN_PARTY || party.id === townRepresentativeOf(input.state.world);
    const isTheirShop = townShopsOf(input).some(
      ({ agreement }) => args.ref_id === undefined || agreement.id === args.ref_id,
    );
    const others = leasesBetween(input.state, input.actorId, party.id);
    if (withTown && isTheirShop && (args.ref_id !== undefined || others.length === 0))
      return giveBackTownShop(input);
    if (party.id === BUILDERS_PARTY) return offerToEndLease(input, call, party);
  }
  if (party.id === BUILDERS_PARTY)
    return aiErr(
      'invalid-argument',
      '开发商不在镇上，只出租普通楼里的空房，别的约签不了。',
      '租房：propose_agreement(template="rent", …)；退租：template="end"。',
    );
  return offerAndTell(input, call, [party], text, () => offerTo(input, call, party));
}

/** The town's shops the firms somebody runs are in. */
function townShopsOf({ state, actorId }: ToolContext) {
  const mine = new Set(partyIdsFor(state, actorId));
  return townShopLeases(state).filter(({ right }) => mine.has(right.customerId));
}

/** A lease of the town's shop ends the day its tenant says so. */
function giveBackTownShop(input: ToolInput<'propose_agreement'>): AiToolResult {
  const { args, state } = input;
  const unused = notUsedHere(
    args,
    ['deposit_yuan', 'already_paid'],
    '镇上的铺面没有押金，退了也没有要付的',
  );
  if (unused !== undefined) return unused;
  const place = args.place_id === undefined ? undefined : resolvePlace(state, args.place_id);
  if (place !== undefined && !place.ok) return place.err;
  const shops = townShopsOf(input).filter(
    (one) =>
      (place === undefined || one.placeId === place.id) &&
      (args.ref_id === undefined || one.agreement.id === args.ref_id),
  );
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
    `退铺面不用谁答应，你写的「${args.text}」没有人收`,
  ]);
}

/** Makes an offer to people and says it to them: everybody is told, or nobody is asked. */
export function offerAndTell(
  input: ActingContext,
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
  // However long they gave it, nobody answers once the first thing under it should have been done.
  const until = input.current().agreements?.agreements[ref ?? '']?.expiresAt;
  return {
    ...offered,
    effects: [
      ...(offered.effects ?? []),
      ...(until === undefined
        ? []
        : [`${formatTownTime(until, dayLengthOfState(state))} 前没有答应就作废`]),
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
    });
  }
  const result = call('agreements.propose', {
    to: people.map(({ id }) => id),
    text: args.text,
    payments,
    ...(args.expires_time === undefined ? {} : { expires: args.expires_time }),
    ...(args.ref_id === undefined ? {} : { replaces: args.ref_id }),
    ...(args.already_paid === undefined ? {} : { paid: args.already_paid }),
  });
  const { terms } = (result.data ?? {}) as { readonly terms?: string };
  return sayOnce(
    wrapResult(
      result,
      `已向 ${people.map(({ name }) => name).join('、')} 提出一起签的约定，全部签了才生效${terms === undefined ? '' : `。${terms}`}`,
    ),
    args.payments!,
  );
}

/** Done once only: a distance between times that was written means nothing, and is said to. */
function sayOnce(
  done: AiToolResult,
  written: readonly { readonly every_days?: number; readonly times?: number }[],
): AiToolResult {
  return done.ok && written.some(({ every_days, times }) => times === 1 && every_days !== undefined)
    ? { ...done, effects: [...(done.effects ?? []), 'times=1 就是只办一次，every_days 没有用上'] }
    : done;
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
  to: Party,
): AiToolResult {
  const { args, state } = input;
  const { template } = args;
  if (template === 'end') return offerToEnd(input, call, to);
  if (template === 'marriage' || template === 'divorce' || template === 'child') {
    const { operation, words } = COUPLE_OFFERS[template];
    return wrapResult(
      featureCall(call, operation, { partnerId: to.id, note: args.text }),
      `向 ${to.name} 提出${words}${template === 'divorce' ? `；一直不答复的话，可以请法官判离：${sueFor(to.id)}` : ''}`,
    );
  }
  const own = ownAccount(input);
  if (!own.ok) return own.err;
  if (template === 'sell' || template === 'buy') {
    const property = propertyNamed(state.world, input.manifest.townDefinition, args.commodity!);
    if (property !== undefined) return offerProperty(input, call, to, property.propertyId, own);
    if (args.quantity === undefined)
      return aiErr(
        'missing-argument',
        `没写${args.commodity}要多少份。`,
        '补上 quantity；amount_yuan 是这些一共多少钱。',
      );
  }
  if ((args.times ?? 1) > 1 && args.due_time === undefined)
    return aiErr(
      'missing-argument',
      `要办 ${args.times} 次，没写第一次是哪天。`,
      '补上 due_time，例如 due_time="明天 08:00"。',
    );
  const place = args.place_id === undefined ? undefined : resolvePlace(state, args.place_id);
  if (place !== undefined && !place.ok) return place.err;
  // What is pledged says itself whether it is a property or goods.
  const { collateral, ...rest } = args;
  const property =
    collateral === undefined
      ? undefined
      : propertyNamed(state.world, input.manifest.townDefinition, collateral)?.propertyId;
  if (collateral !== undefined && property === undefined && args.collateral_quantity === undefined)
    return aiErr(
      'missing-argument',
      `没写押多少${collateral}。`,
      '押货要写 collateral_quantity；押房产就把 collateral 填成房产编号。',
    );
  if (collateral !== undefined && [own.account, to.account].some(parseEnterprisePartyId))
    return aiErr(
      'argument-not-used-here',
      '店里借钱或放款，这里押不了东西；没有提出。',
      '去掉 collateral；店要抵押借款用 bank_account(action="borrow", firm_id="<店>", collateral_id="<抵押物>")。',
    );
  const given = {
    ...rest,
    ...(property !== undefined || collateral === undefined ? {} : { collateral }),
    ...(place === undefined ? {} : { place_id: place.id }),
  };
  const deal = template in DEAL_FORMS ? DEAL_FORMS[template as keyof typeof DEAL_FORMS] : undefined;
  const form = deal?.form ?? template;
  const asked = new Set(
    input.manifest.townDefinition?.gen2?.agreements?.templates
      .find(({ id }) => id === form)
      ?.parameters.map(({ name }) => name),
  );
  const values = Object.fromEntries(
    Object.entries(TEMPLATE_VALUE_ARGUMENTS).flatMap(([name, key]) =>
      given[key] === undefined || !asked.has(name) ? [] : [[name, given[key]]],
    ),
  );
  const proposed = proposeTemplate(input, call, to, {
    template: form,
    text: args.text,
    values: { ...values, ...(property === undefined ? {} : { property }) },
    ...(deal === undefined ? {} : { side: deal.side, mine: own.account, theirs: to.account }),
    ...(args.expires_time === undefined ? {} : { expires: args.expires_time }),
    ...(args.ref_id === undefined ? {} : { replaces: args.ref_id }),
    ...(args.already_paid === undefined ? {} : { paid: args.already_paid }),
  });
  return sayOnce(proposed, [args]);
}

/** A home or a piece of land changes hands: its price paid and its title passed as it is signed. */
function offerProperty(
  input: ToolInput<'propose_agreement'>,
  call: AiNativeCallFn,
  to: Party,
  propertyId: string,
  own: { readonly firmId?: string },
): AiToolResult {
  const { args, state } = input;
  const definition = input.manifest.townDefinition;
  const what = propertyName(state.world, definition, propertyId);
  const unused = (['due_time', 'pay_time', 'every_days', 'times'] as const).filter(
    (key) => args[key] !== undefined,
  );
  if (unused.length > 0 || (args.quantity ?? 1) !== 1)
    return aiErr(
      'argument-not-used-here',
      `${what}是整处一次过户，签成当场付清；${[...unused, ...((args.quantity ?? 1) === 1 ? [] : ['quantity'])].join('、')} 用不上，没有提出。`,
      '去掉它们后重试。',
    );
  const sells = args.template === 'sell';
  const offer = offerTerms(input);
  if (!offer.ok) return offer.err;
  const result = featureCall(call, 'property.sell', {
    propertyId,
    counterpartyId: parseEnterprisePartyId(to.account) ?? to.account,
    price: args.amount_yuan,
    note: args.text,
    ...(sells || own.firmId === undefined ? {} : { buyerId: own.firmId }),
    ...offer.terms,
  });
  return wrapResult(
    result,
    `向 ${to.name} 提出${sells ? '卖给对方' : '买下'} ${what}，${args.amount_yuan} 元；对方签了当场付款过户`,
  );
}

/** How long an offer of an act stands and what it takes the place of, as its act carries it. */
function offerTerms({
  args,
  state,
}: ToolInput<'propose_agreement'>):
  | { readonly ok: true; readonly terms: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly err: AiToolErr } {
  const { expires_time: expires, ref_id: replaces, already_paid: paid } = args;
  const dayMs = dayLengthOfState(state);
  const expiresAt = readTime(expires, state.world.clock.now, dayMs);
  if (expires !== undefined && expiresAt === undefined)
    return { ok: false, err: explained(refusal('agreement:expires-unreadable'), dayMs) };
  return {
    ok: true,
    terms:
      expiresAt === undefined && replaces === undefined && paid === undefined
        ? {}
        : {
            offer: {
              ...(expiresAt === undefined ? {} : { expiresAt }),
              ...(replaces === undefined ? {} : { replaces }),
              ...(paid === undefined ? {} : { paid }),
            },
          },
  };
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

/**
 * The lease of a place, or of some beds of a home: so many periods of so many days, each paid for as
 * it begins. A tenant names the place, and whoever lets it is asked.
 */
function offerToRent(input: ToolInput<'propose_agreement'>, call: AiNativeCallFn): AiToolResult {
  const { args, state } = input;
  const { world } = state;
  const definition = input.manifest.townDefinition;
  const wanted = args.place_id!;
  const lets = args.template === 'rent_out';
  const dayMs = dayLengthOf(input);
  const { now } = world.clock;
  const from = args.due_time === undefined ? now : readTime(args.due_time, now, dayMs);
  if (from === undefined) return explained(refusal('due-unreadable'), dayMs);
  if (from < now) return explained(refusal('agreement:date-passed', { at: from }), dayMs);
  const everyMs = Math.round(args.every_days! * dayMs);
  const to = from + args.times! * everyMs;
  const named = args.to_person === undefined ? undefined : partyNamed(input, args.to_person);
  if (named !== undefined && !named.ok) return named.err;
  const asked = named?.party;
  const own = ownAccount(input);
  if (!own.ok) return own.err;

  let running = input;
  let asset: ServiceAssetRef;
  let party = asked;
  if (isOrdinaryHome(world, wanted) && !lets && (asked?.id ?? BUILDERS_PARTY) === BUILDERS_PARTY) {
    if (args.quantity !== undefined)
      return aiErr(
        'argument-not-used-here',
        '普通楼里的房子整套出租，不按床租；没有提出。',
        '去掉 quantity，amount_yuan 写整套的租金。',
      );
    const houseId = houseNamed(wanted);
    const home = input.hooks.onOrdinaryHome({
      actorId: input.actorId,
      requestId: `${input.requestId}:home`,
      ...(houseId === undefined ? {} : { houseId: `h${houseId}` }),
      refuse: ({ monthlyCents }) => {
        const askedCents = askedFor(monthlyCents, everyMs);
        const offeredCents = Math.round(args.amount_yuan! * 100);
        return offeredCents < askedCents
          ? refusal('rent:below-asking', { askedCents, offeredCents })
          : undefined;
      },
    });
    if (home === undefined) return explained(refusal('rent:no-ordinary-home'), dayMs);
    if ('refused' in home) return explained(home.refused, dayMs);
    running = { ...input, state: home.state };
    asset = { kind: 'space', id: home.placeId };
    party = { id: BUILDERS_PARTY, name: BUILDERS_NAME, account: BUILDERS_PARTY };
  } else {
    const record = propertyNamed(world, definition, wanted);
    const place = record === undefined ? resolvePlace(state, wanted) : undefined;
    if (place !== undefined && !place.ok) return place.err;
    asset =
      record === undefined
        ? { kind: 'space', id: place!.id }
        : { kind: 'property', id: record.propertyId };
    if (party === undefined) {
      const innkeeper = args.quantity === undefined ? undefined : innkeeperOf(world, asset.id);
      const owners =
        innkeeper === undefined
          ? ownersOf(world, definition, input.policies.shopfronts ?? [], asset)
          : [innkeeper];
      const accounts = [...new Set(owners.map(({ holderId }) => holderId))];
      const [account] = accounts;
      if (account === undefined)
        return explained(
          refusal('rent:not-to-let', { place: placeNameOf(state, asset.id) }),
          dayMs,
        );
      if (accounts.length > 1)
        return aiErr(
          'which-landlord',
          `${placeNameOf(state, asset.id)}里的房子分属 ${accounts.length} 家：${accounts.map((id) => residentNameOf(state, id, input.manifest)).join('、')}。`,
          '在 to_person 写上向哪一家租，租几张床写 quantity。',
        );
      const owner = partyNamed(input, account);
      if (!owner.ok) return owner.err;
      party = owner.party;
    }
    // Of a yard with several homes, the lease says whose home it is.
    if (record === undefined) {
      const yard = homesOfYard(world, definition, asset.id);
      const landlordId = lets ? input.actorId : party.id;
      const theirs = yard.filter(({ record: one }) => holdsTitle(world, one, landlordId));
      if (yard.length > 1 && theirs.length > 1)
        return aiErr(
          'which-home',
          `${placeNameOf(state, asset.id)}里${lets ? '你' : party.name}有 ${theirs.length} 套房：${theirs.map(({ name }) => name).join('、')}。`,
          `把要租的那一套写进 place_id，例如 place_id="${theirs[0]!.name}"。`,
        );
      if (yard.length > 1 && theirs[0] !== undefined)
        asset = { kind: 'property', id: theirs[0].record.propertyId };
    }
  }
  const { quantity: beds, deposit_yuan: deposit = 0, amount_yuan: price } = args;
  const offer = offerTerms(input);
  if (!offer.ok) return offer.err;
  const landlord = party;
  const what =
    asset.kind === 'space'
      ? placeNameOf(running.state, asset.id)
      : propertyName(world, definition, asset.id);
  const total = Math.round(price! * args.times! * 100) / 100;
  const terms = `${what}${beds === undefined ? '（整处）' : `的 ${beds} 张床`}，${formatTownTime(from, dayMs)} 到 ${formatTownTime(to, dayMs)}，每 ${args.every_days} 天 ${price} 元，付 ${args.times} 次、共 ${total} 元，每期开头付一次，到期镇上自动划${deposit === 0 ? '；没有押金' : `；押金 ${deposit} 元，签成就付，租期满了镇上自动退`}`;
  const propose = () =>
    wrapResult(
      featureCall(call, 'place.rent', {
        counterpartyId: landlord.id,
        tenantId: !lets
          ? own.account
          : landlord.account === TOWN_PARTY
            ? landlord.id
            : landlord.account,
        note: args.text,
        asset,
        from,
        to,
        price,
        everyMs,
        ...(beds === undefined ? {} : { beds }),
        ...(deposit === 0 ? {} : { deposit }),
        ...offer.terms,
      }),
      `向 ${landlord.name} 提出${lets ? '租给对方' : '租用'} ${terms}`,
    );
  if (landlord.id !== BUILDERS_PARTY)
    return offerAndTell(running, call, [landlord], args.text, propose);
  const done = propose();
  if (!done.ok) return done;
  const { agreement } = (done.data ?? {}) as { readonly agreement?: string };
  return aiOk({ agreement: agreement ?? null, status: 'accepted' }, [
    `租下了${terms}`,
    '开发商当场签了，租约已经生效',
    isAgentOnOutwork(world, input.actorId)
      ? '你在外地，回镇以后就能搬进去'
      : from > now
        ? `${formatTownTime(from, dayMs)} 起能搬进去，地方是 ${asset.id}`
        : `现在就能搬进去：go_to(destination="${asset.id}")，到了再 manage_property(action="home_move", place_id="${asset.id}")`,
  ]);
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
  const unused = notUsedHere(
    args,
    ['place_id', 'deposit_yuan', 'already_paid'],
    `${ref} 不是租约，没有地方和押金要还，也没有要付的`,
  );
  if (unused !== undefined) return unused;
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
  const which =
    lease.placeId !== undefined
      ? `${lease.leaseId}（${placeNameOf(state, lease.placeId)}）`
      : `${lease.leaseId}${ref === undefined ? '' : `（租约上没写是哪一处，place_id 没有用上）`}`;
  return wrapResult(
    featureCall(call, 'place.give_back', {
      counterpartyId: to.id,
      leaseId: lease.leaseId,
      deposit: back,
      note: args.text,
      ...(args.already_paid === undefined ? {} : { offer: { paid: args.already_paid } }),
    }),
    to.id === BUILDERS_PARTY
      ? `租约 ${which} 退掉了，开发商当场签了；以后的租金不用再付，已经付的不退${held === 0 ? '' : `；押金 ${held} 元里退 ${back} 元`}`
      : `向 ${to.name} 提出提前退租：租约 ${which} 到此为止，以后的租金不用再付${held === 0 ? '' : `；押金 ${held} 元里退 ${back} 元`}；对方签了才算`,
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
  if (answer === 'pay' || answer === 'assign' || answer === 'enforce')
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
