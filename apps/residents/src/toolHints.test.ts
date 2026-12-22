/**
 * Every tool call written anywhere a resident can read it (hints, refusals, prompts, table notes)
 * must be a call the contract accepts: a real tool, real arguments, a real action that uses them.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { TOOL_ACTIONS } from '@aivilization/worker';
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
