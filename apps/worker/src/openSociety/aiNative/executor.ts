/**
 * Executor for the 13 remote AI-Native capabilities (`ai.<toolName>`).
 *
 * Every action delegates directly to the town's canonical capability pipeline (`dispatch`) or, for
 * Circuit A (`business.set_policy`) and Circuit B (`property.build`), to the injected Line 1
 * domain handlers (`onSetEnterprisePolicy`, `onTurnkeyBuild`).
 *
 * Rules:
 * - Zero handles, zero `expectedRevision`, zero `offerRevision` required from the model.
 * - All money arguments arrive in Yuan and are converted consistently at this boundary.
 * - All errors return `AiToolErr` with actionable `next` examples and ZERO legacy CLI/handle terms.
 */
import type { OpenToolRequest, OpenToolResult } from '@aivilization/agent-runtime';
import type { WorldCommandPolicies } from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { runAiQuery } from './queryViews';
import {
  aiErr,
  aiOk,
  centsToYuan,
  dayLengthOfState,
  enrichRefusal,
  parseTownTime,
  placeNameOf,
  residentNameOf,
  resolveEnterprise,
  resolvePlace,
  resolveResident,
  yuanToCents,
  type AiToolResult,
} from './selfHeal';

export type AiNativeDispatchFn = (request: OpenToolRequest) => OpenToolResult;

export type AiNativeHooks = {
  /** Circuit A: enterprise declarative operating policy update (`business.set_policy`). */
  readonly onSetEnterprisePolicy?: (input: {
    readonly state: OpenSocietyState;
    readonly actorId: string;
    readonly enterpriseId: string;
    readonly rawPolicy: Readonly<Record<string, unknown>>;
    readonly requestId: string;
  }) => AiToolResult;
  /** Circuit B: Victoria-3 turnkey construction start (`property.build`). */
  readonly onTurnkeyBuild?: (input: {
    readonly state: OpenSocietyState;
    readonly actorId: string;
    readonly parcelId: string;
    readonly areaSqm?: number;
    readonly spec?: string;
    readonly use?: string;
    readonly maxBudgetCents: number;
    readonly requestId: string;
  }) => AiToolResult;
};

export type ExecuteAiNativeInput = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly capability: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly requestId: string;
  readonly dispatch: AiNativeDispatchFn;
  readonly hooks?: AiNativeHooks;
};

const str = (args: Readonly<Record<string, unknown>>, key: string): string | undefined => {
  const v = args[key];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
};

const num = (args: Readonly<Record<string, unknown>>, key: string): number | undefined => {
  const v = args[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
};

const obj = (
  args: Readonly<Record<string, unknown>>,
  key: string,
): Readonly<Record<string, unknown>> | undefined => {
  const v = args[key];
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as Readonly<Record<string, unknown>>)
    : undefined;
};

/** Deterministic, `validInformationId`-safe child request ID (<= 96 chars). */
export function childRequestId(parentRequestId: string, index: number): string {
  const suffix = `:a${index}`;
  if (parentRequestId.length + suffix.length <= 96) return `${parentRequestId}${suffix}`;
  return `${parentRequestId.slice(0, 96 - suffix.length)}${suffix}`;
}

function makeDispatcher(parentRequestId: string, dispatch: AiNativeDispatchFn) {
  let seq = 0;
  return (name: string, args: Readonly<Record<string, unknown>>): OpenToolResult => {
    seq += 1;
    return dispatch({
      requestId: childRequestId(parentRequestId, seq),
      name,
      arguments: args,
    });
  };
}

function featureCall(
  call: (name: string, args: Readonly<Record<string, unknown>>) => OpenToolResult,
  operation: string,
  payload: Readonly<Record<string, unknown>>,
): OpenToolResult {
  return call('feature.invoke', { operation, payload: JSON.stringify(payload) });
}

function wrapResult(
  tool: string,
  result: OpenToolResult,
  effectLine?: string,
  nextHint?: string,
): AiToolResult {
  if (result.ok) {
    return aiOk(tool, result.data ?? null, effectLine === undefined ? undefined : [effectLine]);
  }
  return enrichRefusal(tool, result.error ?? 'refused', result.data, {
    ...(nextHint === undefined ? {} : { nextHint }),
  });
}

/** Main entrypoint for all 13 `ai.<toolName>` remote capabilities. */
export function executeAiNativeTool(input: ExecuteAiNativeInput): AiToolResult {
  const { capability, args, requestId, dispatch } = input;
  const call = makeDispatcher(requestId, dispatch);

  switch (capability) {
    case 'ai.query':
      return runAiQuery({
        state: input.state,
        manifest: input.manifest,
        policies: input.policies,
        actorId: input.actorId,
        args,
      });
    case 'ai.go':
      return execGo(input, call);
    case 'ai.live':
      return execLive(input, call);
    case 'ai.habit':
      return execHabit(input, call);
    case 'ai.say':
      return execSay(input, call);
    case 'ai.pay':
      return execPay(input, call);
    case 'ai.trade':
      return execTrade(input, call);
    case 'ai.propose':
      return execPropose(input, call);
    case 'ai.respond':
      return execRespond(input, call);
    case 'ai.business':
      return execBusiness(input, call);
    case 'ai.property':
      return execProperty(input, call);
    case 'ai.bank':
      return execBank(input, call);
    case 'ai.gov':
      return execGov(input, call);
    default:
      return aiErr(
        'unknown-ai-tool',
        `未知的 AI-Native 工具「${capability}」。`,
        '请使用 13 个远端工具之一：ai.query/go/live/habit/say/pay/trade/propose/respond/business/property/bank/gov。',
      );
  }
}

/* -------------------------------------------------------------------------- */
/* ai.go                                                                      */
/* -------------------------------------------------------------------------- */

