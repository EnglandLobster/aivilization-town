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
import { TOOL_ACTIONS, type ToolObjectSchema, type ToolPropertySchema } from '@aivilization/worker';
import { RESIDENT_TOOLS_WITH_FEEDBACK } from './residentAgentTools';

const REPO = resolve(import.meta.dirname, '../../..');
const SOURCES = [
  'apps/worker/src',
  'apps/residents/src',
  'packages/agreements/src',
  'packages/content/src',
  'packages/world/src',
  'packages/memory/src',
];
const TOOLS = new Map(RESIDENT_TOOLS_WITH_FEEDBACK.map((tool) => [tool.name, tool]));

const sourceFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'dist' ? [] : sourceFiles(path);
    return /(?<!\.test)\.ts$/u.test(entry.name) ? [path] : [];
  });

/** The text between the bracket at `open` and its match, or undefined when it never closes. */
function inside(text: string, open: number): string | undefined {
  let depth = 0;
  for (let at = open; at < Math.min(text.length, open + 900); at += 1) {
    if ('([{'.includes(text[at]!)) depth += 1;
    else if (')]}'.includes(text[at]!)) {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, at);
    }
  }
  return undefined;
}

function splitArguments(text: string): string[] {
  const parts: string[] = [''];
  let depth = 0;
  for (const char of text) {
    if ('([{'.includes(char)) depth += 1;
    else if (')]}'.includes(char)) depth -= 1;
    if (char === ',' && depth === 0) parts.push('');
    else parts[parts.length - 1] += char;
  }
  return parts.map((part) => part.trim()).filter((part) => part !== '');
}

/** What is wrong with one written call, if anything. */
function problemsOf(name: string, written: string): string[] {
  const tool = TOOLS.get(name);
  if (tool === undefined) return [`no tool ${name}`];
  const { properties } = tool.parameters;
  const problems: string[] = [];
  const given = new Map<string, string>();
  for (const part of splitArguments(written)) {
    // `…` and an interpolated tail stand for arguments chosen at run time.
    if (/^(?:…|\.\.\.|\$\{.*\})$/su.test(part)) continue;
    const match = /^([A-Za-z_]\w*)\s*=\s*(.+)$/su.exec(part);
    if (match === null) {
      problems.push(`not name=value: ${part}`);
      continue;
    }
    const [, key, value] = match as unknown as [string, string, string];
    given.set(key, value);
    const schema = properties[key];
    if (schema === undefined) problems.push(`no argument ${key}`);
    else if (schema.type === 'string' && schema.enum !== undefined) {
      const literal = /^\\?["']([^"'\\$<]+)\\?["']$/u.exec(value)?.[1];
      if (literal !== undefined && !literal.split('|').every((one) => schema.enum!.includes(one)))
        problems.push(`${key} cannot be ${literal}`);
    } else if (schema.type === 'string' && /^\d/u.test(value)) problems.push(`${key} is text`);
  }
  const table = (
    TOOL_ACTIONS as Readonly<
      Record<
        string,
        | {
            by: string;
            default?: string;
            actions: Readonly<
              Record<string, { required?: readonly string[]; optional?: readonly string[] }>
            >;
          }
        | undefined
      >
    >
  )[name];
  if (table !== undefined) {
    const chosen = given.get(table.by)?.replace(/[\\"']/gu, '') ?? table.default;
    const action = chosen === undefined ? undefined : table.actions[chosen];
    if (action !== undefined) {
      const usable = new Set([table.by, ...(action.required ?? []), ...(action.optional ?? [])]);
      for (const always of tool.parameters.required) usable.add(always);
      for (const key of given.keys())
        if (properties[key] !== undefined && !usable.has(key))
          problems.push(`${chosen} does not use ${key}`);
    } else if (chosen === undefined && given.size > 0) problems.push(`no ${table.by}`);
  }
  return problems;
}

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

/**
 * Latin words a sentence may use that are not the contract's. A tool or argument name never belongs
 * here: put it in the contract, or name the one that exists.
 */
const PLAIN_WORDS = new Set([
  // Notation and plain vocabulary.
  ...['ID', 'id', 'HH', 'MM', 'JSON', 'e.g', 'true', 'false', 'SKU', 'CPI', 'PPI', 'B2B', 'Bug'],
  // The parts of an answer, as the resident sees them.
  ...['Error', 'Next', 'Candidates', 'candidates', 'system-reminder', 'necessary-facts'],
  // Values a table shows or a policy takes, and the town's own names.
  ...['channel', 'paid', 'shipped', 'delivered', 'public', 'satiety', 'energy', 'health'],
  ...['county-clinic', 'county-office', 'haul-freight', 'logistics'],
]);

/** What a resident never reads: the operator's pages, reports and evaluations. */
const FOR_THE_OPERATOR =
  /\/(?:observer|observation|operator)\/|\/(?:observer|report|milestoneBrief|diversityReport|decisionTrace|memoryExam|memoryBriefCompare|ablationBench|replayBench|spontaneousCompare|spontaneousWordingFixtures)\.ts$/u;

/** The words of the contract: tools, arguments, and every choice an argument offers. */
function contractWords(): Set<string> {
  const words = new Set(PLAIN_WORDS);
  const add = (schema: ToolPropertySchema | ToolObjectSchema): void => {
    if (schema.type === 'object')
      for (const [name, property] of Object.entries(schema.properties)) {
        words.add(name);
        add(property);
      }
    else if (schema.type === 'array') add(schema.items);
    else if (schema.type === 'string') for (const choice of schema.enum ?? []) words.add(choice);
  };
  for (const tool of TOOLS.values()) {
    words.add(tool.name);
    add(tool.parameters);
  }
  return words;
}

/** The text of a string or template, with `\uE000` where a value is filled in. */
function textOf(node: ts.Node): string | undefined {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node))
    return node.head.text + node.templateSpans.map((span) => `\uE000${span.literal.text}`).join('');
  return undefined;
}

/**
 * The words of one Chinese sentence that neither the contract nor `PLAIN_WORDS` knows. A text with
 * more such words than Chinese characters is English that quotes some Chinese.
 */
function unknownWords(text: string, known: ReadonlySet<string>): string[] {
  const words = [
    ...text.matchAll(/(?<![\w\uE000.:/$-])[A-Za-z][\w-]*(?:\.[A-Za-z]\w*)*(?![\w\uE000:/-])/gu),
  ]
    .map(([word]) => word)
    .filter((word) => !known.has(word) && !/^(?:[A-Z]\d*|v\d+)$/u.test(word));
  return words.length < (text.match(/[\u4e00-\u9fff]/gu)?.length ?? 0) ? words : [];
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
