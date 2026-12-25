/**
 * What a resident wrote down with their own hand, carried whole into the opening of a folded or a
 * new conversation. The town's records bring back what is signed and owed; a wage settled by word,
 * a promise of work, a lesson paid for stand nowhere else. Newest first as far as they fit, told
 * oldest first, since a later note may settle an earlier one; what the kept steps still say is left
 * to them.
 */
import type { ChatMessage } from '@aivilization/llm';
import { estimateTokens } from '../brainInput/tokens';
import type { WorkingMemory } from './workingMemory';

const NOTES_TOKENS = 1_500;

export function ownNotesText(
  memory: Pick<WorkingMemory, 'jots' | 'intentions'> | undefined,
  kept: readonly ChatMessage[],
): string {
  if (memory === undefined) return '';
  const said = kept.map((one) => JSON.stringify(one)).join('\n');
  const isSaid = (text: string) => said.includes(JSON.stringify(text).slice(1, -1));
  const noted = memory.jots.map((one) => ({
    at: one.at,
    text: one.text,
    line: `[J${one.seq}]${one.atLabel === undefined ? '' : ` ${one.atLabel}`} ${one.text}${one.when === undefined ? '' : `（到时提醒：${one.when}）`}`,
  }));
  const planned = (memory.intentions ?? [])
    .filter(({ status }) => status === 'active')
    .filter(({ text }) => !noted.some((one) => one.text === text))
    .map((one) => ({ at: one.createdAt, text: one.text, line: `[${one.id}] 打算：${one.text}` }));
  const lines: string[] = [];
  let left = NOTES_TOKENS;
  let older = 0;
  for (const { text, line } of [...noted, ...planned].sort((a, b) => b.at - a.at)) {
    if (isSaid(text)) continue;
    const flat = line.replace(/\s*\n+\s*/gu, ' / ');
    const cost = estimateTokens(flat) + 1;
    if (older > 0 || cost > left) {
      older += 1;
      continue;
    }
    left -= cost;
    lines.unshift(flat);
  }
  return lines.length === 0
    ? ''
    : `\n\n【我亲手记下的】先记的在前，后面的可能已经改了前面的${older === 0 ? '' : `；更早还有 ${older} 条，recall_memory 可翻`}\n${lines.join('\n')}`;
}
