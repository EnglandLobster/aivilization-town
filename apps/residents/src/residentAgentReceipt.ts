/**
 * What the model reads as a tool's answer: short plain text for something done, TSV tables for
 * something read, and for a refusal the reason, the next step and what to choose from.
 */
import type { ResidentAgentToolOutcome } from './residentAgentTools';

type Receipt = { readonly ok: boolean; readonly content: string };
type Row = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Row =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isScalar = (value: unknown) => value === null || typeof value !== 'object';
const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

/** One value on one line. Empty for nothing, so empty columns and facts drop out. */
function cell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.replace(/[\t\r\n]+/gu, ' ').trim();
  if (Array.isArray(value))
    return value
      .map(cell)
      .filter((item) => item !== '')
      .join(value.every(isScalar) ? ',' : '; ');
  if (isRecord(value)) return facts(value).join(' ');
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
}

const facts = (record: Row): string[] =>
  Object.entries(record).flatMap(([key, value]) => {
    const shown = cell(value);
    return shown === '' ? [] : [`${key}=${shown}`];
  });

function table(rows: readonly unknown[]): string {
  const records = rows.filter(isRecord);
  if (records.length === 0) return rows.map((row) => `- ${cell(row)}`).join('\n');
  const columns = [...new Set(records.flatMap((row) => Object.keys(row)))].filter((column) =>
    records.some((row) => cell(row[column]) !== ''),
  );
  return [
    columns.join('\t'),
    ...records.map((row) => columns.map((column) => cell(row[column])).join('\t')),
  ].join('\n');
}

/** Scalars on one line, then one table per list; a map of records is a table keyed by `key`. */
export function formatQueryTable(data: unknown, args: Row): string {
  const scalars: string[] = [];
  const tables: string[] = [];
  let rows = 0;
  const addTable = (name: string, list: readonly unknown[]) => {
    rows += list.length;
    tables.push(`## ${name} (${list.length})\n${table(list)}`);
  };
  for (const [name, value] of Object.entries(isRecord(data) ? data : { rows: data })) {
    if (name === 'topic' || cell(value) === '') continue;
    if (Array.isArray(value)) addTable(name, value);
    else if (isRecord(value) && Object.values(value).every(isRecord))
      addTable(
        name,
        Object.entries(value).map(([key, row]) => ({ key, ...(row as Row) })),
      );
    else if (isRecord(value)) scalars.push(`${name}: ${cell(value)}`);
    else scalars.push(`${name}=${cell(value)}`);
  }
  const body = [...(scalars.length === 0 ? [] : [scalars.join(' | ')]), ...tables];
  const asked = facts(args).join(' ');
  return `${body.length === 0 ? '(没有记录)' : body.join('\n\n')}\n<system>${asked} rows=${rows}</system>`;
}

/** Details of a committed record that tell the one who acted nothing new. */
const NOT_NEWS =
  /^(?:status=(?:completed|in-progress)|(?:kind|at|counter|delivery_mode|delivered_at|buyer_id|seller_id|actor_id|payer_id|author_id|owner_id|created_at|updated_at|path)=.*)$/u;

/** What a call did, in the town's words, then the IDs and figures those words leave out. */
export function formatDone(
  tool: string,
  data: unknown,
  effects: readonly string[],
  args: Readonly<Record<string, unknown>> = {},
): string {
  const given = new Set(Object.values(args).map(String));
  const said = effects.join('\n');
  const rest = isRecord(data)
    ? Object.entries(data)
        .filter(([, value]) => isScalar(value) && typeof value !== 'boolean')
        .map(([key, value]) => ({ key, shown: cell(value) }))
        .filter(({ shown }) => shown !== '' && !said.includes(shown) && !given.has(shown))
        .map(({ key, shown }) => `${key}=${shown}`)
        .filter((detail) => said === '' || !NOT_NEWS.test(detail))
        .slice(0, 8)
    : cell(data) === ''
      ? []
      : [cell(data)];
  const lines = [...effects, ...(rest.length === 0 ? [] : [rest.join(', ')])];
  return lines.length === 0 ? `${tool} 完成。` : lines.join('\n');
}

