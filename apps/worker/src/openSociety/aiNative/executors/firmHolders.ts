/**
 * What the holders of a firm decide, as residents ask for it: the table of who holds what, what is
 * read to everybody who has to sign it, and whether it is done at once or offered to them.
 */
import {
  dividedBy,
  heldBySeveral,
  largestOf,
  nobodyActsAlone,
  passiveShareholdersOf,
  percentOf,
  sharesOf,
  type PartnerChange,
  profitIn,
} from '@aivilization/enterprise';
import { parseEnterprisePartyId } from '@aivilization/world';
import { FIRM_DECISION, type FirmDecision } from '../../enterprise/firmDecision';
import { signersFor } from '../../enterprise/firmDecisions';
import { wholeLeasesOf } from '../../housing/holding';
import {
  aiErr,
  type AiToolErr,
  type AiToolResult,
  centsToYuan,
  dayLengthOfState,
  explained,
  resolveResident,
  residentNameOf,
  yuanToCents,
} from '../selfHeal';
import type { ToolArgs } from '../toolContract';
import { offerAndTell, sueFor } from './agreements';
import type { Firm } from './enterprise';
import {
  type ActingContext,
  type AiNativeCallFn,
  featureCall,
  notUsedHere,
  type ToolContext,
  wrapResult,
} from './shared';

type Args = ToolArgs<'manage_enterprise'>;
type Table = {
  readonly rows: readonly PartnerChange[];
  readonly managerId: string;
  readonly managingIds?: readonly string[];
  readonly soloLimit?: number;
};
type Read = ({ readonly ok: true } & Table) | { readonly ok: false; readonly err: AiToolErr };

const SHARES = '把各人的 share_percent 写成加起来 100；没写的人按原来的比例分剩下的。';

/**
 * Who holds what from now on. Whoever is named with a share gets it; the others divide the rest in
 * the proportion they had, or, when a firm opens, of the money they put in.
 */
