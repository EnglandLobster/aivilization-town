/** The habits somebody keeps, in words: what each does, and by what it is meant when they change it. */
import { yuanForDisplay } from '@aivilization/economy';
import { labelOfGood } from '../industry/goodNames';
import type { OpenSocietyState } from '../types';
import type { ResidentRoutine } from './routineTypes';

export const KIND_WORDS = {
  sleep: '睡觉',
  eat: '吃饭',
  'commute-work': '上工',
  buy: '自动买',
} as const;
export type HabitKind = keyof typeof KIND_WORDS;
export const isHabitKind = (kind: string): kind is HabitKind => Object.hasOwn(KIND_WORDS, kind);

/** Those they have now, running or not. */
export const habitsOf = (state: OpenSocietyState, actorId: string): readonly ResidentRoutine[] =>
  (state.residents[actorId]?.routines ?? []).filter(
    ({ status, spec }) => status !== 'cancelled' && isHabitKind(spec.kind),
  );

export function habitText(
  state: OpenSocietyState,
  { spec, status }: ResidentRoutine,
  placeName: (id: string) => string,
): string {
  const name = (good: string) => labelOfGood(state.world, good);
  const most = (cents: number | undefined) =>
    cents === undefined ? '' : `，每份不超过 ${yuanForDisplay(cents)} 元`;
  const what = (() => {
    switch (spec.kind) {
      case 'sleep':
        return `${'at' in spec.trigger ? spec.trigger.at : `精力低于 ${spec.trigger.energyBelow}`} 睡到 ${spec.until}`;
      case 'eat':
        return `饱腹低于 ${spec.whenSatietyBelow} 就吃，先吃${spec.foods.map(({ commodity }) => name(commodity)).join('、')}；手里和家里都没有就去买${most(spec.maxUnitPrice)}`;
      case 'commute-work':
        return `${spec.leaveAt} 去${placeName(spec.placeId)}上工到 ${spec.workUntil}`;
      case 'buy':
        return `${name(spec.commodity)}少于 ${spec.whenBelow} 份就买到 ${spec.upTo} 份${most(spec.maxUnitPrice)}`;
      default:
        return spec.kind;
    }
  })();
  const kind = isHabitKind(spec.kind) ? KIND_WORDS[spec.kind] : spec.kind;
  const which =
    spec.kind === 'buy'
      ? `, item="${name(spec.commodity)}"`
      : spec.kind === 'commute-work'
        ? `, place_id="${spec.placeId}"`
        : '';
  return `${kind}（kind="${spec.kind}"${which}）：${what}${
    status === 'paused' ? '【停着】' : status === 'draft' ? '【还没开始，resume 就开始】' : ''
  }`;
}