export function formatRefusal(answer: Row): string {
  const code = textOf(answer.error) ?? 'refused';
  const lines = [`Error [${code}]: ${textOf(answer.message) ?? code}`];
  const next = textOf(answer.next);
  if (next !== undefined) lines.push(`Next: ${next}`);
  const candidates = Array.isArray(answer.candidates) ? answer.candidates.filter(isRecord) : [];
  if (candidates.length > 0) {
    lines.push('Candidates:');
    for (const { id, name, detail } of candidates.slice(0, 12)) {
      const label = [name, detail].map(cell).filter((part) => part !== '' && part !== id);
      lines.push(label.length === 0 ? `- ${cell(id)}` : `- ${cell(id)}: ${label.join(' · ')}`);
    }
    if (candidates.length > 12) lines.push(`- …还有 ${candidates.length - 12} 个`);
  }
  const current = isRecord(answer.current)
    ? facts(Object.fromEntries(Object.entries(answer.current).filter(([, v]) => isScalar(v))))
    : [];
  if (current.length > 0) lines.push(`Current: ${current.slice(0, 8).join(', ')}`);
  return lines.join('\n');
}

export function formatTownReceipt(tool: string, answer: unknown, args: Row): Receipt {
  if (!isRecord(answer))
    return formatLocalError(
      'invalid-response',
      `${tool} 的回音读不懂，不知道办成了没有。`,
      '先用 query_table 看看结果，再决定要不要重试。',
    );
  if (answer.ok !== true) return { ok: false, content: formatRefusal(answer) };
  if (tool === 'query_table') return { ok: true, content: formatQueryTable(answer.data, args) };
  const effects = Array.isArray(answer.effects)
    ? answer.effects.filter((line): line is string => typeof line === 'string')
    : [];
  return { ok: true, content: formatDone(tool, answer.data, effects, args) };
}

export const formatLocalError = (
  error: string,
  message: string,
  next: string,
): { readonly ok: false; readonly content: string } => ({
  ok: false,
  content: formatRefusal({ error, message, next }),
});

/** One memory as the resident reads it; where it is stored and how it was found stay in the log. */
const memoryRow = (item: Row): Row => ({
  ref: item.ref,
  at: item.at,
  text: item.text,
  source: textOf(item.provenanceLabel)?.replace(/^〔来源：|〕$/gu, ''),
  when: item.when,
  status: item.status,
  note: item.stale,
});

/** The memory session answers in JSON (its own log keeps that form); the model reads text. */
export function formatLocalReceipt(
  tool: 'recall_memory' | 'remember_note',
  outcome: Pick<ResidentAgentToolOutcome, 'ok' | 'content'>,
): Receipt {
  const answer = JSON.parse(outcome.content) as Row;
  if (!outcome.ok) return { ok: false, content: formatRefusal(answer) };
  if (tool === 'remember_note')
    return {
      ok: true,
      content: `记下了${textOf(answer.ref) === undefined ? '' : `（${textOf(answer.ref)}）`}。${textOf(answer.reminder) ?? ''}`,
    };
  const items = (Array.isArray(answer.items) ? answer.items : []).filter(isRecord).map(memoryRow);
  const total = typeof answer.total === 'number' ? answer.total : items.length;
  const extra = [
    ...(typeof answer.nextOffset === 'number'
      ? [`还有 ${cell(answer.remaining)} 条，加 offset=${answer.nextOffset} 接着看`]
      : []),
    ...[textOf(answer.hint) ?? []].flat(),
  ].join(' | ');
  return {
    ok: true,
    content: `${items.length === 0 ? '没有想起相关的事。' : table(items)}${extra === '' ? '' : `\n${extra}`}\n<system>rows=${items.length} total=${total}</system>`,
  };
}

/** The code of a refusal the model was shown. */
export const refusalCode = (content: string): string | undefined =>
  /^Error \[([^\]]+)\]:/u.exec(content)?.[1];
