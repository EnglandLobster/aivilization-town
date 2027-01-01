/** What somebody reads of what they have not settled in the towns they come from. */
import { affairsElsewhereOf, civTownText } from '@aivilization/world';
import { formatTownTime } from '../aiNative/selfHeal';
import type { OpenSocietyState } from '../types';
import { yuanText } from '../units/humanUnits';

export function affairsElsewhereLines(
  state: OpenSocietyState,
  actorId: string,
  dayMs: number,
): readonly string[] {
  const all = affairsElsewhereOf(state.world, actorId);
  // Of a rent that runs for months, the next one: the rest only as many.
  const next = new Map<string, { id: string; dueAt: number; more: number }>();
  for (const { townId, affair } of all) {
    if (affair.kind !== 'debt' || affair.defaulted === true) continue;
    const key = `${townId}|${affair.withId ?? affair.withName}`;
    const first = next.get(key);
    next.set(
      key,
      first === undefined
        ? { id: affair.id, dueAt: affair.dueAt, more: 0 }
        : affair.dueAt < first.dueAt
          ? { id: affair.id, dueAt: affair.dueAt, more: first.more + 1 }
          : { ...first, more: first.more + 1 },
    );
  }
  const shown = all.filter(
    ({ townId, affair }) =>
      affair.kind !== 'debt' ||
      affair.defaulted === true ||
      next.get(`${townId}|${affair.withId ?? affair.withName}`)?.id === affair.id,
  );
  return shown.map(({ townId, affair, moneySent, answered }) => {
    const town = civTownText(state.world, townId);
    if (affair.kind === 'left-there')
      return `你在${town}放着 ${Object.entries(affair.goods)
        .map(([good, held]) => `${good} ${Math.round(held * 100) / 100}`)
        .join('、')}，人到了那边才用得上、卖得了`;
    const { withName } = affair;
    const ref = `${townId}/${affair.id}`;
    const say = (answer: string) => `respond_agreement(ref_id="${ref}", answer="${answer}")`;
    const onItsWay = answered === undefined ? undefined : '。你已经答复，话在路上';
    if (affair.kind === 'offer') {
      const what = `[${ref}] ${affair.mine === true ? `你在${town}向 ${withName} 提的` : `${town}的 ${withName} 提议`}「${affair.text}」：${affair.terms}。${formatTownTime(affair.expiresAt, dayMs)} 前答复`;
      return `${what}${
        onItsWay ??
        (affair.mine === true
          ? `，还没有答复；不提了：${say('withdraw')}`
          : affair.signedThere === true
            ? `。要人在那边才签得了：go_to(destination="${townId}")；不答应：${say('decline')}`
            : `。答应：${say('accept')}${affair.paysCents === undefined ? '' : `，当场要付的 ${yuanText(affair.paysCents)}随信汇去`}；不答应：answer="decline"`)
      }`;
    }
    if (affair.kind === 'delivery') {
      const goods = `${affair.commodity} ${affair.quantity}`;
      const when = formatTownTime(affair.dueAt, dayMs);
      const price = affair.priceCents === 0 ? '' : `，货款 ${yuanText(affair.priceCents)}`;
      return affair.gives
        ? `[${ref}] ${when} 你要发给${town}的 ${withName} ${goods}${price}：到时从你店里或手里自动装车，货装上车钱就到，货备足就行`
        : `[${ref}] ${when} ${town}的 ${withName} 发给你 ${goods}${price}：到时连运费自动从你的账上付，货走货车来，钱备足就行`;
    }
    if (affair.kind === 'deed') {
      const pay =
        affair.priceCents === undefined ? '' : `，做到了付 ${yuanText(affair.priceCents)}`;
      const when = formatTownTime(affair.dueAt, dayMs);
      return `[${ref}] ${affair.does ? `你答应${town}的 ${withName}` : `${town}的 ${withName} 答应你`} ${when} 前做到「${affair.text}」${pay}${
        onItsWay ?? (affair.does ? '；做到了由对方确认' : `；做到了：${say('confirm')}`)
      }`;
    }
    if (affair.kind === 'case')
      return `你在${town}有官司 ${affair.id}：${
        affair.role === 'filer' ? `你告 ${withName}` : `${withName} 告你`
      }，「${affair.claim}」，在那边审`;
    const due = `${yuanText(affair.amountCents)}，${formatTownTime(affair.dueAt, dayMs)} 到期`;
    if (affair.kind === 'claim') return `${town}的 ${withName} 欠你 ${due}，还了会汇给你`;
    const more = next.get(`${townId}|${affair.withId ?? withName}`)?.more ?? 0;
    const owes = `你在${town}欠 ${withName} ${due}${
      affair.defaulted === true || more === 0 ? '' : `，后面还有 ${more} 笔没到期`
    }`;
    if (moneySent) return `${owes}，钱已经汇出`;
    const early =
      affair.withId === undefined
        ? ''
        : `transfer_pay(to_account="${affair.withId}", amount_yuan=${affair.amountCents / 100}, for_id="${ref}")`;
    return affair.defaulted === true
      ? `${owes}，已经违约${early === '' ? '' : `；要还：${early}`}`
      : `${owes}，到时自动从你手里汇过去${early === '' ? '' : `；想提前还：${early}`}`;
  });
}
