/**
 * Executors for `ai.property` (including Circuit B turnkey build hook), `ai.bank`, and `ai.gov`.
 */
import { readW4BankingState } from '@aivilization/world';
import { freshId } from '../../mechanicalArguments';
import { aiErr, yuanToCents, type AiToolResult } from '../selfHeal';
import {
  featureCall,
  num,
  str,
  wrapResult,
  type AiNativeCallFn,
  type ExecuteAiNativeInput,
} from './shared';

export function execProperty(input: ExecuteAiNativeInput, call: AiNativeCallFn): AiToolResult {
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
        '当前运行时未接入包工包料建房处理器。',
        `可先调用 property({act:"permit_apply", parcelId:"${parcelId}", areaSqm:${areaSqm ?? 40}}) 准备开发许可。`,
      );
    }
    case 'build_complete':
      return wrapResult('property', featureCall(call, 'build.complete', { processId: parcelId }));
    case 'land_grant':
      return wrapResult(
        'property',
        featureCall(call, 'land.grant', {
          parcelId,
          ...(maxBudgetYuan === undefined ? {} : { offer: maxBudgetYuan }),
          ...(to === undefined ? {} : { granteeId: to }),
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
          counterpartyId: to,
          price: maxBudgetYuan,
        }),
      );
    case 'lien':
      return wrapResult(
        'property',
        featureCall(call, 'property.lien', {
          propertyId: parcelId,
          counterpartyId: to,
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

export function execBank(input: ExecuteAiNativeInput, call: AiNativeCallFn): AiToolResult {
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

  let effectiveBankId = bankId;
  if (effectiveBankId === undefined) {
    switch (act) {
      case 'deposit':
        return wrapResult('bank', call('world.deposit', { amount: amountYuan }));
      case 'withdraw':
        return wrapResult('bank', call('world.withdraw', { amount: amountYuan }));
      case 'borrow':
        return wrapResult('bank', call('world.borrow', { amount: amountYuan }));
      case 'repay':
        return wrapResult(
          'bank',
          call('world.repay_loan', {
            ...(target === undefined ? {} : { loanId: target }),
            amount: amountYuan,
          }),
        );
      case 'deposit_lock':
        return wrapResult(
          'bank',
          call('deposits.lock', {
            id: freshId('deposit', input.actorId, input.requestId),
            amount: amountYuan,
            ...(target === undefined ? {} : { beneficiaryId: target }),
            purpose: note ?? '押金托管',
          }),
        );
      case 'deposit_release': {
        if (target === undefined) {
          return aiErr(
            'missing-deposit-id',
            '释放押金需要指定押金 ID（target）。',
            '先调用 query({topic:"bank", scope:"mine"}) 查看押金记录。',
          );
        }
        const deposit = input.state.world.residentCommerce?.deposits[target];
        if (deposit === undefined) {
          return aiErr(
            'deposit-not-found',
            `找不到押金记录「${target}」。`,
            '请先调用 query({topic:"bank", scope:"mine"}) 核对押金 ID。',
          );
        }
        return wrapResult(
          'bank',
          call('deposits.release', { id: deposit.id, expectedRevision: deposit.revision }),
        );
      }
      case 'deposit_settle': {
        if (target === undefined) {
          return aiErr(
            'missing-deposit-id',
            '结算押金需要指定押金 ID（target）。',
            '先调用 query({topic:"bank", scope:"mine"}) 查看押金记录。',
          );
        }
        const deposit = input.state.world.residentCommerce?.deposits[target];
        if (deposit === undefined) {
          return aiErr(
            'deposit-not-found',
            `找不到押金记录「${target}」。`,
            '请先调用 query({topic:"bank", scope:"mine"}) 核对押金 ID。',
          );
        }
        return wrapResult(
          'bank',
          call('deposits.settle', { id: deposit.id, expectedRevision: deposit.revision }),
        );
      }
      default: {
        const w4Banks = Object.values(readW4BankingState(input.state.world)?.banks ?? {});
        if (w4Banks.length === 0) {
          return aiErr(
            'no-commercial-bank',
            `本镇目前未设立商业银行，无法执行「${act}」。`,
            '日常存取借还请直接使用镇银行：不传 bankId 调用 bank({act:"deposit"|"withdraw"|"borrow"|"repay", amountYuan:<元>})。',
          );
        }
        if (w4Banks.length === 1) {
          effectiveBankId = w4Banks[0]!.bankId;
          break;
        }
        return aiErr(
          'bank-id-required',
          `操作「${act}」属于商业银行，请提供 bankId。`,
          '请从下方 candidates 中选择 bankId 后重试。',
          {
            candidates: w4Banks.map((b) => ({
              id: b.bankId,
              name: b.name,
              kind: 'bank',
              detail: b.status,
            })),
          },
        );
      }
    }
  }
  const resolvedBankId = effectiveBankId;
  const amountCents = amountYuan === undefined ? undefined : yuanToCents(amountYuan);

  switch (act) {
    case 'account_open':
      return wrapResult('bank', featureCall(call, 'bank.account.open', { bankId: resolvedBankId }));
    case 'deposit':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.deposit', { bankId: resolvedBankId, amountCents }),
      );
    case 'withdraw':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.withdraw', { bankId: resolvedBankId, amountCents }),
      );
    case 'transfer':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.transfer', {
          bankId: resolvedBankId,
          toBankId: resolvedBankId,
          toAccountId: target,
          amountCents,
        }),
      );
    case 'term_open':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.term.open', {
          bankId: resolvedBankId,
          amountCents,
          termDays: Number(note ?? '30') || 30,
        }),
      );
    case 'term_close':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.term.close', { bankId: resolvedBankId, termId: target }),
      );
    case 'rates_post':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.rates.post', {
          bankId: resolvedBankId,
          rates: [{ product: target ?? 'demand-deposit', rateBps: rateBps ?? 0 }],
        }),
      );
    case 'loan_offer':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.loan.offer', {
          bankId: resolvedBankId,
          borrowerId: target,
          principalCents: amountCents,
          rateBps: rateBps ?? 500,
          termDays: Number(note ?? '30') || 30,
        }),
      );
    case 'loan_accept':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.loan.accept', { bankId: resolvedBankId, offerId: target }),
      );
    case 'repay':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.loan.repay', {
          bankId: resolvedBankId,
          loanId: target,
          amountCents,
        }),
      );
    default:
      return aiErr(
        'invalid-bank-act',
        `不支持的银行操作「${act}」。`,
        '先调用 query({topic:"bank"}) 查看可用银行操作。',
      );
  }
}

