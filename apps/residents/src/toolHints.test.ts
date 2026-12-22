/**
 * Everything the town tells a resident to do must be something the tool contract accepts.
 *
 * 1. A call written out, `tool(name=value, …)`, names a real tool, real arguments and a real action
 *    that uses them.
 * 2. A sentence in Chinese uses no other Latin word than the contract's own (tools, arguments,
 *    choices) and the few plain ones in `PLAIN_WORDS`. A retired tool named in prose (`用 recall 查`,
 *    `respond pay`) has no brackets for the first check to see; here it is simply an unknown word.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { expect, test } from 'vitest';
import { contractWords, inside, problemsOf, TOOLS, unknownWords } from './rehearsal/writtenCalls';

const REPO = resolve(import.meta.dirname, '../../..');
const SOURCES = [
  'apps/worker/src',
  'apps/residents/src',
  'packages/agreements/src',
  'packages/content/src',
  'packages/world/src',
  'packages/memory/src',
];

const sourceFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'dist' ? [] : sourceFiles(path);
    return /(?<!\.test)\.ts$/u.test(entry.name) ? [path] : [];
  });

test('every tool call a resident can read is one the contract accepts', () => {
  const wrong: string[] = [];
  let calls = 0;
  for (const file of SOURCES.flatMap((source) => sourceFiles(join(REPO, source)))) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/(?<![\w.$])([a-z]+(?:_[a-z]+)+)\(/gu)) {
      const written = inside(text, match.index + match[0].length - 1);
      if (written === undefined) continue;
      // A name that is no tool counts only when it is written the way a tool call is.
      if (!TOOLS.has(match[1]!) && !/^\s*[a-z_]+\s*=(?!=|>)/u.test(written)) continue;
      calls += 1;
      const problems = problemsOf(match[1]!, written);
      if (problems.length > 0) {
        const line = text.slice(0, match.index).split('\n').length;
        wrong.push(
          `${file.slice(REPO.length + 1)}:${line} ${match[1]}(${written.replace(/\s+/gu, ' ').slice(0, 160)}) — ${problems.join('; ')}`,
        );
      }
    }
  }
  expect(calls).toBeGreaterThan(200);
  expect(wrong).toEqual([]);
});

/** What a resident never reads: the operator's pages, reports and evaluations. */
const FOR_THE_OPERATOR =
  /\/(?:observer|observation|operator)\/|\/(?:observer|report|milestoneBrief|diversityReport|decisionTrace|memoryExam|memoryBriefCompare|ablationBench|replayBench|spontaneousCompare|spontaneousWordingFixtures)\.ts$/u;

/** The text of a string or template, with `\uE000` where a value is filled in. */
function textOf(node: ts.Node): string | undefined {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node))
    return node.head.text + node.templateSpans.map((span) => `\uE000${span.literal.text}`).join('');
  return undefined;
}

test('no sentence a resident reads names anything the contract does not have', () => {
  const known = contractWords();
  expect(unknownWords('（另有 3 条，用 recall 查）', known)).toEqual(['recall']);
  expect(unknownWords('想提前还用 respond pay', known)).toEqual(['respond']);
  expect(unknownWords('用 recall_memory 查〔about=\uE000〕', known)).toEqual([]);

  const wrong: string[] = [];
  for (const file of SOURCES.flatMap((source) => sourceFiles(join(REPO, source)))) {
    // The contract itself is the vocabulary; its descriptions are checked by the calls above.
    if (FOR_THE_OPERATOR.test(file) || file.endsWith('/toolContract.ts')) continue;
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
    const visit = (node: ts.Node): void => {
      const text = textOf(node);
      const words = text === undefined ? [] : unknownWords(text, known);
      // Residents act by calling tools; there is no menu to open.
      if (text?.includes('菜单') === true) words.push('菜单');
      if (words.length > 0) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        wrong.push(
          `${file.slice(REPO.length + 1)}:${line} ${words.join(', ')} — ${text!.replace(/\s+/gu, ' ').slice(0, 160)}`,
        );
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  expect(wrong).toEqual([]);
});
