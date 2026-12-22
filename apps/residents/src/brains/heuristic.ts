import { callsSince, latestSelf, succeeded, tableRows } from './perception';
import { reply, type BrainInput, type BrainReply } from './zeroIntelligence';

/**
 * `heuristic-v2`: the floor any cognition has to beat. Hungry → eat, else buy rice; tired or night
 * → sleep; no job → apply for the best-paid opening listed; working hours → work. When the town
 * says to go somewhere first, it goes there and tries again on arrival. Then it waits.
 */
const HUNGRY = 45;
const TIRED = 30;
const wait = (until: string): BrainReply =>
  reply('wait_until', { summary: 'heuristic-v2', until_time: until });

export function heuristic({ messages, position }: BrainInput): BrainReply {
  const self = latestSelf(messages);
  const calls = callsSince(messages, position.wakeAt);
  const last = calls.at(-1);
  if (self === undefined || calls.length >= 8) return wait('2 小时后');
  if (last?.name === 'go_to') return wait(succeeded(last.answer) ? '1 小时后' : '2 小时后');
  // A refusal that says where the act can be done.
  const place = last && /go_to\(destination="([^"<]+)"/u.exec(last.answer)?.[1];
  if (place !== undefined && !succeeded(last!.answer))
    return reply('go_to', { destination: place });
  const tried = new Set(calls.map(({ name }) => name));

  if (self.satiety < HUNGRY) {
    const bought = calls.some(({ name, answer }) => name === 'market_buy' && succeeded(answer));
    if (!tried.has('eat_or_use')) return reply('eat_or_use', { item: '食物' });
    if (last?.name === 'eat_or_use' && !succeeded(last.answer) && !bought)
      return reply('market_buy', { item_or_offer_id: '大米', quantity: 2 });
    if (last?.name === 'market_buy' && bought) return reply('eat_or_use', { item: '食物' });
  }
  const night = self.hour >= 22 || self.hour < 6;
  if (night || self.energy < TIRED)
    return tried.has('sleep_or_rest')
      ? wait(night ? '明天 07:00' : '3 小时后')
      : reply('sleep_or_rest', { action: 'sleep' });
  if (!self.employed) {
    const jobs = calls.find(({ name }) => name === 'query_table');
    if (jobs === undefined) return reply('query_table', { topic: 'jobs', scope: 'open' });
    const [best] = tableRows(jobs.answer)
      .filter((row) => row.enterprise_id && Number(row.open_slots) > 0 && row.eligible === 'true')
      .sort((a, b) => Number(b.wage_offer_yuan) - Number(a.wage_offer_yuan));
    if (best !== undefined && !tried.has('job_employment'))
      return reply('job_employment', { action: 'apply', firm_id: best.enterprise_id });
  } else if (self.hour >= 8 && self.hour < 18 && !tried.has('work_shift'))
    return reply('work_shift', { action: 'start', hours: 4 });
  return wait('2 小时后');
}
