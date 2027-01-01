/**
 * What an obligation is, what becomes of it and what an agreement in force stands at, in words,
 * from the side of whoever reads. Reads committed state only.
 */
import type { Obligation } from '@aivilization/agreements';
import { parseEnterprisePartyId, TOWN_PARTY } from '@aivilization/world';
import { wagesOwedCents } from '../enterprise/firmDues';
import { residentIdentity } from '../residentIdentity';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { timeText, yuanText } from '../units/humanUnits';
import { partyIdsFor } from './agreementPolicy';
import { recurringOf, recurringText, type Recurring } from './regularCharges';

export type Names = (id: string) => string;
export const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** The parties as `viewer` reads them: themselves 你, a firm they run 你的「…」. */
export function namesOf(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  viewer: string,
): Names {
  const run = new Set(partyIdsFor(state, viewer));
  // Name and ID, as the dossier writes people: a name alone was taken for another resident's.
  return (id) => {
    if (id === viewer) return '你';
    const entId = parseEnterprisePartyId(id);
    if (entId !== undefined) {
      const ent = state.world.enterprises[entId];
      if (ent === undefined) return id;
      return run.has(id) ? `你的「${ent.name}」` : `${ent.name}（${entId}）`;
    }
    if (id === TOWN_PARTY) return '镇公共账户（public）';
    const firm = state.world.enterprises[id];
    if (firm !== undefined) return `${firm.name}（${id}）`;
    const display = residentIdentity(state, manifest, id)?.displayName;
    return display === undefined || display === id ? id : `${display}（${id}）`;
  };
}

export function obligationWhat(o: Obligation, name: Names): string {
  return o.content.kind === 'money'
    ? `${o.content.deposit === true ? '押金 ' : ''}${yuanText(o.content.amountCents)}`
    : o.content.kind === 'goods'
      ? `${o.content.commodity} ${o.content.quantity}${o.content.stays === true ? '（货还是交货人的）' : ''}`
      : o.content.kind === 'wages'
        ? `${name(o.content.enterpriseId)}欠下的工钱`
        : `「${clip(o.content.text, 40)}」`;
}

/** What was paid of it before, as part of the same sum: nothing where nothing was. */
export function paidText(o: Obligation, payer: string): string {
  if (o.paidCents === undefined) return '';
  const isDebt = o.content.kind === 'money';
  const rest = isDebt ? o.status !== 'fulfilled' : o.priceCents !== undefined;
  const more = rest ? '，这是剩下的' : isDebt ? '' : '，不再付了';
  return `（${payer}以前已经付过 ${yuanText(o.paidCents)}${more}）`;
}

/** How the one who did the work, or is to be paid for it, goes on when nobody confirms it. */
const pressFor = (o: Obligation, name: Names): string =>
  `可以当面或发私信催${name(o.creditorId)}确认；说不通就请法官定：court_case(action="file", against="${o.id}", text="<做了什么、对方怎么说、要多少钱>")，立案费不用先交，谁输谁出；不要这笔钱了就 respond_agreement(ref_id="${o.id}", answer="forgive")`;

/**
 * What becomes of an obligation, from the debtor's or creditor's side: money and goods settle at
 * their due instant when they can, a deed when it is confirmed. Said wherever a resident sees one:
 * live run 2's only repeated payment was an accepted wage paid by the town at its due time and then
 * given three more times by a debtor who did not know.
 */