function execGo(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const toRaw = str(input.args, 'to');
  if (toRaw === undefined) {
    return aiErr(
      'missing-destination',
      '缺少目的地参数 to。',
      '先调用 query({topic:"places"}) 查看地点，再调用 go({to:"<地点ID或居民ID>"})。',
    );
  }
  let targetPlaceId: string | undefined;
  const placeMatch = resolvePlace(input.state, toRaw);
  if (placeMatch.ok) {
    targetPlaceId = placeMatch.id;
  } else {
    const personMatch = resolveResident(input.state, toRaw, { excludeDeceased: true });
    if (personMatch.ok) {
      targetPlaceId = input.state.world.agents[personMatch.id]?.locationId ?? undefined;
      if (targetPlaceId === undefined) {
        return aiErr(
          'person-location-unknown',
          `居民「${personMatch.name}」当前位置未知。`,
          '调用 query({topic:"people"}) 确认对方所在位置。',
        );
      }
    } else if (placeMatch.err.error === 'ambiguous-place') {
      return placeMatch.err;
    } else if (personMatch.err.error === 'ambiguous-resident') {
      return personMatch.err;
    } else {
      return aiErr(
        'destination-not-found',
        `找不到名为「${toRaw}」的地点或居民。`,
        '调用 query({topic:"places"}) 或 query({topic:"people"}) 查看有效 ID。',
      );
    }
  }

  const how = str(input.args, 'how') ?? 'auto';
  const maxFareYuan = num(input.args, 'maxFareYuan');
  if (input.state.body !== undefined) {
    const dayMs = input.policies.calendar?.dayLengthMs ?? dayLengthOfState(input.state);
    const travel = how === 'auto' ? 'auto' : how;
    const leg: Record<string, unknown> = { kind: 'go', to: targetPlaceId, travel };
    if (maxFareYuan !== undefined) leg.maxFare = maxFareYuan;
    const res = call('body.plan', {
      note: `前往 ${placeNameOf(input.state, targetPlaceId)}`,
      validUntil: input.state.world.clock.now + dayMs,
      legs: [leg],
      replace: true,
    });
    return wrapResult('go', res, `出发前往 ${placeNameOf(input.state, targetPlaceId)}（${how}）`);
  }
  const res = call('world.move', { destinationId: targetPlaceId });
  return wrapResult('go', res, `前往 ${placeNameOf(input.state, targetPlaceId)}`);
}

/* -------------------------------------------------------------------------- */
/* ai.live                                                                    */
/* -------------------------------------------------------------------------- */

function execLive(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const act = str(input.args, 'act');
  const target = str(input.args, 'target');
  const quantity = num(input.args, 'quantity');
  const place = str(input.args, 'place');
  const note = str(input.args, 'note');
  if (act === undefined) {
    return aiErr(
      'missing-act',
      '缺少 act 参数。',
      '例如 live({act:"eat", target:"大米", quantity:1})。',
    );
  }

  switch (act) {
    case 'eat':
      return wrapResult(
        'live',
        call('world.eat', {
          ...(target === undefined ? {} : { commodity: target }),
          ...(quantity === undefined ? {} : { quantity }),
        }),
      );
    case 'consume':
      return wrapResult(
        'live',
        call('world.consume', {
          ...(target === undefined ? {} : { commodity: target }),
          ...(quantity === undefined ? {} : { quantity }),
        }),
      );
    case 'sleep':
      return wrapResult(
        'live',
        call('world.sleep', { ...(quantity === undefined ? {} : { hours: quantity }) }),
      );
    case 'wake':
      return wrapResult('live', call('world.stop_rest', {}));
    case 'doctor':
      return wrapResult('live', call('world.doctor', {}));
    case 'study':
      return wrapResult(
        'live',
        call('world.study', {
          ...(target === undefined ? {} : { subject: target }),
          ...(quantity === undefined ? {} : { hours: quantity }),
        }),
      );
    case 'exam':
      return wrapResult(
        'live',
        call('world.apply_exam', { ...(target === undefined ? {} : { level: target }) }),
      );
    case 'work':
      return wrapResult(
        'live',
        call('world.work', {
          ...(target === undefined ? {} : { occupationName: target }),
          ...(quantity === undefined ? {} : { hours: quantity }),
        }),
      );
    case 'stop':
      return wrapResult(
        'live',
        call(input.state.body !== undefined ? 'body.stop' : 'world.stop_work', {}),
      );
    case 'play':
      return wrapResult(
        'live',
        featureCall(
          call,
          note === 'leave' ? 'activity.leave' : note === 'open' ? 'activity.open' : 'activity.join',
          { ...(target === undefined ? {} : { activityId: target }) },
        ),
      );
    case 'repair':
      return wrapResult(
        'live',
        call('materials.repair', {
          ...(target === undefined ? {} : { batchId: target }),
          ...(quantity === undefined ? {} : { quantity }),
        }),
      );
    case 'outwork_depart':
      return wrapResult(
        'live',
        call('world.outwork', {
          action: 'depart',
          ...(target === undefined ? {} : { destinationId: target }),
          ...(quantity === undefined ? {} : { stayDays: quantity }),
        }),
      );
    case 'outwork_leave':
      return wrapResult('live', call('world.outwork', { action: 'leave' }));
    case 'outwork_return':
      return wrapResult('live', call('world.outwork', { action: 'return' }));
    case 'outwork_stay':
      return wrapResult(
        'live',
        call('world.outwork', {
          action: 'stay',
          ...(quantity === undefined ? {} : { stayDays: quantity }),
        }),
      );
    case 'home_move':
      return wrapResult(
        'live',
        call('housing.occupancy', {
          ...(target === undefined ? {} : { residenceId: target }),
          ...(place === undefined ? {} : { locationId: place }),
        }),
      );
    case 'home_leave':
      return wrapResult(
        'live',
        call('housing.leave', { ...(target === undefined ? {} : { residenceId: target }) }),
      );
    case 'utility_connect':
      return wrapResult(
        'live',
        featureCall(call, 'utility.connect', {
          ...(target === undefined ? {} : { accountId: target }),
          ...(note === undefined ? {} : { billing: note }),
        }),
      );
    case 'migrate':
      if (note === 'return') {
        return wrapResult(
          'live',
          featureCall(call, 'migrate.return', {
            cashCents: yuanToCents(quantity ?? 0, { allowZero: true }) ?? 0,
          }),
        );
      }
      return wrapResult(
        'live',
        featureCall(call, 'migrate.depart', {
          ...(target === undefined ? {} : { toTown: target }),
          mode: note === 'settle' ? 'settle' : 'sojourn',
          cashCents: yuanToCents(quantity ?? 0, { allowZero: true }) ?? 0,
        }),
      );
    case 'naturalize':
      return wrapResult(
        'live',
        featureCall(call, 'naturalization.claim', {
          ...(target === undefined ? {} : { townId: target }),
        }),
      );
    default:
      return aiErr(
        'invalid-live-act',
        `不支持的日常动作「${act}」。`,
        '请使用 eat/consume/sleep/wake/doctor/study/exam/work/stop/play/repair/outwork_*/home_*/utility_connect/migrate/naturalize。',
      );
  }
}

