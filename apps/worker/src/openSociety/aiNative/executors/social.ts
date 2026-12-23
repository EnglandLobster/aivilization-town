/**
 * Executors of the social tools: `speak_or_post`, `propose_agreement` and `respond_agreement`.
 */
import { agreementParties } from '@aivilization/agreements';
import { enterpriseMayOperate } from '@aivilization/enterprise';
import { freshId } from '../../mechanicalArguments';
import { isAgentOnOutwork } from '@aivilization/world';
import { ToolRefusal } from '../../arguments';
import { assertDirectMessageReachable, canMessage } from '../../communicationTools';
import { presentAtPlace } from '../../nearby/nearbyIndex';
import { explainRefusal } from '../refusals';
import { readTime } from '../../units/humanUnits';
import {
  aiErr,
  dayLengthOfState,
  placeNameOf,
  resolveEnterprise,
  resolvePlace,
  centsToYuan,
  refusedFor,
  resolveResident,
  type AiToolErr,
  type AiToolResult,
} from '../selfHeal';
import type { ToolParam } from '../toolContract';
import { execFulfillOrder } from './trade';
import {
  featureCall,
  filePathSlug,
  resolveBoardSpace,
  wrapResult,
  type AiNativeCallFn,
  type ToolContext,
  type ToolInput,
} from './shared';

export function execSpeakOrPost(
  input: ToolInput<'speak_or_post'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { args } = input;
  const text = args.text;
  switch (args.kind ?? 'talk') {
    case 'talk':
      return talk(input, call);
    case 'post': {
      const board = resolveBoardSpace(input.state, args.board_id);
      if (!board.ok) return board.err;
      return wrapResult(
        call('files.create', {
          spaceId: board.spaceId,
          path: filePathSlug('posts', input.actorId, input.requestId),
          title: args.title ?? text!.slice(0, 30),
          content: text,
          ...(args.post_id === undefined ? {} : { relatedTo: args.post_id }),
        }),
        args.post_id === undefined ? `发帖到 ${board.spaceId}` : `回复帖子 ${args.post_id}`,
      );
    }
    case 'post_update':
    case 'post_delete': {
      const post = postAddress(input, args.post_id!, args.board_id);
      if (!post.ok) return post.err;
      if (args.kind === 'post_delete')
        return wrapResult(call('files.delete', post.address), `删除帖子 ${args.post_id}`);
      return wrapResult(
        call('files.update', {
          ...post.address,
          content: text,
          ...(args.title === undefined ? {} : { title: args.title }),
        }),
        `修改帖子 ${args.post_id}`,
      );
    }
    case 'notice':
      return wrapResult(
        featureCall(call, 'notice.post', { body: text, withContact: true }),
        '在这里张贴告示（附你的联系方式）',
      );
    case 'notice_withdraw':
      return wrapResult(
        featureCall(call, 'notice.withdraw', { noticeId: args.notice_id }),
        `撤下告示 ${args.notice_id}`,
      );
    case 'review':
      return wrapResult(
        call('reviews.attach', {
          kind: args.review_of ?? 'order',
          sourceId: args.record_id,
          content: text,
        }),
        `评价 ${args.record_id}`,
      );
    case 'group_create':
      return createGroup(input, call);
    case 'group_invite': {
      const person = resolveResident(input.state, args.to_person!, { manifest: input.manifest });
      if (!person.ok) return person.err;
      return wrapResult(
        call('groups.invite', { groupId: args.group_id, residentId: person.id }),
        `邀请 ${person.name} 进群 ${args.group_id}`,
      );
    }
    case 'contact_exchange': {
      const person = resolveResident(input.state, args.to_person!, { manifest: input.manifest });
      if (!person.ok) return person.err;
      const result = featureCall(call, 'contacts.exchange', { otherId: person.id });
      return wrapResult(
        result,
        canMessage(input.state, input.actorId, person.id)
          ? `已把联系方式给 ${person.name}，你们可以互发私信`
          : `已把联系方式给 ${person.name}；对方也给你之后，你才能给对方发私信`,
      );
    }
  }
}

type Talk = ToolContext & {
  readonly args: Pick<ToolInput<'speak_or_post'>['args'], 'text' | 'to_person' | 'group_id'>;
};

