import { earnedPayrollArrears, type EnterpriseState } from '@aivilization/enterprise';
import { enterprisePartyId } from '@aivilization/world';
import { yuanText } from '../units/humanUnits';
import type { QueryContext } from './queryContext';
import { outsideAskCents } from './sourcing';

/**
 * How a firm gets a good it lacks, as a call whoever runs it can make now: as much as its till pays
 * for, and where the till is empty, that its money comes first. Wages still owed, and debts whose day
 * has come, are paid out of whatever comes in before anything is bought of it.
 */
export function restockHint(
  c: QueryContext,
  firm: Pick<EnterpriseState, 'enterpriseId' | 'balance' | 'ownerAgentId' | 'earnedPayroll'>,
  commodity: string,
  wanted: number,
): string {
  const { enterpriseId: id, balance } = firm;
  const ask = outsideAskCents(c, commodity);
  if (ask === undefined)
    return `口岸不卖${commodity}，镇上谁在卖见 query_table(topic="market", filter="${commodity}")`;
  // The port sells whole units.
  const quantity = Math.max(1, Math.ceil(wanted));
  // The price shown is rounded to a cent, what is paid is not.
  const affordable = Math.min(quantity, Math.floor(balance / (ask + 0.5)));
  if (affordable >= 1)
    return `port_trade(action="import", commodity="${commodity}", quantity=${affordable}, as_enterprise_id="${id}")${affordable < quantity ? `，店里的钱 ${yuanText(balance)} 只够买这么多` : ''}`;
  const owed = firm.earnedPayroll === undefined ? 0 : earnedPayrollArrears(firm.earnedPayroll);
  const { agreements, world } = c.state;
  const due = Object.values(agreements?.obligations ?? {}).reduce(
    (sum, { status, debtorId, dueAt, content }) =>
      status === 'open' &&
      content.kind === 'money' &&
      dueAt <= world.clock.now &&
      debtorId === enterprisePartyId(id)
        ? sum + content.amountCents
        : sum,
    0,
  );
  const least = Math.ceil((ask + 0.5 + owed + due - balance) / 100);
  const short = `店里只有 ${yuanText(balance)}，买不起一份${commodity}（口岸现价 ${yuanText(ask)}）${owed === 0 ? '' : `；店里还欠工钱 ${yuanText(owed)}，加进去的钱先还它`}${due === 0 ? '' : `；店里有 ${yuanText(due)} 的账到期了，镇上见钱就先划走`}`;
  if (String(firm.ownerAgentId) !== c.actorId) return `${short}，要等老板往店里加钱`;
  const own = c.state.world.agents[c.actorId]?.balance ?? 0;
  return own < least * 100
    ? `${short}，你自己手上的 ${yuanText(own)} 补进去也不够`
    : `${short}，先往店里加钱，至少 ${least} 元：manage_enterprise(action="fund", firm_id="${id}", amount_yuan=${least})`;
}