function readTable(input: ToolContext, args: Args, firm: Firm | undefined): Read {
  const { actorId } = input;
  const cents = (yuan: number | undefined) =>
    yuan === undefined ? 0 : (yuanToCents(yuan, { allowZero: true }) ?? 0);
  const named = new Map<
    string,
    { readonly percent?: number; readonly paysInCents: number; readonly takesCents: number }
  >();
  for (const row of args.partners ?? []) {
    const person = resolveResident(input.state, row.person, { manifest: input.manifest });
    if (!person.ok) return person;
    if (named.has(person.id))
      return {
        ok: false,
        err: aiErr('partners:named-twice', `${person.name} 写了两行。`, '一个人只写一行。'),
      };
    named.set(person.id, {
      ...(row.share_percent === undefined ? {} : { percent: row.share_percent }),
      paysInCents: cents(row.amount_yuan),
      takesCents: cents(row.takes_yuan),
    });
  }
  if (firm === undefined) {
    const taken = (args.partners ?? [])
      .map((row) => notUsedHere(row, ['takes_yuan'], '店还没开，里面没有钱可拿'))
      .find((one) => one !== undefined);
    if (taken !== undefined) return { ok: false, err: taken };
    const own = named.get(actorId);
    const paysIn = cents(args.amount_yuan);
    if (own !== undefined && own.paysInCents !== 0 && own.paysInCents !== paysIn)
      return {
        ok: false,
        err: aiErr(
          'partners:two-sums-of-ones-own',
          `你自己出多少写了两个数：amount_yuan 是 ${args.amount_yuan} 元，partners 里是 ${centsToYuan(own.paysInCents)} 元。`,
          '自己出的写在 amount_yuan，partners 里去掉自己那一行的 amount_yuan。',
        ),
      };
    named.set(actorId, {
      takesCents: 0,
      ...own,
      paysInCents: paysIn,
    });
  }
  const now = new Map((firm === undefined ? [] : sharesOf(firm)).map((one) => [one.id, one.share]));
  const passive = new Set(firm === undefined ? [] : passiveShareholdersOf(firm));
  const fixedPassive = new Set([...passive].filter((id) => !named.has(id)));
  const fixedPercent = [...fixedPassive].reduce((sum, id) => sum + (now.get(id) ?? 0) * 100, 0);
  const ids = [...new Set([...now.keys(), ...named.keys()])].sort();
  const weight = (id: string) =>
    firm === undefined ? (named.get(id)?.paysInCents ?? 0) : (now.get(id) ?? 0);
  const written = ids.flatMap((id) => named.get(id)?.percent ?? []);
  const leftPercent = 100 - fixedPercent - written.reduce((sum, one) => sum + one, 0);
  const unnamed = ids.filter((id) => named.get(id)?.percent === undefined && !fixedPassive.has(id));
  const without = unnamed.find((id) => weight(id) === 0);
  const nothingLeft = leftPercent < 1e-6;
  if (without !== undefined || leftPercent < -1e-6 || nothingLeft !== (unnamed.length === 0))
    return {
      ok: false,
      err: aiErr(
        'partners:shares-do-not-add-up',
        without === undefined
          ? `份额加起来不是 100%：写明的共 ${100 - leftPercent}%${unnamed.length === 0 ? '' : `，还有 ${unnamed.map((id) => residentNameOf(input.state, id, input.manifest)).join('、')} 要分`}。`
          : `没写 ${residentNameOf(input.state, without, input.manifest)}（${without}）占多少。`,
        SHARES,
      ),
    };
  const theirs = unnamed.reduce((sum, id) => sum + weight(id), 0);
  const rows = ids.map((id) => ({
    id,
    share: fixedPassive.has(id)
      ? (now.get(id) ?? 0)
      : (named.get(id)?.percent ?? (leftPercent * weight(id)) / theirs) / 100,
    paysInCents: named.get(id)?.paysInCents ?? 0,
    takesCents: named.get(id)?.takesCents ?? 0,
  }));
  let managerId = firm === undefined ? actorId : String(firm.ownerAgentId);
  if (args.run_by !== undefined) {
    const person = resolveResident(input.state, args.run_by, { manifest: input.manifest });
    if (!person.ok) return person;
    managerId = person.id;
  } else if (!rows.some(({ id, share }) => id === managerId && share > 0))
    // Whoever ran it is out of it: whoever holds most runs it, unless they say otherwise.
    managerId = largestOf(rows).id;
  const soloLimit =
    args.solo_limit_yuan === undefined ? firm?.soloLimit : cents(args.solo_limit_yuan);
  const managingIds =
    firm === undefined || passive.size === 0
      ? undefined
      : rows
          .filter(({ id, share }) => share > 0 && (!passive.has(id) || id === managerId))
          .map(({ id }) => id);
  return {
    ok: true,
    rows,
    managerId,
    ...(managingIds === undefined ? {} : { managingIds }),
    ...(soloLimit === undefined ? {} : { soloLimit }),
  };
}

const yuan = (cents: number) => `${centsToYuan(cents)} 元`;

/** The terms in words, the same for everybody who signs. */
function tableText(input: ToolContext, table: Table): string {
  const who = whoIn(input);
  const { rows, managerId, soloLimit } = table;
  const people = rows.map(({ id, share, paysInCents, takesCents }) =>
    [
      who(id),
      share > 0 ? `占 ${percentOf(share)}%` : '退出',
      ...(paysInCents > 0 ? [`出 ${yuan(paysInCents)}`] : []),
      ...(takesCents > 0 ? [`拿走 ${yuan(takesCents)}`] : []),
    ].join(' '),
  );
  const holding = rows.filter(({ share }) => share > 0).length;
  const runs =
    holding === 1
      ? ''
      : soloLimit === 0
        ? '。谁都不能单独动，每次动钱都要全员签'
        : `。日常由 ${who(managerId)} 管${soloLimit === undefined ? '' : `，一次最多付 ${yuan(soloLimit)}，再多要全员签`}；换人、改份额、散伙要全员签`;
  const passiveNote =
    table.managingIds === undefined
      ? ''
      : `（管事合伙人 ${table.managingIds.length} 人签这些决定；只出钱的股东不签、最多赔掉出资，分红与余钱仍按份额）`;
  return `${people.join('，')}${runs}${holding === 1 ? '' : '。分红和散伙余款按份额；店债只追店产，另签担保的除外'}${passiveNote}`;
}