function talk(input: Talk, call: AiNativeCallFn): AiToolResult {
  const { text, to_person: to, group_id: groupId } = input.args;
  if (groupId !== undefined) {
    if (to !== undefined)
      return aiErr(
        'argument-not-used-here',
        '在群里说话和对某人说话只能选一个；没有发出。',
        '去掉 to_person 或 group_id 后重试。',
      );
    return wrapResult(call('groups.send', { groupId, content: text }), `在群 ${groupId} 里说`);
  }
  if (to === undefined) return wrapResult(call('nearby.speak', { content: text }), '对在场的人说');
  const people: { readonly id: string; readonly name: string }[] = [];
  for (const ref of to.split(/[,，、]/u).map((part) => part.trim())) {
    if (ref === '') continue;
    const person = resolveResident(input.state, ref, {
      excludeGone: true,
      manifest: input.manifest,
      preferColocatedFor: input.actorId,
    });
    if (!person.ok) return person.err;
    people.push({ id: person.id, name: `${person.name}（${person.id}）` });
  }
  const names = people.map((person) => person.name).join('、');
  if (people.every((person) => isHere(input, person.id)) && input.state.nearby !== undefined)
    return wrapResult(
      call('nearby.speak', { content: text, recipientIds: people.map((person) => person.id) }),
      `当面对 ${names} 说`,
    );
  if (people.length > 1)
    return aiErr(
      'recipients-not-here',
      `${names} 不都在你身边，不能当面一起说；没有发出。`,
      '分开发私信（每次一个 to_person），或建群后用 group_id 说。',
    );
  const sent = call('messages.send', { recipientId: people[0]!.id, content: text });
  // The way to somebody without a contact is to their face: not from out of town.
  const away =
    refusedFor(sent, 'no-contact') !== undefined &&
    isAgentOnOutwork(input.state.world, input.actorId);
  return wrapResult(sent, `私信 ${names}`, away ? '等你回到镇上，再去找对方当面说。' : undefined);
}

/** Whether someone is at the same place as the speaker, neither of them on the way. */
export function isHere(input: Pick<ToolContext, 'state' | 'actorId'>, otherId: string): boolean {
  const here = input.state.world.agents[input.actorId]?.locationId;
  return (
    typeof here === 'string' &&
    presentAtPlace(input.state, input.actorId, here) &&
    presentAtPlace(input.state, otherId, here)
  );
}

function createGroup(input: ToolInput<'speak_or_post'>, call: AiNativeCallFn): AiToolResult {
  const id = freshId('group', input.actorId, input.requestId);
  const created = call('groups.create', { id, title: input.args.title });
  const summary = `建群「${input.args.title}」（${id}）`;
  if (!created.ok || input.args.text === undefined) return wrapResult(created, summary);
  const first = call('groups.send', { groupId: id, content: input.args.text });
  return wrapResult(
    created,
    first.ok ? `${summary}，并发出第一条消息` : `${summary}；第一条消息没有发出`,
  );
}

/** A post is named by `<board>/<path>`, or by its path with `board_id`. */
function postAddress(
  input: ToolContext,
  postId: string,
  boardId: string | undefined,
):
  | { readonly ok: true; readonly address: { readonly spaceId: string; readonly path: string } }
  | { readonly ok: false; readonly err: AiToolErr } {
  const slash = postId.indexOf('/');
  const first = slash > 0 ? postId.slice(0, slash) : undefined;
  if (first !== undefined && first !== 'posts')
    return { ok: true, address: { spaceId: first, path: postId.slice(slash + 1) } };
  const board = resolveBoardSpace(input.state, boardId);
  return board.ok ? { ok: true, address: { spaceId: board.spaceId, path: postId } } : board;
}

type AgreementArgs = ToolInput<'propose_agreement'>['args'];

/** Which argument carries each value a town's agreement template asks for. */
export const TEMPLATE_VALUE_ARGUMENTS: Readonly<Record<string, ToolParam<'propose_agreement'>>> = {
  amount: 'amount_yuan',
  repay: 'repay_yuan',
  price: 'price_yuan',
  unitPrice: 'unit_price_yuan',
  due: 'due_time',
  commodity: 'commodity',
  quantity: 'quantity',
  task: 'task',
  wage: 'daily_wage_yuan',
  occupation: 'occupation',
  leaveAt: 'leave_at',
  workUntil: 'work_until',
  payEvery: 'every_days',
  everyDays: 'every_days',
  start: 'start_time',
  until: 'until_time',
  count: 'times',
  plan: 'plan',
  at: 'at_time',
  what: 'what',
  collateral: 'collateral_item',
  collateralQuantity: 'collateral_quantity',
  property: 'property_id',
  place: 'place_id',
};

