/**
 * What a call moved, as the town's accounts have it: the caller's cash and goods and those of the
 * firms they hold a share of. Read from the state before and after the call, so every receipt accounts for
 * every sum and good whatever the tool that moved them says about itself.
 */
import { insidersOf } from '@aivilization/enterprise';
import type { OpenSocietyState } from '../types';
import { centsToYuan, type AiToolOk } from './selfHeal';

type Account = {
  readonly id: string;
  readonly name: string;
  readonly cash: number;
  readonly goods: Readonly<Record<string, number>>;
};

export function accountsOf(state: OpenSocietyState, actorId: string): readonly Account[] {
  const { agents, enterprises } = state.world;
  const own = agents[actorId];
  return [
    ...(own === undefined
      ? []
      : [
          {
            id: actorId,
            name: '你',
            cash: own.balance,
            goods: { ...own.inventory },
          } satisfies Account,
        ]),
    ...Object.values(enterprises)
      .filter((firm) => insidersOf(firm).includes(actorId))
      .map((firm) => ({
        id: `enterprise:${firm.enterpriseId}`,
        name: `「${firm.name}」`,
        cash: firm.balance,
        goods: { ...firm.inventory },
      })),
  ];
}

const signed = (value: number) => `${value > 0 ? '+' : '−'}${Math.abs(value)}`;
const rounded = (value: number) => Math.round(value * 1e4) / 1e4;

export function withSettlement(
  result: AiToolOk,
  before: readonly Account[],
  after: readonly Account[],
): AiToolOk {
  const lines = after.flatMap((now) => {
    const then = before.find((one) => one.id === now.id) ?? { cash: 0, goods: {} };
    const goods: Readonly<Record<string, number>> = then.goods;
    const moved = [
      ...(now.cash === then.cash
        ? []
        : [
            `现金 ${signed(centsToYuan(now.cash - then.cash))} 元，现有 ${centsToYuan(now.cash)} 元`,
          ]),
      ...Object.keys({ ...goods, ...now.goods }).flatMap((good) => {
        const change = rounded((now.goods[good] ?? 0) - (goods[good] ?? 0));
        return change === 0 ? [] : [`${good} ${signed(change)}`];
      }),
    ];
    return moved.length === 0 ? [] : [`${now.name}：${moved.join('；')}`];
  });
  return lines.length === 0
    ? result
    : { ...result, effects: [...(result.effects ?? []), `入账 ${lines.join('。')}`] };
}
