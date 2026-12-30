/**
 * Tool calls as the town writes them out for a resident: `tool(name=value, …)`. The static check
 * (`toolHints.test.ts`) reads them in the sources, the rehearsal reads them in what a resident was
 * actually told and carries them out. Both hold them to the one tool contract.
 */
import { TOOL_ACTIONS, type ToolObjectSchema, type ToolPropertySchema } from '@aivilization/worker';
import { RESIDENT_TOOLS_WITH_FEEDBACK } from '../residentAgentTools';

export const TOOLS = new Map(RESIDENT_TOOLS_WITH_FEEDBACK.map((tool) => [tool.name, tool]));

/** The text between the bracket at `open` and its match, or undefined when it never closes. */
export function inside(text: string, open: number): string | undefined {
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
export function problemsOf(name: string, written: string): string[] {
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

/** The words of the contract: tools, arguments, and every choice an argument offers. */
export function contractWords(): Set<string> {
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

/**
 * The words of one Chinese sentence that neither the contract nor `PLAIN_WORDS` knows. A text with
 * more such words than Chinese characters is English that quotes some Chinese.
 */
export function unknownWords(text: string, known: ReadonlySet<string>): string[] {
  const words = [
    ...text.matchAll(/(?<![\w\uE000.:/$-])[A-Za-z][\w-]*(?:\.[A-Za-z]\w*)*(?![\w\uE000:/-])/gu),
  ]
    .map(([word]) => word)
    .filter((word) => !known.has(word) && !/^(?:[A-Z]\d*|v\d+)$/u.test(word));
  return words.length < (text.match(/[\u4e00-\u9fff]/gu)?.length ?? 0) ? words : [];
}

/** One call the town wrote out, ready to be made. */
export type WrittenCall = {
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
  /** Arguments the town left for the resident to fill in (`<店名>`, `…`): only the shape is given. */
  readonly holes: readonly string[];
  /** As written, for the report. */
  readonly text: string;
  /** `go_to(…)，到了再 …`: a step of the same advice, only for whoever made the call before it. */
  readonly then?: true;
};

const HOLE = Symbol('hole');

/** The value of one written argument, or `HOLE` where the resident has to choose. */
function valueOf(written: string): unknown {
  const text = written.trim();
  if (/[<…]|\.\.\./u.test(text)) return HOLE;
  if (/^[A-Z]$/u.test(text)) return HOLE;
  try {
    // `remedies=[{kind:"dismiss"}]` leaves the quotes of its keys out.
    const value: unknown = JSON.parse(text.replace(/([{,]\s*)([a-z_]+)\s*:/gu, '$1"$2":'));
    return typeof value === 'string' && value.includes('|') ? value.split('|')[0] : value;
  } catch {
    return HOLE;
  }
}

/**
 * Every place in a text where a tool call opens: a tool's name, or two words joined that could be
 * one, before a bracket. One plain word is as good a name for a tool (`talk`) as for a function.
 */
export const callsIn = (text: string) =>
  text.matchAll(/(?<![\w.$])([a-z]+(?:_[a-z]+)+|talk|vote)\(/gu);
/** Whether what is in the brackets is written as a tool's arguments are. */
export const isWrittenCall = (name: string, written: string): boolean =>
  (TOOLS.has(name) && name.includes('_')) || /^\s*[a-z_]+\s*=(?!=|>)/u.test(written);

/** Every tool call written out in a text, in the order written. */
export function writtenCalls(text: string): WrittenCall[] {
  const calls: WrittenCall[] = [];
  let end = 0;
  for (const match of callsIn(text)) {
    const name = match[1]!;
    const open = match.index + match[0].length;
    const written = inside(text, open - 1);
    if (written === undefined || !isWrittenCall(name, written)) continue;
    const args: Record<string, unknown> = {};
    const holes: string[] = [];
    for (const part of splitArguments(written)) {
      const [, key, value] = /^([A-Za-z_]\w*)\s*=\s*(.+)$/su.exec(part) ?? [];
      if (key === undefined || value === undefined) {
        holes.push('');
        continue;
      }
      const read = valueOf(value);
      if (read !== HOLE) {
        args[key] = read;
        continue;
      }
      // A list with figures left open (`[{"retail_price_yuan": <单价>}]`) keeps its shape.
      const shaped = /^\[/u.test(value) ? valueOf(value.replace(/<[^>]*>/gu, '5')) : HOLE;
      if (shaped === HOLE) holes.push(key);
      else {
        args[key] = shaped;
        holes.push('');
      }
    }
    const isStep =
      calls.length > 0 && /^[^。\n]*再(?:调用|执行|用)?\s*$/u.test(text.slice(end, match.index));
    end = open + written.length + 1;
    calls.push({
      name,
      args,
      holes,
      text: `${name}(${written})`,
      ...(isStep ? { then: true } : {}),
    });
  }
  return calls;
}

/** Arguments of a tool written on their own in a sentence, such as `改传 hours=8`. */
export function argumentsIn(tool: string, text: string): Readonly<Record<string, unknown>> {
  const properties = TOOLS.get(tool)?.parameters.properties ?? {};
  return Object.fromEntries(
    [...text.matchAll(/(?<![\w.])([a-z][a-z_]*)=("[^"]*"|\d+(?:\.\d+)?|true|false)/gu)].flatMap(
      ([, name, written]) => {
        const value = properties[name!] === undefined ? HOLE : valueOf(written!);
        return value === HOLE ? [] : [[name!, value]];
      },
    ),
  );
}