/* -------------------------------------------------------------------------- */
/* ai.habit (declarative upsert, zero expectedRevision)                       */
/* -------------------------------------------------------------------------- */

function execHabit(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const action = str(input.args, 'action');
  const kind = str(input.args, 'kind');
  const target = str(input.args, 'target');
  const at = str(input.args, 'at');
  const until = str(input.args, 'until');
  const below = num(input.args, 'below');
  const maxPriceYuan = num(input.args, 'maxPriceYuan');
  if (action === undefined) {
    return aiErr(
      'missing-action',
      '缺少 action 参数。',
      '例如 habit({action:"set", kind:"eat", target:"大米", below:40})。',
    );
  }

  const routines = input.state.residents[input.actorId]?.routines ?? [];
  if (action === 'set') {
    if (kind === undefined) {
      return aiErr(
        'missing-habit-kind',
        '设置习惯必须提供 kind（sleep/eat/commute-work/buy）。',
        '例如 habit({action:"set", kind:"sleep", at:"22:30", until:"06:30"})。',
      );
    }
    const existing = routines.find(
      (r) =>
        r.status !== 'cancelled' &&
        r.spec.kind === kind &&
        (target === undefined ||
          (r.spec.kind === 'buy' && r.spec.commodity === target) ||
          (r.spec.kind === 'eat' && r.spec.foods.some((f) => f.commodity === target)) ||
          r.id === target),
    );
    const payload: Record<string, unknown> = {
      kind,
      ...(existing === undefined ? {} : { id: existing.id, expectedRevision: existing.revision }),
      ...(at === undefined ? {} : { at }),
      ...(until === undefined ? {} : { until }),
      ...(below === undefined ? {} : { below }),
      ...(maxPriceYuan === undefined ? {} : { maxPrice: maxPriceYuan }),
      ...(target === undefined
        ? {}
        : kind === 'buy'
          ? { commodity: target }
          : kind === 'eat'
            ? { foods: [{ commodity: target, quantity: 1 }] }
            : kind === 'commute-work'
              ? { placeId: target }
              : {}),
    };
    const res = call(
      input.manifest.enabledG2Features?.includes('habit-v2') ? 'habits.set' : 'routines.set',
      payload,
    );
    return wrapResult('habit', res, `${existing === undefined ? '新增' : '更新'}习惯 ${kind}`);
  }

  if (target === undefined) {
    return aiErr(
      'missing-habit-id',
      `${action} 需要提供习惯 ID。`,
      '先查看当前习惯列表，再传入 target:"<habitId>"。',
    );
  }
  const existing = routines.find((r) => r.id === target);
  const revArgs = existing === undefined ? {} : { expectedRevision: existing.revision };
  const cap = `routines.${action}`;
  const res = call(cap, { id: target, ...revArgs });
  return wrapResult('habit', res, `习惯 ${target} 已执行 ${action}`);
}

/* -------------------------------------------------------------------------- */
/* ai.say                                                                     */
/* -------------------------------------------------------------------------- */

function execSay(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const text = str(input.args, 'text');
  const to = str(input.args, 'to');
  const title = str(input.args, 'title');
  const replyTo = str(input.args, 'replyTo');
  const kind = str(input.args, 'kind') ?? 'talk';
  if (text === undefined) {
    return aiErr(
      'missing-text',
      '发言内容 text 不能为空。',
      '请提供 text 参数，例如 say({to:"here", text:"大家好"})。',
    );
  }

  switch (kind) {
    case 'talk': {
      if (to === undefined || to === 'here') {
        return wrapResult('say', call('nearby.speak', { content: text }), '当面发言');
      }
      if (to.startsWith('group:')) {
        return wrapResult(
          'say',
          call('groups.send', {
            groupId: to.slice(6),
            content: text,
            ...(replyTo === undefined ? {} : { replyTo }),
          }),
          '群聊发言',
        );
      }
      if (to.startsWith('board:')) {
        return wrapResult(
          'say',
          call('files.create', {
            spaceId: to.slice(6),
            title: title ?? text.slice(0, 30),
            content: text,
          }),
          '发布帖子',
        );
      }
      const recipients = to
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const resolvedIds: string[] = [];
      for (const r of recipients) {
        const match = resolveResident(input.state, r, { excludeDeceased: true });
        if (!match.ok) return match.err;
        resolvedIds.push(match.id);
      }
      if (resolvedIds.length === 1) {
        const rid = resolvedIds[0]!;
        const meLoc = input.state.world.agents[input.actorId]?.locationId;
        const themLoc = input.state.world.agents[rid]?.locationId;
        if (meLoc !== undefined && meLoc === themLoc && input.state.nearby !== undefined) {
          return wrapResult(
            'say',
            call('nearby.speak', { content: text, recipientIds: [rid] }),
            `对 ${residentNameOf(input.state, rid)} 说`,
          );
        }
        return wrapResult(
          'say',
          call('messages.send', {
            recipientId: rid,
            content: text,
            ...(replyTo === undefined ? {} : { replyTo }),
          }),
          `私信 ${residentNameOf(input.state, rid)}`,
        );
      }
      return wrapResult(
        'say',
        call('nearby.speak', { content: text, recipientIds: resolvedIds }),
        '当面发言',
      );
    }
    case 'post': {
      const spaceId = to?.startsWith('board:') ? to.slice(6) : (to ?? 'plaza');
      return wrapResult(
        'say',
        call('files.create', { spaceId, title: title ?? text.slice(0, 30), content: text }),
        `发帖至 ${spaceId}`,
      );
    }
    case 'post_update':
      return wrapResult(
        'say',
        call('files.update', {
          id: replyTo ?? to,
          content: text,
          ...(title === undefined ? {} : { title }),
        }),
      );
    case 'post_delete':
      return wrapResult('say', call('files.delete', { id: replyTo ?? to }));
    case 'notice':
      return wrapResult(
        'say',
        call('notice.post', { content: text, ...(title === undefined ? {} : { title }) }),
      );
    case 'notice_withdraw':
      return wrapResult('say', call('notice.withdraw', { id: replyTo ?? to }));
    case 'review':
      return wrapResult('say', call('reviews.attach', { targetId: replyTo ?? to, content: text }));
    case 'group_create':
      return wrapResult('say', call('groups.create', { title: title ?? text.slice(0, 24) }));
    case 'group_invite': {
      const target = to === undefined ? undefined : resolveResident(input.state, to);
      if (target !== undefined && !target.ok) return target.err;
      return wrapResult(
        'say',
        call('groups.invite', { groupId: replyTo, recipientId: target?.id ?? to }),
      );
    }
    case 'contact_exchange': {
      const target = to === undefined ? undefined : resolveResident(input.state, to);
      if (target !== undefined && !target.ok) return target.err;
      return wrapResult('say', call('contacts.exchange', { targetId: target?.id ?? to }));
    }
    default:
      return aiErr(
        'invalid-say-kind',
        `不支持的沟通类型「${kind}」。`,
        '请使用 talk/post/post_update/post_delete/notice/notice_withdraw/review/group_create/group_invite/contact_exchange。',
      );
  }
}