export function dueText(
  o: Obligation,
  /** Whether the viewer is the one who owes it. */
  owes: boolean,
  name: Names,
  day: number,
  now: number,
  /** Whether the viewer has the money for it now. */
  canPay = false,
  /** Whether it is one of several, and which. */
  recurring?: Recurring,
  /** Of wages: what of them is owed now, where that is known. */
  owedCents?: number,
  /** Whether the firm has the cash for them. */
  hasCash = false,
): string {
  const due = timeText(o.dueAt, day);
  const debtor = name(o.debtorId);
  const creditor = name(o.creditorId);
  const price =
    o.priceCents === undefined ? undefined : `${yuanText(o.priceCents)}${paidText(o, creditor)}`;
  // Nobody's clock settles a deed: whoever it was promised to says whether it was done.
  if (o.content.kind === 'deed') {
    const over = o.dueAt <= now;
    if (owes)
      return over && price !== undefined
        ? `${due} 已到期，${creditor}还没确认，所以 ${price}还没付；不会自动付，也没有作废。${pressFor(o, name)}`
        : `${over ? `${due} 已到期，等${creditor}确认做到没有` : `${due} 前照说好的去做就行，不用另外办手续；做到没有由${creditor}确认`}${price === undefined ? paidText(o, creditor) : `，一确认 ${price}就付给你`}`;
    return `${over ? `${due} 已到期，等你确认` : `${due} 到期；做完了你随时可以确认`}：做到了就 respond_agreement(ref_id="${o.id}", answer="confirm")${price === undefined ? paidText(o, creditor) : `，${price}当场付给${debtor}`}；没做到就跟${debtor}说清楚${price === undefined ? '' : '，镇上不会自动付这笔钱，对方不服可以请法官定'}`;
  }
  const what = obligationWhat(o, name);
  if (o.content.kind === 'wages') {
    const { enterpriseId, everyMs, until } = o.content;
    const often = o.dueAt >= until ? '最后一次' : `每 ${everyMs / day} 天一次`;
    const now =
      owedCents === undefined
        ? ''
        : owedCents === 0
          ? '；到现在的都付清了，不欠'
          : `；眼下还欠${owes ? creditor : '你'} ${yuanText(owedCents)}`;
    const press =
      owes || !(owedCents! > 0)
        ? ''
        : `${hasCash ? '，可以领欠薪 job_employment(action="claim_wage")，或起诉' : '，店里现在没钱付，一有钱就自动补上；也可以起诉'} court_case(action="file", against="${o.id}", text="<欠了多少、要法官怎么判>")`;
    return `工钱是干完活就从${name(enterpriseId)}的现金里付；发薪日 ${due}（${often}）只补还没付的，过了宽限期补不上记欠薪违约${now}${press}`;
  }
  const accounts = parseEnterprisePartyId(o.debtorId) ?? parseEnterprisePartyId(o.creditorId);
  if (o.content.kind === 'goods') {
    const where = accounts === undefined ? '你们在同一处时' : '';
    const money = price === undefined ? paidText(o, creditor) : `，同时${creditor}付 ${price}`;
    return `${due} 到期${where}${debtor}自动交给${creditor} ${what}${money}，不用再办；${price === undefined ? '货不够' : '货或钱不够'}就在宽限期里再试${owes ? `，过了宽限期还没有货记你违约` : ''}`;
  }
  const often = `${paidText(o, debtor)}${recurringText(recurring, day)}`;
  return owes
    ? `${due} 到期时镇上自动从${accounts === undefined ? '你账上' : `${debtor}账上`}付 ${what} 给${creditor}${often}；不用再给，钱不够就在宽限期里再试，过了宽限期记违约。${canPay ? `想提前还：respond_agreement(ref_id="${o.id}", answer="pay")` : ''}`
    : `${due} 到期时镇上自动从${debtor}账上付给${creditor} ${what}${often}`;
}

/** What becomes of one obligation, as `viewer` reads it. */
export const obligationText = (
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  o: Obligation,
  viewer: string,
  day: number,
): string =>
  dueText(
    o,
    partyIdsFor(state, viewer).includes(o.debtorId),
    namesOf(state, manifest, viewer),
    day,
    state.world.clock.now,
    false,
    recurringOf(state.agreements, o),
    owedOn(state, o),
    hasCashFor(state, o),
  );

/** Whether a firm has cash for wages it owes: what there is goes to whoever claims it. */
export const hasCashFor = ({ world }: OpenSocietyState, { content }: Obligation): boolean =>
  content.kind === 'wages' && Math.floor(world.enterprises[content.enterpriseId]?.balance ?? 0) > 0;

/** What a payday has to settle, as things stand; undefined: it is no payday. */
export const owedOn = (
  state: OpenSocietyState,
  { content, creditorId }: Obligation,
): number | undefined =>
  content.kind === 'wages' ? wagesOwedCents(state, content.enterpriseId, creditorId) : undefined;

/**
 * What an agreement in force stands at: what was done under it last and what the town moved for it,
 * and what comes next. Its words are its parties'; "货到付款" does not say who hands the money over.
 */
export function agreementStandsAt(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  obligations: readonly Obligation[],
  viewer: string,
  day: number,
): string {
  const name = namesOf(state, manifest, viewer);
  const last = obligations
    .filter(
      ({ status, closedAt, content }) =>
        status === 'fulfilled' && closedAt !== undefined && content.kind !== 'wages',
    )
    .reduce<
      Obligation | undefined
    >((a, b) => (a === undefined || b.closedAt! >= a.closedAt! ? b : a), undefined);
  const next = obligations
    .filter(({ status }) => status === 'open')
    .reduce<
      Obligation | undefined
    >((a, b) => (a === undefined || b.dueAt < a.dueAt ? b : a), undefined);
  const parts: string[] = [];
  if (last !== undefined) {
    const debtor = name(last.debtorId);
    const creditor = name(last.creditorId);
    const price = last.priceCents;
    const before = paidText(last, last.content.kind === 'money' ? debtor : creditor);
    const did =
      last.content.kind === 'money'
        ? `${debtor}已经付给${creditor} ${obligationWhat(last, name)}`
        : last.content.kind === 'goods'
          ? `${debtor}已经把${obligationWhat(last, name)} 交给${creditor}`
          : `${debtor}做到了${obligationWhat(last, name)}`;
    // What the employer of a deed could not pay at once is a debt of its own.
    const paid = price !== undefined && !obligations.some(({ id }) => id === `${last.id}.pay`);
    parts.push(
      `上一次 [${last.id}] 在 ${timeText(last.closedAt!, day)} 办完：${did}${paid ? `，${creditor}也已经付了 ${yuanText(price)}` : ''}${before}`,
    );
  }
  if (next !== undefined)
    parts.push(
      `${next.content.kind === 'wages' ? '' : '下一次 '}[${next.id}]：${obligationText(state, manifest, next, viewer, day)}`,
    );
  return parts.length === 0 ? '' : `（${parts.join('；')}）`;
}
