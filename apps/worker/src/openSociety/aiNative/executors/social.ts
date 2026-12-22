/**
 * Executors for `ai.say`, `ai.propose`, and `ai.respond`.
 */
import { enterpriseMayOperate } from '@aivilization/enterprise';
import { freshId } from '../../mechanicalArguments';
import { canMessage } from '../../communicationTools';
import { aiErr, residentNameOf, resolveResident, type AiToolResult } from '../selfHeal';
import { execTrade } from './trade';
import {
  featureCall,
  filePathSlug,
  obj,
  resolveBoardSpace,
  str,
  wrapResult,
  type AiNativeCallFn,
  type ExecuteAiNativeInput,
} from './shared';

export function execSay(input: ExecuteAiNativeInput, call: AiNativeCallFn): AiToolResult {
  const text = str(input.args, 'text');
  const to = str(input.args, 'to');
  const title = str(input.args, 'title');
  const replyTo = str(input.args, 'replyTo');
  const kind = str(input.args, 'kind') ?? 'talk';
  if (text === undefined) {
    return aiErr(
      'missing-text',
      '发言内容 text 不能为空。',
      '请提供 text 参数，例如 speak_or_post(to_person="here", text="大家好")。',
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
          }),
          '群聊发言',
        );
      }
      if (to.startsWith('board:')) {
        const board = resolveBoardSpace(input.state, to);
        if (!board.ok) return board.err;
        return wrapResult(
          'say',
          call('files.create', {
            spaceId: board.spaceId,
            path: filePathSlug('posts', input.actorId, input.requestId),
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
      const disambiguatedLabels = new Map<string, string>();
      for (const r of recipients) {
        const match = resolveResident(input.state, r, {
          excludeDeceased: true,
          manifest: input.manifest,
          preferColocatedFor: input.actorId,
        });
        if (!match.ok) return match.err;
        resolvedIds.push(match.id);
        if (match.disambiguatedColocated === true) {
          disambiguatedLabels.set(match.id, `${match.name}（${match.id}）`);
        }
      }
      if (resolvedIds.length === 1) {
        const rid = resolvedIds[0]!;
        const targetLabel =
          disambiguatedLabels.get(rid) ?? residentNameOf(input.state, rid, input.manifest);
        const meLoc = input.state.world.agents[input.actorId]?.locationId;
        const themLoc = input.state.world.agents[rid]?.locationId;
        const now = input.state.world.clock.now;
        const meRide = input.state.world.publicTransit?.rides[input.actorId];
        const themRide = input.state.world.publicTransit?.rides[rid];
        const meInTransit =
          input.state.world.transitByAgent?.[input.actorId] !== undefined ||
          (meRide !== undefined && meRide.departureAt <= now);
        const themInTransit =
          input.state.world.transitByAgent?.[rid] !== undefined ||
          (themRide !== undefined && themRide.departureAt <= now);
        const colocated =
          meLoc !== undefined &&
          meLoc !== null &&
          meLoc === themLoc &&
          !meInTransit &&
          !themInTransit;
        if (colocated && input.state.nearby !== undefined) {
          return wrapResult(
            'say',
            call('nearby.speak', { content: text, recipientIds: [rid] }),
            `对 ${targetLabel} 说`,
          );
        }
        return wrapResult(
          'say',
          call('messages.send', {
            recipientId: rid,
            content: text,
          }),
          colocated ? `对 ${targetLabel} 当面说` : `私信 ${targetLabel}`,
        );
      }
      const multiLabel =
        disambiguatedLabels.size > 0
          ? `当面发言（${resolvedIds
              .map(
                (rid) =>
                  disambiguatedLabels.get(rid) ?? residentNameOf(input.state, rid, input.manifest),
              )
              .join('、')}）`
          : '当面发言';
      return wrapResult(
        'say',
        call('nearby.speak', { content: text, recipientIds: resolvedIds }),
        multiLabel,
      );
    }
    case 'post': {
      const board = resolveBoardSpace(input.state, to);
      if (!board.ok) return board.err;
      return wrapResult(
        'say',
        call('files.create', {
          spaceId: board.spaceId,
          path: filePathSlug('posts', input.actorId, input.requestId),
          title: title ?? text.slice(0, 30),
          content: text,
        }),
        `发帖至 ${board.spaceId}`,
      );
    }
    case 'post_update': {
      const ref = replyTo ?? to ?? '';
      const slash = ref.indexOf('/');
      const spaceId = slash > 0 ? ref.slice(0, slash) : (to ?? 'app-community');
      const path = slash > 0 ? ref.slice(slash + 1) : ref;
      return wrapResult(
        'say',
        call('files.update', {
          spaceId,
          path,
          content: text,
          ...(title === undefined ? {} : { title }),
        }),
      );
    }
    case 'post_delete': {
      const ref = replyTo ?? to ?? '';
      const slash = ref.indexOf('/');
      const spaceId = slash > 0 ? ref.slice(0, slash) : (to ?? 'app-community');
      const path = slash > 0 ? ref.slice(slash + 1) : ref;
      return wrapResult('say', call('files.delete', { spaceId, path }));
    }
    case 'notice':
      return wrapResult(
        'say',
        featureCall(call, 'notice.post', {
          body: text,
          withContact: true,
        }),
        '张贴公告',
      );
    case 'notice_withdraw':
      return wrapResult(
        'say',
        featureCall(call, 'notice.withdraw', { noticeId: replyTo ?? to }),
        '撤下公告',
      );
    case 'review': {
      const rawRef = replyTo ?? to ?? '';
      const colon = rawRef.indexOf(':');
      const reviewKind = colon > 0 ? rawRef.slice(0, colon) : 'order';
      const sourceId = colon > 0 ? rawRef.slice(colon + 1) : rawRef;
      return wrapResult(
        'say',
        call('reviews.attach', { kind: reviewKind, sourceId, content: text }),
      );
    }
    case 'group_create':
      return wrapResult(
        'say',
        call('groups.create', {
          id: freshId('group', input.actorId, input.requestId),
          title: title ?? text.slice(0, 24),
        }),
      );
    case 'group_invite': {
      const target =
        to === undefined
          ? undefined
          : resolveResident(input.state, to, { manifest: input.manifest });
      if (target !== undefined && !target.ok) return target.err;
      return wrapResult(
        'say',
        call('groups.invite', {
          ...(replyTo === undefined ? {} : { groupId: replyTo }),
          residentId: target?.id ?? to,
        }),
      );
    }
    case 'contact_exchange': {
      const target =
        to === undefined
          ? undefined
          : resolveResident(input.state, to, { manifest: input.manifest });
      if (target !== undefined && !target.ok) return target.err;
      const targetId = target?.id ?? to;
      const targetName =
        targetId === undefined ? '' : residentNameOf(input.state, targetId, input.manifest);
      const res = featureCall(call, 'contacts.exchange', { otherId: targetId });
      if (!res.ok) return wrapResult('say', res, '递出联系方式');
      const canMsgNow = targetId !== undefined && canMessage(input.state, input.actorId, targetId);
      const meLoc = input.state.world.agents[input.actorId]?.locationId;
      const themLoc =
        targetId === undefined ? undefined : input.state.world.agents[targetId]?.locationId;
      const colocated = meLoc !== undefined && meLoc !== null && meLoc === themLoc;
      const hint = canMsgNow
        ? `已向 ${targetName} 递出你的联系方式，双方现在可以互发远端私信。`
        : `已向 ${targetName} 递出你的联系方式（对方现在可以私信你；在对方回递之前，${colocated ? `你俩同处一地，可直接用 speak_or_post(kind="talk", to_person="${targetId}", text="...") 当面交谈` : '如需远端私信请等对方回递，或 go_to 到对方身边当面交谈'}）。`;
      return wrapResult('say', res, hint);
    }
    default:
      return aiErr(
        'invalid-say-kind',
        `不支持的沟通类型「${kind}」。`,
        '请使用 talk/post/post_update/post_delete/notice/notice_withdraw/review/group_create/group_invite/contact_exchange。',
      );
  }
}

export function execPropose(input: ExecuteAiNativeInput, call: AiNativeCallFn): AiToolResult {
  const toRaw = str(input.args, 'to');
  const text = str(input.args, 'text');
  const template = str(input.args, 'template');
  const values = obj(input.args, 'values');
  const expires = str(input.args, 'expires');
  const counter = str(input.args, 'counter');
  if (toRaw === undefined || text === undefined) {
    return aiErr(
      'missing-propose-args',
      '发起约定需要 to_person 与 text。',
      '例如 propose_agreement(to_person="<居民ID>", template="loan", text="借 500 元", amount_yuan=500, repay_yuan=520, due_time="30 天后")。',
    );
  }
  const to = resolveResident(input.state, toRaw, { manifest: input.manifest });
  if (!to.ok) return to.err;
  if (template === 'service-order') {
    const v = values ?? {};
    if (typeof v.offerId === 'string' && v.offerId.trim() !== '') {
      return wrapResult(
        'propose',
        featureCall(call, 'service.order', {
          offerId: v.offerId.trim(),
          note: text,
          ...(typeof v.quantity === 'number' ? { quantity: v.quantity } : {}),
        }),
        `已向 ${to.name} 发起服务订单`,
      );
    }
    const dayMs = 86_400_000;
    const now = input.state.world.clock.now;
    const fromMs = now + 3_600_000;
    const toMs = fromMs + dayMs;
    const serviceEffectKind = typeof v.serviceEffect === 'string' ? v.serviceEffect : 'use-right';
    const priceYuan =
      typeof v.price === 'number' ? v.price : typeof v.amount === 'number' ? v.amount : 0;
    const assetId =
      (typeof v.property === 'string' && v.property.trim() !== ''
        ? v.property.trim()
        : undefined) ??
      (typeof v.place === 'string' && v.place.trim() !== '' ? v.place.trim() : undefined) ??
      'county-market';
    const effect =
      serviceEffectKind === 'catering'
        ? {
            kind: 'catering',
            service: 'restaurant',
            activityId: freshId('svc-act', input.actorId, input.requestId),
            from: fromMs,
            to: toMs,
            ...(typeof v.place === 'string' && v.place.trim() !== ''
              ? { venueId: v.place.trim() }
              : {}),
            note: text,
          }
        : {
            kind: 'use-right',
            asset: { kind: typeof v.property === 'string' ? 'property' : 'space', id: assetId },
            from: fromMs,
            to: toMs,
          };
    return wrapResult(
      'propose',
      featureCall(call, 'service.order', {
        counterpartyId: to.id,
        note: text,
        effect,
        ...(priceYuan > 0 ? { price: priceYuan } : {}),
      }),
      `已向 ${to.name} 发起服务订单`,
    );
  }
  const wantsSupplyContract =
    template === 'supply-contract' ||
    ((template === 'sale' || template === 'credit-sale' || template === undefined) &&
      values !== undefined &&
      (values.everyDays !== undefined || values.supplyContract === true) &&
      (values.sellerEnterpriseId !== undefined || values.buyerEnterpriseId !== undefined));
  if (wantsSupplyContract && values !== undefined) {
    if (input.hooks?.onProposeSupplyContract !== undefined) {
      return input.hooks.onProposeSupplyContract({
        state: input.state,
        actorId: input.actorId,
        counterpartyId: to.id,
        text,
        values,
        requestId: input.requestId,
        dispatch: call,
      });
    }
    return aiErr(
      'supply-contract-unavailable',
      '当前运行时未接入长期供货契约处理器。',
      '可先使用普通 sale 约定进行单次交易。',
    );
  }
  let proposeText = text;
  let proposeValues = values;
  if (template === 'employ' && values !== undefined) {
    const rawRole = typeof values.role === 'string' ? values.role.trim() : undefined;
    const wantsManager =
      values.manager === true ||
      (rawRole !== undefined && /店长|管事|经理|manager/iu.test(rawRole));
    if (wantsManager) {
      const cleaned: Record<string, unknown> = { ...values };
      delete cleaned.manager;
      delete cleaned.role;
      if (cleaned.occupation === undefined && rawRole !== undefined && rawRole !== '') {
        cleaned.occupation = rawRole;
      }
      proposeValues = cleaned;
      if (!/店长|管事|经理|manager/iu.test(proposeText)) {
        proposeText = `${proposeText}（含店长代管授权）`;
      }
    }
  }
  const res = call('agreements.propose', {
    to: to.id,
    text: proposeText,
    ...(template === undefined ? {} : { template }),
    ...(proposeValues === undefined ? {} : { values: proposeValues }),
    ...(expires === undefined ? {} : { expires }),
    ...(counter === undefined ? {} : { counter }),
  });
  if (!res.ok && res.error === 'agreement:template-values-missing') {
    const rawObj =
      res.data !== null && typeof res.data === 'object'
        ? (res.data as Readonly<Record<string, unknown>>)
        : {};
    const missing = Array.isArray(rawObj.missing)
      ? rawObj.missing.filter((x): x is string => typeof x === 'string')
      : [];
    const labelsObj =
      rawObj.values !== null && typeof rawObj.values === 'object' && !Array.isArray(rawObj.values)
        ? (rawObj.values as Readonly<Record<string, unknown>>)
        : {};
    const TEMPLATE_VALUE_TO_SNAKE: Readonly<Record<string, string>> = {
      amount: 'amount_yuan',
      price: 'price_yuan',
      repay: 'repay_yuan',
      due: 'due_time',
      task: 'task',
      wage: 'daily_wage_yuan',
      occupation: 'occupation',
      leaveAt: 'leave_at',
      workUntil: 'work_until',
      payEvery: 'pay_every_days',
      everyDays: 'pay_every_days',
      start: 'start_time',
      until: 'until_time',
      count: 'count',
      plan: 'plan',
      at: 'at_time',
      what: 'what',
      collateral: 'collateral_item',
      collateralQuantity: 'collateral_quantity',
      property: 'property_id',
      commodity: 'commodity',
      quantity: 'quantity',
      place: 'place_id',
    };
    const fieldDesc = missing
      .map((k) => {
        const snake = TEMPLATE_VALUE_TO_SNAKE[k] ?? k;
        const lbl = labelsObj[k];
        return typeof lbl === 'string' && lbl !== '' ? `${snake}（${lbl}）` : snake;
      })
      .join('、');
    const exampleText =
      typeof rawObj.example === 'string' && rawObj.example !== '' ? `示例：${rawObj.example}` : '';
    return aiErr(
      'agreement:template-values-missing',
      `模板「${template ?? ''}」缺少必填参数：${fieldDesc || '详见 current.missing'}。`,
      `请在 propose_agreement 中补齐以上参数后重试（不得省略金额、期限或场所）。${exampleText}`,
      { current: res.data },
    );
  }
  const newId =
    res.ok && res.data !== null && typeof res.data === 'object'
      ? (res.data as { readonly proposed?: string }).proposed
      : undefined;
  const overlappingOpenIds =
    res.ok && template !== undefined && input.state.agreements !== undefined
      ? Object.values(input.state.agreements.agreements)
          .filter((a) => {
            if (a.status !== 'open' || a.id === newId) return false;
            if (a.templateId !== template) return false;
            return (
              (a.proposerId === input.actorId && a.counterpartyId === to.id) ||
              (a.proposerId === to.id && a.counterpartyId === input.actorId)
            );
          })
          .map((a) => a.id)
          .sort((a, b) => a.localeCompare(b, 'en'))
      : [];
  const effectLine =
    overlappingOpenIds.length > 0
      ? `已向 ${to.name} 发起约定（提示：你们之间另有待回应的同类型约定 ${overlappingOpenIds.join('、')}，如只需保留一份可用 respond 拒绝或撤回另一份）`
      : `已向 ${to.name} 发起约定`;
  return wrapResult('propose', res, effectLine);
}

export function execRespond(input: ExecuteAiNativeInput, call: AiNativeCallFn): AiToolResult {
  const ref = str(input.args, 'ref');
  const answer = str(input.args, 'answer');
  const due = str(input.args, 'due');
  const to = str(input.args, 'to');
  if (ref === undefined || answer === undefined) {
    return aiErr(
      'missing-respond-args',
      '回应约定需要 ref 与 answer。',
      '先调用 query_table(topic="agreements", scope="open") 查看编号。',
    );
  }
  const commerceOrder = input.state.world.residentCommerce?.orders[ref];
  if (
    commerceOrder !== undefined &&
    (answer === 'confirm' || answer === 'complete' || answer === 'accept')
  ) {
    const actsForEnt = (entId: string | undefined) => {
      if (entId === undefined) return false;
      const ent = input.state.world.enterprises[entId];
      return ent !== undefined && enterpriseMayOperate(ent, input.actorId, 'trade');
    };
    const isBuyer =
      commerceOrder.buyerId === input.actorId || actsForEnt(commerceOrder.buyerAccount?.id);
    const isSeller =
      commerceOrder.sellerId === input.actorId || actsForEnt(commerceOrder.sellerAccount?.id);
    const tradeAct =
      isSeller && !isBuyer && commerceOrder.status === 'paid' ? 'order_deliver' : 'order_confirm';
    return execTrade(
      {
        ...input,
        capability: 'ai.trade',
        args: { act: tradeAct, item: ref },
      },
      call,
    );
  }
  switch (answer) {
    case 'accept':
    case 'decline': {
      const res = call('agreements.respond', { ref, answer });
      if (res.ok && answer === 'accept') {
        const extraEffects =
          input.hooks?.onAgreementAccepted?.({
            actorId: input.actorId,
            agreementId: ref,
            requestId: input.requestId,
          }) ?? [];
        if (extraEffects.length > 0) {
          return {
            ok: true,
            tool: 'respond',
            data: res.data ?? null,
            effects: extraEffects,
          };
        }
      } else if (res.ok && answer === 'decline') {
        input.hooks?.onAgreementClosed?.({
          actorId: input.actorId,
          agreementId: ref,
          reason: 'decline',
          requestId: input.requestId,
        });
      }
      return wrapResult('respond', res);
    }
    case 'withdraw': {
      const res = call('agreements.withdraw', { ref });
      if (res.ok) {
        input.hooks?.onAgreementClosed?.({
          actorId: input.actorId,
          agreementId: ref,
          reason: 'withdraw',
          requestId: input.requestId,
        });
      }
      return wrapResult('respond', res);
    }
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
    case 'dispute': {
      // Agreements / obligations (e.g. `A19` or `A19.1`) live in the `agreements` context, not
      // `service-orders-v1`. Route creditor deed confirmations cleanly and give exact role-aware
      // guidance instead of falling through to a misleading `service:unknown-order:<ref>`.
      const ob = input.state.agreements?.obligations[ref];
      if (ob !== undefined) {
        const isCreditor = ob.creditorId === input.actorId;
        const isDebtor = ob.debtorId === input.actorId;
        if (ob.content.kind === 'deed') {
          if (answer === 'complete' && isCreditor) {
            return wrapResult(
              'respond',
              call('obligations.release', { ref, act: 'confirm' }),
              `已确认对方完成约定行为义务 ${ref}`,
            );
          }
          if (answer === 'dispute') {
            return aiErr(
              'agreement-dispute-uses-case',
              `「${ref}」是私人约定行为义务（「${ob.content.text}」），争议请走法院立案而非 service-order 争议通道。`,
              `请调用 court_case(action="file_case", target_id="${ref}", text="<争议事实与诉求>") 立案处理。`,
            );
          }
          const siblingMoney = Object.values(input.state.agreements?.obligations ?? {}).find(
            (o) =>
              o.source.id === ob.source.id &&
              o.status === 'open' &&
              o.content.kind === 'money' &&
              o.creditorId === ob.debtorId,
          );
          const payNote =
            siblingMoney !== undefined
              ? `对应报酬义务 ${siblingMoney.id} 到期后将按约定结算（或由对方提前调用 respond_agreement(ref_id="${siblingMoney.id}", answer="pay") 支付）。`
              : '';
          return aiErr(
            'agreement-deed-requires-creditor-confirm',
            `「${ref}」是私人约定 ${ob.source.id} 的行为义务（「${ob.content.text}」），不是 service-order 订单或正式雇佣，不能调用 service.${answer}。`,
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
            `「${ref}」是私人约定债务义务，争议请走法院立案而非 service-order 争议通道。`,
            `请调用 court_case(action="file_case", target_id="${ref}", text="<争议事实与诉求>") 立案处理。`,
          );
        }
        return aiErr(
          'agreement-obligation-uses-pay-or-confirm',
          `「${ref}」是私人约定 ${ob.source.id} 的${ob.content.kind === 'money' ? '金钱' : '货物/工资'}义务，不是 service-order 订单。`,
          isDebtor
            ? `请调用 respond_agreement(ref_id="${ref}", answer="pay") 主动履约支付。`
            : `请等待到期自动结算，或用 speak_or_post 提醒对方（${ob.debtorId}）调用 respond_agreement(ref_id="${ref}", answer="pay")；若逾期未付可调用 court_case(action="file_case", target_id="${ref}", text="逾期未付")。`,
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
              ? `${o.id}（行为义务：${o.content.text}，由验收人 ${o.creditorId} confirm）`
              : o.content.kind === 'money'
                ? `${o.id}（金钱义务：由付款方 ${o.debtorId} pay 或到期结算）`
                : `${o.id}（${o.content.kind} 义务）`,
          )
          .join('；');
        return aiErr(
          'agreement-ref-is-not-service-order',
          `「${ref}」是私人约定（状态：${ag.status}），不是 service-order 订单，请针对具体义务编号操作。`,
          openObs.length > 0
            ? `当前待履约义务：${summary}。`
            : '当前该约定下没有待履约的 open 义务。',
        );
      }
      return wrapResult('respond', featureCall(call, `service.${answer}`, { orderId: ref }));
    }
    default:
      return aiErr(
        'invalid-respond-answer',
        `不支持的答复动作「${answer}」。`,
        '请使用 accept/decline/withdraw/pay/confirm/forgive/extend/assign/enforce/start/complete/dispute。',
      );
  }
}