/**
 * An offer is made to somebody: to their face, or by private message, with the same reach, wakes
 * and waiting as anything else one person says to another. Whoever cannot be told is not asked.
 */
export function execProposeAgreement(
  input: ToolInput<'propose_agreement'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { args, state } = input;
  const several = args.template === 'joint';
  const people: Person[] = [];
  for (const ref of several ? args.to_person.split(/[,，、]/u) : [args.to_person]) {
    if (several && ref.trim() === '') continue;
    const to = resolveResident(state, ref, { manifest: input.manifest });
    if (!to.ok) return to.err;
    people.push(to);
  }
  // Everybody is told or nobody is asked.
  for (const to of people) {
    if (state.nearby !== undefined && isHere(input, to.id)) continue;
    try {
      assertDirectMessageReachable(state, input.actorId, to.id);
    } catch (error) {
      if (!(error instanceof ToolRefusal)) throw error;
      const { message, next } = explainRefusal(error.refused, dayLengthOfState(state));
      const who = several ? `${to.name}（${to.id}）：` : '';
      return aiErr(error.reason, `${who}${message}约定没有提出。`, next ?? '先见到对方再提。');
    }
  }
  const [first] = people;
  if (first === undefined)
    return aiErr('missing-argument', '没写跟谁签。', '在 to_person 写上要签字的人。');
  const offered = several ? offerToSeveral(input, call, people) : offerTo(input, call, first);
  if (!offered.ok) return offered;
  const { proposed, already } = (offered.data ?? {}) as {
    readonly proposed?: string;
    readonly already?: string;
  };
  if (already !== undefined) return offered;
  const said = `${args.text}（我正式提了约定${proposed === undefined ? '' : ` ${proposed}`}，等你答复）`;
  // Together when all are here, else each on their own.
  const together = state.nearby !== undefined && people.every(({ id }) => isHere(input, id));
  const tellings = together ? [people.map(({ id }) => id).join('、')] : people.map(({ id }) => id);
  return {
    ...offered,
    effects: [
      ...(offered.effects ?? []),
      ...tellings.map((to_person) => {
        const told = talk({ ...input, args: { text: said, to_person } }, call);
        const { note } = ((told.ok ? told.data : undefined) ?? {}) as { readonly note?: string };
        return told.ok
          ? `${(told.effects ?? []).join('；')}：「${said}」${note === undefined ? '' : `。${note}`}`
          : `这份约定已经记下，但话没有带到：${told.message}`;
      }),
    ],
  };
}

type Person = { readonly id: string; readonly name: string };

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
    const to = resolveResident(input.state, row.to_person, { manifest: input.manifest });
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
    ...(args.counter_ref_id === undefined ? {} : { counter: args.counter_ref_id }),
  });
  const { terms } = (result.data ?? {}) as { readonly terms?: string };
  return wrapResult(
    result,
    `已向 ${people.map(({ name }) => name).join('、')} 提出一起签的约定，全部签了才生效${args.counter_ref_id === undefined ? '' : `；${args.counter_ref_id} 作废，之前的签名不算数`}${terms === undefined ? '' : `。${terms}`}`,
  );
}

function offerTo(
  input: ToolInput<'propose_agreement'>,
  call: AiNativeCallFn,
  to: { readonly id: string; readonly name: string },
): AiToolResult {
  const { args } = input;
  switch (args.template) {
    case 'rent':
      return offerToRent(input, call, to);
    case 'service':
      return wrapResult(
        featureCall(call, 'service.order', {
          offerId: args.service_offer_id,
          note: args.text,
          // An offer is priced per unit or per hour; the town reads the one its terms use.
          ...(args.quantity === undefined ? {} : { quantity: args.quantity, hours: args.quantity }),
        }),
        `向 ${to.name} 预订服务 ${args.service_offer_id}`,
      );
    default:
      return proposeFromTemplate(input, call, to);
  }
}

