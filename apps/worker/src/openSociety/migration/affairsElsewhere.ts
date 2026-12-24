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
  return shown.map(({ townId, affair, moneySent }) => {
    const { withName } = affair;
    const town = civTownText(state.world, townId);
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
        : `transfer_pay(to_account="${affair.withId}", amount_yuan=${affair.amountCents / 100})`;
    return affair.defaulted === true
      ? `${owes}，已经违约${early === '' ? '' : `；要还：${early}`}`
      : `${owes}，到时自动从你手里汇过去${early === '' ? '' : `；想提前还：${early}`}`;
  });
}
