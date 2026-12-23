import type { EnterpriseState } from '@aivilization/enterprise';
import { yuanText } from '../units/humanUnits';
import type { QueryContext } from './queryContext';
import { outsideAskCents } from './sourcing';

/**
 * How a firm gets a good it lacks, as a call whoever runs it can make now: as much as its till pays
 * for, and where the till is empty, that its money comes first.
 */
export function restockHint(
  c: QueryContext,
  firm: Pick<EnterpriseState, 'enterpriseId' | 'balance' | 'ownerAgentId'>,
  commodity: string,
  quantity: number,
): string {
  const { enterpriseId: id, balance } = firm;
  const ask = outsideAskCents(c, commodity);
  if (ask === undefined)
    return `口岸不卖${commodity}，镇上谁在卖见 query_table(topic="market", filter="${commodity}")`;
  // The price shown is rounded to a cent, what is paid is not.
  const affordable = Math.min(quantity, Math.floor(balance / (ask + 0.5)));
  if (affordable >= 1)
    return `port_or_intertown_trade(action="import", commodity="${commodity}", quantity=${affordable}, as_enterprise_id="${id}")${affordable < quantity ? `，店里的钱 ${yuanText(balance)} 只够买这么多` : ''}`;
  const short = `店里只有 ${yuanText(balance)}，买不起一份${commodity}（口岸现价 ${yuanText(ask)}）`;
  if (String(firm.ownerAgentId) !== c.actorId) return `${short}，要等老板往店里加钱`;
  const own = c.state.world.agents[c.actorId]?.balance ?? 0;
  return own + balance <= ask
    ? `${short}，你自己手上的 ${yuanText(own)} 补进去也不够`
    : `${short}，先往店里加钱：manage_enterprise(action="fund", firm_id="${id}", amount_yuan=<金额>)`;
}