/* -------------------------------------------------------------------------- */
/* ai.pay (anti-double-debit guard)                                           */
/* -------------------------------------------------------------------------- */

function execPay(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const toRaw = str(input.args, 'to');
  const amountYuan = num(input.args, 'amountYuan');
  const commodity = str(input.args, 'commodity');
  const quantity = num(input.args, 'quantity');
  const purpose = str(input.args, 'purpose');

  if (toRaw === undefined) {
    return aiErr(
      'missing-payee',
      '缺少收款方参数 to。',
      '例如 pay({to:"<居民ID或企业ID>", amountYuan:50, purpose:"gift"})。',
    );
  }

  // Resolve payee (public, enterprise:<id>, or resident).
  let payeeId = toRaw;
  let payeeLabel = toRaw;
  if (toRaw === 'public') {
    payeeId = 'public';
    payeeLabel = '镇公共账户';
  } else if (toRaw.startsWith('enterprise:')) {
    const ent = resolveEnterprise(input.state, toRaw);
    if (!ent.ok) return ent.err;
    payeeId = `enterprise:${ent.id}`;
    payeeLabel = ent.name;
  } else {
    const res = resolveResident(input.state, toRaw);
    if (res.ok) {
      payeeId = res.id;
      payeeLabel = res.name;
    } else {
      const ent = resolveEnterprise(input.state, toRaw);
      if (!ent.ok) return res.err;
      payeeId = `enterprise:${ent.id}`;
      payeeLabel = ent.name;
    }
  }

  // Pure goods handover in person.
  if (commodity !== undefined && quantity !== undefined && amountYuan === undefined) {
    const res = call('world.give', { targetId: payeeId, commodity, quantity });
    return wrapResult('pay', res, `交付 ${commodity} ×${quantity} → ${payeeLabel}`);
  }

  const cents = yuanToCents(amountYuan);
  if (cents === undefined) {
    return aiErr(
      'invalid-amount',
      '金额 amountYuan 必须是大于 0 的数字（单位：元）。',
      '例如 pay({to:"' + payeeId + '", amountYuan:20})。',
    );
  }

  // Anti-double-debit guard: check open/already-settled matching obligation at this instant.
  if (
    input.state.agreements !== undefined &&
    !payeeId.startsWith('enterprise:') &&
    payeeId !== 'public'
  ) {
    const openMatch = Object.values(input.state.agreements.obligations).filter(
      (o) =>
        o.status === 'open' &&
        o.debtorId === input.actorId &&
        o.creditorId === payeeId &&
        o.content.kind === 'money' &&
        o.content.amountCents === cents,
    );
    if (openMatch.length === 1) {
      const res = call('obligations.settle', { ref: openMatch[0]!.id });
      return wrapResult(
        'pay',
        res,
        `结清债务 ${openMatch[0]!.id}：${amountYuan} 元 → ${payeeLabel}`,
      );
    }
    const alreadySettled = Object.values(input.state.agreements.obligations).find(
      (o) =>
        o.status === 'fulfilled' &&
        o.closedAt === input.state.world.clock.now &&
        o.debtorId === input.actorId &&
        o.creditorId === payeeId &&
        o.content.kind === 'money' &&
        o.content.amountCents === cents,
    );
    if (alreadySettled !== undefined) {
      return aiOk('pay', { alreadySettled: true, obligationId: alreadySettled.id, amountYuan }, [
        `该笔债务 ${alreadySettled.id}（${amountYuan} 元）已在当前时刻自动结清，未重复扣款。`,
      ]);
    }
  }

  const res = call('payments.transfer', {
    targetId: payeeId,
    amount: amountYuan,
    ...(purpose === undefined ? {} : { memo: purpose }),
  });
  return wrapResult('pay', res, `实付 ${amountYuan} 元 → ${payeeLabel}`);
}

/* -------------------------------------------------------------------------- */
/* ai.trade (zero handles, zero offerRevision)                                */
/* -------------------------------------------------------------------------- */