export function execGov(input: ExecuteAiNativeInput, call: AiNativeCallFn): AiToolResult {
  const act = str(input.args, 'act');
  const target = str(input.args, 'target');
  const amountYuan = num(input.args, 'amountYuan');
  const value = str(input.args, 'value');
  const text = str(input.args, 'text');
  const remedies = Array.isArray(input.args.remedies) ? input.args.remedies : undefined;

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
        call('governance.stand', {
          ...(target === undefined ? {} : { office: target }),
          ...(text === undefined ? {} : { statement: text }),
        }),
      );
    case 'withdraw_candidacy':
      return wrapResult(
        'gov',
        call('governance.withdraw-candidacy', {
          ...(target === undefined ? {} : { office: target }),
        }),
      );
    case 'elect':
      return wrapResult(
        'gov',
        call('governance.elect', {
          ...(target === undefined ? {} : { candidate: target }),
          ...(value === undefined ? {} : { office: value }),
        }),
      );
    case 'vote': {
      if (target === undefined) {
        return aiErr(
          'missing-proposal-id',
          '投票需要指定提案 ID（target）。',
          '先调用 query({topic:"gov"}) 查看当前提案 ID。',
        );
      }
      const proposal = input.state.world.publicGovernance?.authority.proposals[target];
      if (proposal === undefined) {
        return aiErr(
          'public-proposal-not-found',
          `找不到提案「${target}」。`,
          '请先调用 query({topic:"gov"}) 查看当前有效提案 ID。',
        );
      }
      return wrapResult(
        'gov',
        call('governance.vote', {
          id: proposal.id,
          expectedRevision: proposal.revision,
          choice:
            value === 'no' || value === 'false' ? 'no' : value === 'abstain' ? 'abstain' : 'yes',
        }),
      );
    }
    case 'propose':
      return aiErr(
        'gov-propose-needs-structured-action',
        '自由文本无法直接发起可执行的政务提案（governance.propose 必须包含结构化 action：kind / expectedRevision / terms，系统绝不会替居民编造税率或拨款）。',
        '可直接执行的政务操作有：罢免官员 gov({act:"petition_remove", target:"<holderId>", text:"理由"})、撤销决定 gov({act:"petition_overturn", target:"<proposalId>", text:"理由"})、参选 stand、投票 vote、起诉 case_file；若只想公开倡议讨论，请发帖 say({kind:"post", to:"app-community", text:"..."})。',
      );
    case 'object':
      return wrapResult(
        'gov',
        call('governance.object', {
          id: freshId('obj', input.actorId, input.requestId),
          ...(target === undefined ? {} : { proposalId: target }),
          ...(text === undefined ? {} : { text }),
        }),
      );
    case 'decree':
      return aiErr(
        'gov-decree-needs-structured-action',
        '自由文本无法直接发布可执行的行政令（governance.act 必须包含结构化 action 字段，系统不会替官员编造税率、工资或拨款金额）。',
        '先调用 query({topic:"gov"}) 查看现任官员与法定提案类型；公开号召请改用 say({kind:"post", to:"app-community", text:"..."})。',
      );
    case 'petition_remove':
      return wrapResult(
        'gov',
        call('governance.propose', {
          id: freshId('pet', input.actorId, input.requestId),
          text: text ?? `提请罢免 ${target ?? ''}`,
          action: { kind: 'remove-officer', holderId: target, reason: text ?? '' },
        }),
      );
    case 'petition_overturn':
      return wrapResult(
        'gov',
        call('governance.propose', {
          id: freshId('pet', input.actorId, input.requestId),
          text: text ?? `提请撤销决定 ${target ?? ''}`,
          action: { kind: 'invalidate-decision', proposalId: target, reason: text ?? '' },
        }),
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
          service: text ?? 'general',
          ...(target === undefined ? {} : { payeeId: target }),
          ...(amountYuan === undefined ? {} : { amount: amountYuan }),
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
