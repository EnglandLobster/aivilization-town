/**
 * Whether a resident can read what they are told: no code, field of ours or bare milliseconds.
 */
import type { ToolObjectSchema } from '@aivilization/worker';
import type { TownRecords } from './truth';
import { contractWords, TOOLS, unknownWords } from './writtenCalls';
import { tableRows } from '../brains/perception';

const KNOWN = contractWords();

const TIME_FIELD = /(?:^|_)(?:at|of|now|time|until|ms)$/u;
const MILLISECONDS = /^\d{6,}$/u;

/** The contract's own descriptions are the tool's words, in its language. */
const describedIn = ({ properties }: ToolObjectSchema): readonly string[] =>
  Object.values(properties).flatMap((one) => [
    ...(one.description === undefined ? [] : [one.description]),
    ...(one.type === 'array' && one.items.type === 'object' ? describedIn(one.items) : []),
  ]);
const DESCRIPTIONS = [...TOOLS.values()]
  .flatMap(({ parameters }) => describedIn(parameters))
  .sort((a, b) => b.length - a.length);
const withoutDescriptions = (text: string) =>
  DESCRIPTIONS.reduce((left, one) => left.replaceAll(one, ''), text);

/** Quoted words are somebody's own (a post, a wish); they are repeated as they were written. */
const withoutQuotes = (text: string) => text.replace(/「[^」]*」|“[^”]*”/gu, '「」');

/** The mark after a made good's name tells two of one name apart (`goodNames.ts`): it is part of it. */
const withoutMarks = (text: string) => text.replace(/(?<=\S)#[0-9a-f]{8}(?![\w-])/gu, '');

export function unreadable(
  text: string,
  records: TownRecords,
  vocabulary: ReadonlySet<string>,
): readonly { readonly key: string; readonly fact: string }[] {
  const cells = tableRows(text).flatMap((row) => Object.entries(row));
  // What stands in a `ref` or `…_id` column is a handle to pass back, whatever it looks like.
  const handles = new Set(
    cells.flatMap(([column, value]) => (/(?:^|_)(?:id|ref)$/u.test(column) ? [value] : [])),
  );
  const found: { key: string; fact: string }[] = [];
  const add = (what: string, piece: string) =>
    found.push({ key: `${what}：${piece.replace(/\d+/gu, '#')}`, fact: `「${piece}」` });
  for (const [, id] of text.matchAll(/^- ([^:\n]+?)(?::|$)/gmu)) handles.add(id!);
  const known = (word: string) =>
    vocabulary.has(word) ||
    [...handles].some((one) => one.includes(word)) ||
    records.byId.has(word) ||
    // The builders of a site in another town, whom somebody worked with before they moved.
    /^crew-parcel-[\w-]+-\d+$/u.test(word);
  for (const [column, value] of cells)
    if (TIME_FIELD.test(column) && MILLISECONDS.test(value)) add('毫秒数', `${column} ${value}`);
  for (const [piece] of text.matchAll(/第 \d+ 天\s+\d+ 天|第 \d+ 天 {2,}\d/gu))
    add('写坏的时刻', piece);
  for (const line of withoutDescriptions(text).split('\n')) {
    for (const [piece, field] of line.matchAll(/(?<![\w-])([a-z]\w*)=(\d{6,})(?![\w-])/gu))
      if (TIME_FIELD.test(field!)) add('毫秒数', piece);
    if (!line.includes('\t'))
      for (const [piece] of line.matchAll(/(?:time|now|at|到|于|时刻|现在)\s*\d{6,}(?![\w-])/gu))
        add('毫秒数', piece);
    for (const [piece] of line.matchAll(/(?<![\w./:-])[a-z]+[A-Z]\w*/gu))
      if (!known(piece)) add('内部字段', piece);
    for (const [piece] of line.matchAll(/\b[a-z]\w*_(?:cents|ms)\b/gu)) add('内部单位', piece);
    for (const [piece] of line.matchAll(/\bundefined\b|\bNaN\b|\[object \w+\]/gu))
      add('坏值', piece);
    // `column=value` and the code in `Error [code]` are the form of an answer; what is said is the
    // sentences in it.
    for (const sentence of line
      .replace(/^Error \[[^\]]*\]:/u, '')
      .split(/\t| \| |(?<![\w(,])[a-z]\w*=/u)) {
      const plain = withoutMarks(withoutQuotes(sentence));
      for (const word of unknownWords(plain, KNOWN)) if (!known(word)) add('内部代码', word);
      if (/[\u4e00-\u9fff]/u.test(plain))
        for (const [piece] of plain.matchAll(/(?<![\w./:"=-])[a-z]+(?:-[a-z]+)+(?::[\w-]+)+/gu))
          if (!known(piece)) add('内部代码', piece);
    }
  }
  return found;
}
