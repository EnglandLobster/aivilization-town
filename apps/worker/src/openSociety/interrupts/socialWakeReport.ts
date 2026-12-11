import type { OpenSocietyState, ResidentTurn } from '../types';

/**
 * The social side of brain cost (resident-harness-v2, module 4), for the administrator's report:
 * why residents woke (shares by reason), how long face-to-face conversations ran (lines per
 * conversation, median and p99), how many pairs met the cooldown and how many lines waited for an
 * ordinary wake, and reply wakes' calls. Read from committed turns, statements and attention
 * ledgers; it is never shown to residents. Tokens per wake are in the operator's brain ledger.
 */

/** A wake reason's category: `message`, `interrupt:in-person`, `free-activity`, … (IDs dropped). */
export function wakeReasonCategory(reason: string): string {
  const [head = reason, second] = reason.split(':');
  if (head === 'interrupt' && second !== undefined) return `interrupt:${second}`;
  return head;
}

const quantile = (sorted: readonly number[], q: number) =>
  sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]!;

export function socialWakeReport(
  state: OpenSocietyState,
  turns: readonly ResidentTurn[],
  conversationGapMs = 3_600_000,
) {
  const byReason = new Map<string, number>();
  let replyWakes = 0;
  let replyCalls = 0;
  for (const turn of turns) {
    const category = turn.replyWake === undefined ? wakeReasonCategory(turn.reason) : 'reply-wake';
    byReason.set(category, (byReason.get(category) ?? 0) + 1);
    if (turn.replyWake !== undefined) {
      replyWakes++;
      replyCalls += turn.calls;
    }
  }
  // A conversation: the lines between one pair with no gap longer than `conversationGapMs`.
  const byPair = new Map<string, number[]>();
  for (const statement of Object.values(state.inPerson?.statements ?? {}))
    for (const recipient of statement.recipientIds) {
      const pair = [statement.speakerId, recipient].sort().join('|');
      byPair.set(pair, [...(byPair.get(pair) ?? []), statement.at]);
    }
  const lines: number[] = [];
  for (const times of byPair.values()) {
    const sorted = [...times].sort((a, b) => a - b);
    let count = 1;
    for (let i = 1; i < sorted.length; i++)
      if (sorted[i]! - sorted[i - 1]! > conversationGapMs) {
        lines.push(count);
        count = 1;
      } else count++;
    lines.push(count);
  }
  lines.sort((a, b) => a - b);
  const held: Record<string, number> = {};
  let cooledListeners = 0;
  for (const resident of Object.values(state.residents)) {
    const ledger = resident.attention?.replyWake;
    if (ledger === undefined) continue;
    for (const [reason, count] of Object.entries(ledger.held))
      held[reason] = (held[reason] ?? 0) + (count ?? 0);
    if ((ledger.held['pair-cooldown'] ?? 0) > 0) cooledListeners++;
  }
  const total = turns.length;
  return {
    wakes: total,
    byReason: [...byReason]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'))
      .map(([reason, wakes]) => ({ reason, wakes, share: total === 0 ? 0 : wakes / total })),
    conversations: {
      count: lines.length,
      linesMedian: quantile(lines, 0.5),
      linesP99: quantile(lines, 0.99),
    },
    replyWakes: { wakes: replyWakes, meanCalls: replyWakes === 0 ? 0 : replyCalls / replyWakes },
    heldForOrdinaryWake: held,
    listenersWhoMetPairCooldown: cooledListeners,
  };
}