function proposeFromTemplate(
  input: ToolInput<'propose_agreement'>,
  call: AiNativeCallFn,
  to: { readonly id: string; readonly name: string },
): AiToolResult {
  const { args } = input;
  const template = input.manifest.townDefinition?.gen2?.agreements?.templates.find(
    (entry) => entry.id === args.template,
  );
  if (template === undefined)
    return aiErr(
      'agreement-template-not-here',
      `本镇没有「${args.template}」这种约定。`,
      '换一个 template，或用 template="promise" 把约定写成一句承诺。',
    );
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
  const given: AgreementArgs = place === undefined ? args : { ...args, place_id: place.id };
  const values = Object.fromEntries(
    template.parameters.flatMap(({ name }) => {
      const value = given[TEMPLATE_VALUE_ARGUMENTS[name]!];
      return value === undefined ? [] : [[name, value]];
    }),
  );
  const result = call('agreements.propose', {
    to: [to.id],
    template: template.id,
    // The town reads a store manager's appointment from the words both sides agree to.
    text: args.is_manager === true ? `${args.text}（任店长，代管日常经营）` : args.text,
    values,
    ...(args.my_side === undefined ? {} : { side: args.my_side }),
    ...firms,
    ...(args.expires_time === undefined ? {} : { expires: args.expires_time }),
    ...(args.counter_ref_id === undefined ? {} : { counter: args.counter_ref_id }),
  });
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

/** Asks the holder of a place or property for the right to use it over a period, for a price. */
function offerToRent(
  input: ToolInput<'propose_agreement'>,
  call: AiNativeCallFn,
  to: { readonly id: string; readonly name: string },
): AiToolResult {
  const { args } = input;
  if ((args.property_id === undefined) === (args.place_id === undefined))
    return aiErr(
      'missing-argument',
      '租房产填 property_id，租场所填 place_id，只填其中一个。',
      '房产见 query_table(topic="property")，场所见 query_table(topic="places")。',
    );
  const place = args.place_id === undefined ? undefined : resolvePlace(input.state, args.place_id);
  if (place !== undefined && !place.ok) return place.err;
  const dayMs = input.policies.calendar?.dayLengthMs ?? dayLengthOfState(input.state);
  const now = input.state.world.clock.now;
  const from = readTime(args.start_time, now, dayMs);
  const until = readTime(args.until_time, now, dayMs);
  if (from === undefined || until === undefined || until <= from)
    return aiErr(
      'invalid-argument',
      `租期「${args.start_time}」到「${args.until_time}」读不懂，或结束不晚于开始。`,
      '例如 start_time="明天 08:00", until_time="第 30 天 08:00"。',
    );
  return wrapResult(
    featureCall(call, 'service.order', {
      counterpartyId: to.id,
      note: args.text,
      effect: {
        kind: 'use-right',
        asset:
          place === undefined
            ? { kind: 'property', id: args.property_id }
            : { kind: 'space', id: place.id },
        from,
        to: until,
        ...(args.quantity === undefined ? {} : { capacityUnits: args.quantity }),
      },
      price: args.price_yuan,
    }),
    `向 ${to.name} 提出租用 ${place === undefined ? args.property_id : placeNameOf(input.state, place.id)}${args.quantity === undefined ? '（整处，租期内别人租不了）' : `的 ${args.quantity} 张床`}，租金共 ${args.price_yuan} 元`,
  );
}

export function execRespondAgreement(
  input: ToolInput<'respond_agreement'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { ref_id: ref, answer, due_time: due, to_person: toRef } = input.args;
  const order = input.state.world.residentCommerce?.orders[ref];
  if (order !== undefined) {
    if (answer !== 'confirm' && answer !== 'accept' && answer !== 'complete')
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
  switch (answer) {
    case 'accept': {
      const result = call('agreements.respond', { ref, answer });
      if (!result.ok) return wrapResult(result);
      const effects = input.hooks.onAgreementAccepted({
        actorId: input.actorId,
        agreementId: ref,
        requestId: input.requestId,
      });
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
      return { ok: true, data, effects: [`接受约定 ${ref}`, ...effects, ...later] };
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
    case 'start':
    case 'complete':
    case 'dispute':
      return workOnServiceOrder(input, call, answer);
  }
}

/** The receipt of an obligation performed: what it moved, in words. */
function performance(result: ReturnType<AiNativeCallFn>, summary: string): AiToolResult {
  if (!result.ok) return wrapResult(result);
  const { did, ...data } = (result.data ?? {}) as { readonly did?: string };
  return { ok: true, data, effects: [did === undefined ? summary : `${summary}：${did}`] };
}

/** `start`, `complete` and `dispute` belong to service orders; anything else is pointed right. */
function workOnServiceOrder(
  input: ToolInput<'respond_agreement'>,
  call: AiNativeCallFn,
  answer: 'start' | 'complete' | 'dispute',
): AiToolResult {
  const ref = input.args.ref_id;
  const ob = input.state.agreements?.obligations[ref];
  if (ob !== undefined) {
    const isCreditor = ob.creditorId === input.actorId;
    const isDebtor = ob.debtorId === input.actorId;
    if (ob.content.kind === 'deed') {
      if (answer === 'complete' && isCreditor) {
        return performance(
          call('obligations.release', { ref, act: 'confirm' }),
          `确认对方已完成 ${ref}`,
        );
      }
      if (answer === 'dispute') {
        return aiErr(
          'agreement-dispute-uses-case',
          `「${ref}」是私人约定行为义务（「${ob.content.text}」），有争议要去法院起诉。`,
          `请调用 court_case(action="file", against="${ref}", text="<争议事实与诉求>") 立案处理。`,
        );
      }
      const payNote =
        ob.priceCents === undefined ? '' : `确认时 ${centsToYuan(ob.priceCents)} 元当场付。`;
      return aiErr(
        'agreement-deed-requires-creditor-confirm',
        `「${ref}」是私人约定 ${ob.source.id} 的行为义务（「${ob.content.text}」），不是服务订单，不能用 answer="${answer}"。`,
        isDebtor
          ? `你作为承诺人完成约定事项后，请用 speak_or_post 通知对方（${ob.creditorId}）调用 respond_agreement(ref_id="${ref}", answer="confirm") 确认完工。${payNote}`
          : isCreditor
            ? `你作为对方验收人，若对方（${ob.debtorId}）已完成事项，请调用 respond_agreement(ref_id="${ref}", answer="confirm") 确认完工。${payNote}`
            : `该行为义务仅由约定双方（${ob.debtorId} / ${ob.creditorId}）协同履行与确认。`,
      );
    }
    if (answer === 'dispute') {
      return aiErr(
        'agreement-dispute-uses-case',
        `「${ref}」是私人约定债务义务，有争议要去法院起诉。`,
        `请调用 court_case(action="file", against="${ref}", text="<争议事实与诉求>") 立案处理。`,
      );
    }
    return aiErr(
      'agreement-obligation-uses-pay-or-confirm',
      `「${ref}」是私人约定 ${ob.source.id} 的${ob.content.kind === 'money' ? '金钱' : '货物/工资'}义务，不是服务订单。`,
      isDebtor
        ? `请调用 respond_agreement(ref_id="${ref}", answer="pay") 主动履约支付。`
        : `请等待到期自动结算，或用 speak_or_post 提醒对方（${ob.debtorId}）调用 respond_agreement(ref_id="${ref}", answer="pay")；若逾期未付可调用 court_case(action="file", against="${ref}", text="逾期未付")。`,
    );
  }
  const ag = input.state.agreements?.agreements[ref];
  if (ag !== undefined) {
    const openObs = Object.values(input.state.agreements?.obligations ?? {})
      .filter((o) => o.source.id === ag.id && o.status === 'open')
      .sort((a, b) => a.id.localeCompare(b.id, 'en'));
    const summary = openObs
      .map((o) =>
        o.content.kind === 'deed'
          ? `${o.id}（行为义务：${o.content.text}，做完由 ${o.creditorId} 用 answer="confirm" 确认）`
          : o.content.kind === 'money'
            ? `${o.id}（金钱义务：${o.debtorId} 到期自动支付）`
            : `${o.id}（${o.content.kind} 义务）`,
      )
      .join('；');
    return aiErr(
      'agreement-ref-is-not-service-order',
      `「${ref}」是私人约定（状态：${ag.status}），不是服务订单，请针对其中的义务编号操作。`,
      openObs.length > 0 ? `当前待履约义务：${summary}。` : '当前该约定下没有待履约的义务。',
    );
  }
  return wrapResult(
    featureCall(call, `service.${answer}`, { orderId: ref }),
    `服务订单 ${ref}：${{ start: '开始', complete: '完成', dispute: '提出争议' }[answer]}`,
  );
}