function execTrade(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const act = str(input.args, 'act');
  const item = str(input.args, 'item');
  const quantity = num(input.args, 'quantity') ?? 1;
  const priceYuan = num(input.args, 'priceYuan');
  const place = str(input.args, 'place');
  const asEnterpriseId = str(input.args, 'asEnterpriseId');
  const note = str(input.args, 'note');
  if (act === undefined) {
    return aiErr(
      'missing-act',
      '缺少 trade.act 参数。',
      '例如 trade({act:"buy", item:"大米", quantity:2})。',
    );
  }

  const offers = input.state.world.residentCommerce?.offers ?? {};
  switch (act) {
    case 'buy': {
      if (item === undefined) {
        return aiErr(
          'missing-item',
          '购买必须指定商品名称或挂单 ID（item）。',
          '先调用 query({topic:"market"}) 查看可购商品。',
        );
      }
      const candidates = Object.values(offers)
        .filter((o) => {
          if (!o.active) return false;
          if (o.id === item) return true;
          if (o.commodity !== item && !o.commodity.includes(item)) return false;
          if (place !== undefined) {
            const p = resolvePlace(input.state, place);
            if (p.ok && o.placeId !== p.id) return false;
          }
          return true;
        })
        .sort((a, b) => a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en'));

      if (candidates.length === 0) {
        return aiErr(
          'offer-not-found',
          `当前市场没有找到「${item}」的在售挂单或柜台。`,
          `调用 query({topic:"market", target:"${item}"}) 查看全渠道报价（含网购与外地口岸）。`,
        );
      }
      const best = candidates[0]!;
      const capCents = priceYuan === undefined ? undefined : yuanToCents(priceYuan);
      if (capCents !== undefined && best.unitPrice > capCents) {
        return aiErr(
          'price-above-cap',
          `${placeNameOf(input.state, best.placeId)} ${best.commodity}现价 ${centsToYuan(best.unitPrice)} 元/份，高于你给的 priceYuan=${priceYuan} 元。`,
          `若接受现价可重调 trade({act:"buy", item:"${best.id}", quantity:${quantity}, priceYuan:${centsToYuan(best.unitPrice)}})，或改选下方候选渠道。`,
          {
            candidates: candidates.slice(0, 8).map((o) => ({
              id: o.id,
              name: `${o.commodity} @ ${placeNameOf(input.state, o.placeId)}`,
              kind: o.counter === true ? 'counter' : 'secondhand',
              detail: `${centsToYuan(o.unitPrice)} 元/份 · 剩 ${o.counter === true ? (o.shelf ?? 0) : o.maxQuantity} 份`,
            })),
          },
        );
      }
      const res = call('orders.buy-now', {
        offerId: best.id,
        offerRevision: best.revision,
        quantity,
        ...(asEnterpriseId === undefined
          ? {}
          : { buyerAccount: { kind: 'enterprise', id: asEnterpriseId } }),
      });
      return wrapResult(
        'trade',
        res,
        `购买 ${best.commodity} ×${quantity}（单价 ${centsToYuan(best.unitPrice)} 元）`,
      );
    }
    case 'sell': {
      if (item === undefined || priceYuan === undefined) {
        return aiErr(
          'missing-sell-args',
          '上架出售必须指定 item 与 priceYuan。',
          '例如 trade({act:"sell", item:"大米", quantity:10, priceYuan:6.5})。',
        );
      }
      return wrapResult(
        'trade',
        call('offers.publish', {
          commodity: item,
          quantity,
          unitPrice: priceYuan,
          ...(place === undefined ? {} : { placeId: place }),
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
          ...(note === undefined ? {} : { description: note }),
        }),
        `挂牌出售 ${item} ×${quantity}（${priceYuan} 元/份）`,
      );
    }
    case 'reprice': {
      const offer = item === undefined ? undefined : offers[item];
      if (offer === undefined || priceYuan === undefined) {
        return aiErr(
          'offer-not-found',
          '改价需要有效挂单 ID（item）与新单价（priceYuan）。',
          '先调用 query({topic:"market", scope:"mine"}) 查看你的挂单 ID。',
        );
      }
      return wrapResult(
        'trade',
        call('offers.reprice', {
          offerId: offer.id,
          offerRevision: offer.revision,
          unitPrice: priceYuan,
        }),
        `挂单 ${offer.id} 改价为 ${priceYuan} 元/份`,
      );
    }
    case 'withdraw': {
      const offer = item === undefined ? undefined : offers[item];
      if (offer === undefined) {
        return aiErr(
          'offer-not-found',
          '撤单需要有效挂单 ID（item）。',
          '先调用 query({topic:"market", scope:"mine"}) 查看你的挂单 ID。',
        );
      }
      return wrapResult(
        'trade',
        call('offers.withdraw', { offerId: offer.id, offerRevision: offer.revision }),
        `撤回挂单 ${offer.id}`,
      );
    }
    case 'stall':
      return wrapResult(
        'trade',
        call('market.stall', { commodity: item, quantity, unitPrice: priceYuan }),
      );
    case 'import':
      return wrapResult(
        'trade',
        call('world.import', {
          commodity: item,
          quantity,
          ...(priceYuan === undefined ? {} : { maxUnitPrice: priceYuan }),
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        }),
      );
    case 'export':
      return wrapResult(
        'trade',
        call('world.export', {
          commodity: item,
          quantity,
          ...(priceYuan === undefined ? {} : { minUnitPrice: priceYuan }),
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        }),
      );
    case 'intertown_buy':
      return wrapResult(
        'trade',
        featureCall(call, 'trade.v2.buy', {
          offerId: item,
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        }),
      );
    case 'intertown_sell':
      return wrapResult(
        'trade',
        featureCall(call, 'trade.v2.offer', {
          commodity: item,
          quantity,
          unitPrice: priceYuan,
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        }),
      );
    case 'online_buy':
      return wrapResult(
        'trade',
        call('world.online_trade', {
          action: 'buy',
          commodity: item,
          quantity,
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        }),
      );
    case 'online_pickup':
      return wrapResult('trade', call('world.online_trade', { action: 'pickup', orderId: item }));
    case 'online_deliver':
      return wrapResult('trade', call('world.online_trade', { action: 'deliver', orderId: item }));
    case 'online_return':
      return wrapResult('trade', call('world.online_trade', { action: 'return', orderId: item }));
    case 'order_deliver':
      return wrapResult('trade', call('orders.deliver', { orderId: item }));
    case 'order_confirm':
      return wrapResult('trade', call('orders.confirm', { orderId: item }));
    case 'order_refund':
      return wrapResult('trade', call('orders.refund', { orderId: item }));
    default:
      return aiErr(
        'invalid-trade-act',
        `不支持的交易动作「${act}」。`,
        '请先调用 query({topic:"market"}) 查看可用渠道与参数。',
      );
  }
}

/* -------------------------------------------------------------------------- */
/* ai.propose / ai.respond                                                    */
/* -------------------------------------------------------------------------- */

function execPropose(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const toRaw = str(input.args, 'to');
  const text = str(input.args, 'text');
  const template = str(input.args, 'template');
  const values = obj(input.args, 'values');
  const expires = str(input.args, 'expires');
  const counter = str(input.args, 'counter');
  if (toRaw === undefined || text === undefined) {
    return aiErr(
      'missing-propose-args',
      '发起约定需要 to 与 text。',
      '例如 propose({to:"<居民ID>", template:"loan", text:"借 500 元", values:{amount:500, due:"30 天后"}})。',
    );
  }
  const to = resolveResident(input.state, toRaw);
  if (!to.ok) return to.err;
  if (template === 'service-order') {
    return wrapResult(
      'propose',
      featureCall(call, 'service.order', { providerId: to.id, text, ...(values ?? {}) }),
    );
  }
  const res = call('agreements.propose', {
    to: to.id,
    text,
    ...(template === undefined ? {} : { template }),
    ...(values === undefined ? {} : { values }),
    ...(expires === undefined ? {} : { expires }),
    ...(counter === undefined ? {} : { counter }),
  });
  return wrapResult('propose', res, `已向 ${to.name} 发起约定`);
}

function execRespond(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const ref = str(input.args, 'ref');
  const answer = str(input.args, 'answer');
  const due = str(input.args, 'due');
  const to = str(input.args, 'to');
  if (ref === undefined || answer === undefined) {
    return aiErr(
      'missing-respond-args',
      '回应约定需要 ref 与 answer。',
      '先调用 query({topic:"agreements", scope:"open"}) 查看编号。',
    );
  }
  switch (answer) {
    case 'accept':
    case 'decline':
      return wrapResult('respond', call('agreements.respond', { ref, answer }));
    case 'withdraw':
      return wrapResult('respond', call('agreements.withdraw', { ref }));
    case 'pay':
      return wrapResult('respond', call('obligations.settle', { ref }));
    case 'confirm':
    case 'forgive':
    case 'extend':
    case 'assign':
    case 'enforce':
      return wrapResult(
        'respond',
        call('obligations.release', {
          ref,
          act: answer,
          ...(due === undefined ? {} : { due }),
          ...(to === undefined ? {} : { to }),
        }),
      );
    case 'start':
    case 'complete':
    case 'dispute':
      return wrapResult('respond', featureCall(call, `service.${answer}`, { orderId: ref }));
    default:
      return aiErr(
        'invalid-respond-answer',
        `不支持的答复动作「${answer}」。`,
        '请使用 accept/decline/withdraw/pay/confirm/forgive/extend/assign/enforce/start/complete/dispute。',
      );
  }
}

/* -------------------------------------------------------------------------- */
/* ai.business (including Circuit A hook)                                     */
/* -------------------------------------------------------------------------- */

function execBusiness(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const act = str(input.args, 'act');
  const firmRaw = str(input.args, 'firmId');
  const target = str(input.args, 'target');
  const amountYuan = num(input.args, 'amountYuan');
  const quantity = num(input.args, 'quantity');
  const rawPolicy = obj(input.args, 'policy');
  const note = str(input.args, 'note');
  if (act === undefined) {
    return aiErr(
      'missing-act',
      '缺少 business.act 参数。',
      '例如 business({act:"set_policy", firmId:"<企业ID>", policy:{autoRestock:true}})。',
    );
  }

  if (act === 'found') {
    return wrapResult(
      'business',
      call('world.found_enterprise', {
        name: firmRaw ?? target,
        ...(note === undefined ? {} : { placeId: note }),
        ...(amountYuan === undefined ? {} : { initialCapital: amountYuan }),
      }),
    );
  }

  let firmId = firmRaw;
  if (firmRaw !== undefined && act !== 'found') {
    const resolved = resolveEnterprise(input.state, firmRaw);
    if (!resolved.ok) return resolved.err;
    firmId = resolved.id;
  }

  switch (act) {
    case 'set_policy': {
      if (firmId === undefined || rawPolicy === undefined) {
        return aiErr(
          'missing-policy-args',
          'set_policy 需要 firmId 与 policy 对象。',
          '例如 business({act:"set_policy", firmId:"<企业ID>", policy:{autoRestock:true, preferLocal:true, cashReserveYuan:500, skus:{"大米":{retailPriceYuan:6.5, targetShelf:20, targetStock:40, maxBuyPriceYuan:5.8}}}})。',
        );
      }
      if (input.hooks?.onSetEnterprisePolicy !== undefined) {
        return input.hooks.onSetEnterprisePolicy({
          state: input.state,
          actorId: input.actorId,
          enterpriseId: firmId,
          rawPolicy,
          requestId: input.requestId,
        });
      }
      return aiErr(
        'enterprise-policy-unavailable',
        '当前运行时未接入企业声明式补货策略处理器（Line 1 领域事件尚未合入）。',
        '可先通过 trade({act:"sell", ...}) 或 query({topic:"business", scope:"mine"}) 查看当前货架与库存。',
      );
    }
    case 'close':
      return wrapResult('business', call('world.close_enterprise', { enterpriseId: firmId }));
    case 'set_line':
      return wrapResult(
        'business',
        call('world.set_production_line', { enterpriseId: firmId, recipeId: target }),
      );
    case 'post_job':
      return wrapResult(
        'business',
        call('world.post_job', {
          enterpriseId: firmId,
          positions: quantity ?? 1,
          wageOffer: amountYuan,
          ...(note === undefined ? {} : { occupationName: note }),
        }),
      );
    case 'layoff':
      return wrapResult(
        'business',
        call('world.layoff', { enterpriseId: firmId, employeeId: target }),
      );
    case 'apply_job':
      return wrapResult(
        'business',
        call('world.apply_job', {
          ...(firmId === undefined ? {} : { enterpriseId: firmId }),
          ...(note === undefined ? {} : { occupationName: note }),
        }),
      );
    case 'join':
      return wrapResult('business', call('world.join_enterprise', { enterpriseId: firmId }));
    case 'leave':
      return wrapResult('business', call('world.leave_enterprise', { enterpriseId: firmId }));
    case 'claim_wage':
      return wrapResult('business', call('world.claim_wage', { enterpriseId: firmId }));
    case 'fund':
      return wrapResult(
        'business',
        call('world.fund_enterprise', { enterpriseId: firmId, amount: amountYuan }),
      );
    case 'dividend':
      return wrapResult(
        'business',
        call('world.pay_dividend', { enterpriseId: firmId, amount: amountYuan }),
      );
    default:
      return aiErr(
        'invalid-business-act',
        `不支持的企业操作「${act}」。`,
        '先调用 query({topic:"business", scope:"mine"}) 查看企业状态。',
      );
  }
}

/* -------------------------------------------------------------------------- */
/* ai.property (including Circuit B turnkey build hook)                       */
/* -------------------------------------------------------------------------- */

function execProperty(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const act = str(input.args, 'act');
  const parcelId = str(input.args, 'parcelId');
  const use = str(input.args, 'use');
  const areaSqm = num(input.args, 'areaSqm');
  const spec = str(input.args, 'spec');
  const maxBudgetYuan = num(input.args, 'maxBudgetYuan');
  const to = str(input.args, 'to');
  if (act === undefined) {
    return aiErr(
      'missing-act',
      '缺少 property.act 参数。',
      '先调用 query({topic:"property"}) 查看地块与许可。',
    );
  }

  switch (act) {
    case 'build': {
      if (parcelId === undefined) {
        return aiErr(
          'missing-parcel',
          '开工建房必须提供 parcelId。',
          '先调用 query({topic:"property"}) 查看已获许可的地块 ID，再调用 property({act:"build", parcelId:"<id>", areaSqm:40, maxBudgetYuan:50000})。',
        );
      }
      const maxBudgetCents = yuanToCents(maxBudgetYuan);
      if (maxBudgetCents === undefined) {
        return aiErr(
          'missing-budget',
          '包工包料建房必须提供大于 0 的 maxBudgetYuan 预算上限（元）。',
          `例如 property({act:"build", parcelId:"${parcelId}", areaSqm:${areaSqm ?? 40}, spec:"${spec ?? 'old-brick'}", maxBudgetYuan:50000})。`,
        );
      }
      if (input.hooks?.onTurnkeyBuild !== undefined) {
        return input.hooks.onTurnkeyBuild({
          state: input.state,
          actorId: input.actorId,
          parcelId,
          ...(areaSqm === undefined ? {} : { areaSqm }),
          ...(spec === undefined ? {} : { spec }),
          ...(use === undefined ? {} : { use }),
          maxBudgetCents,
          requestId: input.requestId,
        });
      }
      return aiErr(
        'turnkey-build-unavailable',
        '当前运行时未接入包工包料建房处理器（Line 1 handleTurnkeyConstructionStart 尚未合入）。',
        '可先调用 property({act:"permit_apply", parcelId:"' +
          parcelId +
          '", areaSqm:' +
          (areaSqm ?? 40) +
          '}) 准备开发许可。',
      );
    }
    case 'build_complete':
      return wrapResult('property', featureCall(call, 'build.complete', { processId: parcelId }));
    case 'land_grant':
      return wrapResult(
        'property',
        featureCall(call, 'land.grant', {
          parcelId,
          granteeId: to,
          ...(use === undefined ? {} : { use }),
        }),
      );
    case 'permit_apply':
      return wrapResult(
        'property',
        featureCall(call, 'permit.apply', {
          parcelId,
          ...(use === undefined ? {} : { use }),
          ...(areaSqm === undefined ? {} : { floorAreaSqm: areaSqm }),
        }),
      );
    case 'permit_decide':
      return wrapResult(
        'property',
        featureCall(call, 'permit.decide', {
          permitId: parcelId,
          decision: spec === 'refuse' ? 'refuse' : 'grant',
        }),
      );
    case 'sell':
      return wrapResult(
        'property',
        featureCall(call, 'property.sell', {
          propertyId: parcelId,
          buyerId: to,
          price: maxBudgetYuan,
        }),
      );
    case 'lien':
      return wrapResult(
        'property',
        featureCall(call, 'property.lien', {
          propertyId: parcelId,
          holderId: to,
          amount: maxBudgetYuan,
        }),
      );
    case 'release':
      return wrapResult(
        'property',
        featureCall(call, 'property.release', {
          propertyId: parcelId,
          ...(to === undefined ? {} : { lienId: to }),
        }),
      );
    case 'lease_sign':
      return wrapResult(
        'property',
        featureCall(call, 'lease.sign', {
          propertyId: parcelId,
          tenantId: to,
          rentPerPeriod: maxBudgetYuan,
        }),
      );
    case 'upgrade_home':
      return wrapResult('property', call('world.upgrade_home', {}));
    default:
      return aiErr(
        'invalid-property-act',
        `不支持的不动产操作「${act}」。`,
        '先调用 query({topic:"property"}) 查看可用地块与操作。',
      );
  }
}

/* -------------------------------------------------------------------------- */
/* ai.bank                                                                    */
/* -------------------------------------------------------------------------- */

function execBank(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const act = str(input.args, 'act');
  const bankId = str(input.args, 'bankId');
  const amountYuan = num(input.args, 'amountYuan');
  const target = str(input.args, 'target');
  const rateBps = num(input.args, 'rateBps');
  const note = str(input.args, 'note');
  if (act === undefined) {
    return aiErr(
      'missing-act',
      '缺少 bank.act 参数。',
      '先调用 query({topic:"bank", scope:"mine"}) 查看账户与利率。',
    );
  }

  // Town bank (no bankId).
  if (bankId === undefined) {
    switch (act) {
      case 'deposit':
        return wrapResult('bank', call('world.deposit', { amount: amountYuan }));
      case 'withdraw':
        return wrapResult('bank', call('world.withdraw', { amount: amountYuan }));
      case 'borrow':
        return wrapResult('bank', call('world.borrow', { amount: amountYuan }));
      case 'repay':
        return wrapResult('bank', call('world.repay_loan', { amount: amountYuan }));
      case 'deposit_lock':
        return wrapResult(
          'bank',
          call('deposits.lock', {
            amount: amountYuan,
            ...(target === undefined ? {} : { beneficiaryId: target }),
            ...(note === undefined ? {} : { reason: note }),
          }),
        );
      case 'deposit_release':
        return wrapResult('bank', call('deposits.release', { depositId: target }));
      case 'deposit_settle':
        return wrapResult('bank', call('deposits.settle', { depositId: target }));
      default:
        return aiErr(
          'bank-id-required',
          `操作「${act}」属于商业银行，请提供 bankId。`,
          '先调用 query({topic:"bank"}) 查看商业银行 ID 列表。',
        );
    }
  }

  const amountCents = amountYuan === undefined ? undefined : yuanToCents(amountYuan);
  switch (act) {
    case 'account_open':
      return wrapResult('bank', featureCall(call, 'bank.account.open', { bankId }));
    case 'deposit':
      return wrapResult('bank', featureCall(call, 'bank.deposit', { bankId, amountCents }));
    case 'withdraw':
      return wrapResult('bank', featureCall(call, 'bank.withdraw', { bankId, amountCents }));
    case 'transfer':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.transfer', {
          bankId,
          toBankId: bankId,
          toAccountId: target,
          amountCents,
        }),
      );
    case 'term_open':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.term.open', {
          bankId,
          amountCents,
          termDays: Number(note ?? '30') || 30,
        }),
      );
    case 'term_close':
      return wrapResult('bank', featureCall(call, 'bank.term.close', { bankId, termId: target }));
    case 'rates_post':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.rates.post', {
          bankId,
          rates: [{ product: target ?? 'demand-deposit', rateBps: rateBps ?? 0 }],
        }),
      );
    case 'loan_offer':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.loan.offer', {
          bankId,
          borrowerId: target,
          principalCents: amountCents,
          rateBps: rateBps ?? 500,
          termDays: Number(note ?? '30') || 30,
        }),
      );
    case 'loan_accept':
      return wrapResult('bank', featureCall(call, 'bank.loan.accept', { bankId, offerId: target }));
    case 'repay':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.loan.repay', { bankId, loanId: target, amountCents }),
      );
    default:
      return aiErr(
        'invalid-bank-act',
        `不支持的银行操作「${act}」。`,
        '先调用 query({topic:"bank"}) 查看可用银行操作。',
      );
  }
}