/** The shop its head rents in their own name is the firm's to rent once somebody else runs it. */
function shopGoesAlong({ state }: ToolContext, firm: Firm, managerId: string): string {
  const leftBy = String(firm.ownerAgentId);
  if (firm.placeId === undefined || managerId === leftBy) return '';
  return wholeLeasesOf(state.world, firm.placeId, state.world.clock.now)
    .filter(({ customerId }) => customerId === leftBy)
    .map(({ agreementId }) => `；铺面的租约 ${agreementId} 跟着店走，以后的租金从店里账上付`)
    .join('');
}

const whoIn = (input: ToolContext) => (id: string) =>
  `${residentNameOf(input.state, id, input.manifest)}（${id}）`;

/**
 * Has a decision done when it is this resident's alone to take, or offers it to everybody else who
 * has to sign: `terms` is what they read, `done` what the receipt says of it.
 */
export function decideOrOffer(
  input: ActingContext,
  call: AiNativeCallFn,
  decision: FirmDecision,
  terms: string,
  done: string | ((data: Readonly<Record<string, unknown>>) => string),
): AiToolResult {
  const others = signersFor(input.state, input.actorId, decision);
  if ('refused' in others) {
    const firm = input.state.world.enterprises[decision.enterpriseId];
    return firm === undefined
      ? explained(others.refused, dayLengthOfState(input.state))
      : wrapResult(featureCall(call, FIRM_DECISION, { ...decision, summary: terms }));
  }
  const ask = () => featureCall(call, FIRM_DECISION, { ...decision, summary: terms });
  if (others.length === 0) {
    const result = ask();
    const data = (result.data ?? {}) as Readonly<Record<string, unknown>>;
    return wrapResult(result, typeof done === 'string' ? done : done(data));
  }
  const people = others.map((id) => ({
    id,
    name: residentNameOf(input.state, id, input.manifest),
  }));
  return offerAndTell(input, call, people, terms, () => {
    const result = ask();
    const { agreement, already } = (result.data ?? {}) as {
      readonly agreement?: string;
      readonly already?: string;
    };
    return wrapResult(
      result.ok
        ? {
            ...result,
            data: { proposed: agreement, ...(already === undefined ? {} : { already }) },
          }
        : result,
      already === undefined
        ? `这件事要全员签：已向 ${people.map(({ name }) => name).join('、')} 提出约定 ${agreement}，最后一个人签了当场就办，在那以前钱和份额都不动。${terms}${decision.act === 'partners' || decision.act === 'close' ? `。有人一直不签，你要退出就请法官判：${sueFor(others[0]!)}` : ''}`
        : `同样的约定 ${agreement} 已经提过，还在等人签，没有再提一遍。`,
    );
  });
}

export function foundWithPartners(
  input: ActingContext,
  call: AiNativeCallFn,
  args: Args,
  firm: Omit<Extract<FirmDecision, { act: 'found' }>, 'act' | keyof Table>,
  where: string,
): AiToolResult {
  const table = readTable(input, args, undefined);
  if (!table.ok) return table.err;
  const { ok: _ok, ...held } = table;
  void _ok;
  const alone = held.rows.length === 1;
  return decideOrOffer(
    input,
    call,
    { act: 'found', ...firm, ...held },
    alone
      ? firm.name
      : `${held.soloLimit === 0 ? `一起管一笔钱「${firm.name}」` : `合开「${firm.name}」（${where}）`}：${tableText(input, held)}`,
    `已创办「${firm.name}」：注册资金 ${args.amount_yuan} 元，${where}`,
  );
}

export function changePartners(
  input: ActingContext,
  call: AiNativeCallFn,
  args: Args,
  firm: Firm,
): AiToolResult {
  if (
    args.partners === undefined &&
    args.run_by === undefined &&
    args.solo_limit_yuan === undefined
  )
    return aiErr(
      'missing-argument',
      '没说要改什么。',
      `请人入股：partners=[{person:"<谁>", amount_yuan:<出多少>, share_percent:<占多少>}]；退出：partners=[{person:"<谁>", share_percent:0, takes_yuan:<拿走多少>}]；换人管用 run_by。`,
    );
  const table = readTable(input, args, firm);
  if (!table.ok) return table.err;
  const { ok: _ok, ...held } = table;
  void _ok;
  const terms = `「${firm.name}」以后的份额：${tableText(input, held)}${shopGoesAlong(input, firm, held.managerId)}`;
  return decideOrOffer(
    input,
    call,
    {
      act: 'partners',
      enterpriseId: firm.enterpriseId,
      before: sharesOf(firm),
      ...held,
    },
    terms,
    `办好了。${terms}`,
  );
}

/** Money out of a firm to somebody else's account. */
export function payFromFirm(
  input: ActingContext,
  call: AiNativeCallFn,
  firm: Firm,
  payee: { readonly account: string; readonly name: string },
  cents: number,
  said: { readonly purpose?: string; readonly forId?: string },
): AiToolResult {
  const { purpose, forId } = said;
  const to =
    parseEnterprisePartyId(payee.account) === undefined && payee.account !== 'public'
      ? `${payee.name}（${payee.account}）`
      : payee.name;
  const terms = `从「${firm.name}」付 ${yuan(cents)} 给 ${to}${purpose === undefined ? '' : `：${purpose}`}${forId === undefined ? '' : `（为 ${forId} 付的，签成时算进去，不再付一次）`}`;
  return decideOrOffer(
    input,
    call,
    {
      act: 'pay',
      enterpriseId: firm.enterpriseId,
      to: payee.account,
      cents,
      ...said,
    },
    terms,
    `实付：${terms}`,
  );
}

export function dividendTerms(input: ToolContext, firm: Firm, cents: number): string {
  const profit = profitIn(firm, cents);
  const what =
    profit === cents
      ? `分红 ${yuan(cents)}`
      : profit === 0
        ? `拿回本钱 ${yuan(cents)}（店里卖的钱到现在还没盖过进货和工钱，这不是分红，不收分红税）`
        : `拿出 ${yuan(cents)}：其中 ${yuan(profit)} 是赚的，算分红；${yuan(cents - profit)} 是本钱，不收分红税`;
  if (!heldBySeveral(firm)) return what;
  const who = whoIn(input);
  const each = dividedBy(cents, sharesOf(firm));
  return `「${firm.name}」${what}，按份额：${each.map(({ id, amount }) => `${who(id)} ${yuan(amount)}`).join('，')}`;
}

export function closingTerms(input: ToolContext, firm: Firm): string {
  const staff = firm.employeeAgentIds.length;
  const jobs = staff === 0 ? '' : `；${staff} 个人的活、合同和发薪日一起结束`;
  if (!heldBySeveral(firm)) return `关闭企业「${firm.name}」${jobs}`;
  const who = whoIn(input);
  return `${nobodyActsAlone(firm) ? '分掉一起管的钱' : '散伙关门'}「${firm.name}」：先付清店里欠的工钱和欠款，剩下的钱和货按份额分；付不起就请走破产清算或重整，关门不转嫁债：${sharesOf(
    firm,
  )
    .map(({ id, share }) => `${who(id)} ${percentOf(share)}%`)
    .join('，')}${jobs}`;
}