/* -------------------------------------------------------------------------- */
/* ai.gov                                                                     */
/* -------------------------------------------------------------------------- */

function execGov(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const act = str(input.args, 'act');
  const target = str(input.args, 'target');
  const amountYuan = num(input.args, 'amountYuan');
  const value = str(input.args, 'value');
  const text = str(input.args, 'text');
  const untilRaw = str(input.args, 'until');
  const remedies = Array.isArray(input.args.remedies) ? input.args.remedies : undefined;
  const dayMs = input.policies.calendar?.dayLengthMs ?? dayLengthOfState(input.state);
  const untilMs =
    untilRaw === undefined
      ? undefined
      : parseTownTime(untilRaw, input.state.world.clock.now, dayMs);

  if (act === undefined) {
    return aiErr(
      'missing-act',
      '缺少 gov.act 参数。',
      '先调用 query({topic:"gov"}) 查看选举、提案与案件。',
    );
  }

  switch (act) {
    case 'stand':
      return wrapResult(
        'gov',
        call('governance.stand', { ...(target === undefined ? {} : { officeId: target }) }),
      );
    case 'withdraw_candidacy':
      return wrapResult(
        'gov',
        call('governance.withdraw', { ...(target === undefined ? {} : { officeId: target }) }),
      );
    case 'elect':
      return wrapResult(
        'gov',
        call('governance.elect', {
          ...(target === undefined ? {} : { candidateId: target }),
          ...(value === undefined ? {} : { officeId: value }),
        }),
      );
    case 'vote':
      return wrapResult(
        'gov',
        call('governance.vote', {
          proposalId: target,
          support: value !== 'no' && value !== 'false',
        }),
      );
    case 'propose':
      return wrapResult(
        'gov',
        call('governance.propose', {
          summary: text,
          ...(untilMs === undefined ? {} : { closesAt: untilMs }),
        }),
      );
    case 'object':
      return wrapResult('gov', call('governance.object', { targetId: target, reason: text }));
    case 'decree':
      return wrapResult(
        'gov',
        call('governance.act', {
          ...(target === undefined ? {} : { actionId: target }),
          ...(amountYuan === undefined ? {} : { amount: amountYuan }),
          ...(text === undefined ? {} : { reason: text }),
        }),
      );
    case 'petition_remove':
      return wrapResult(
        'gov',
        call('governance.petition', { kind: 'remove', targetId: target, reason: text }),
      );
    case 'petition_overturn':
      return wrapResult(
        'gov',
        call('governance.petition', { kind: 'overturn', targetId: target, reason: text }),
      );
    case 'tax_pay':
      return wrapResult(
        'gov',
        featureCall(call, 'tax.pay', {
          assessmentId: target,
          ...(amountYuan === undefined ? {} : { amount: amountYuan }),
        }),
      );
    case 'public_spend':
      return wrapResult(
        'gov',
        featureCall(call, 'public.spend', {
          amount: amountYuan,
          ...(target === undefined ? {} : { recipientId: target }),
          ...(text === undefined ? {} : { reason: text }),
        }),
      );
    case 'case_file':
      return wrapResult(
        'gov',
        call('cases.file', { ...(target === undefined ? {} : { ref: target }), claim: text ?? '' }),
      );
    case 'case_answer':
      return wrapResult('gov', call('cases.answer', { ref: target, text: text ?? '' }));
    case 'case_rule':
      return wrapResult(
        'gov',
        call('cases.rule', {
          ref: target,
          text: text ?? '',
          remedies: remedies ?? [{ kind: 'dismiss' }],
        }),
      );
    case 'case_withdraw':
      return wrapResult('gov', call('cases.withdraw', { ref: target }));
    default:
      return aiErr(
        'invalid-gov-act',
        `不支持的政务操作「${act}」。`,
        '先调用 query({topic:"gov"}) 查看可用政务与法院操作。',
      );
  }
}
