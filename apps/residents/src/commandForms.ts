import type { OpenToolDefinition, OpenToolProperty } from '@aivilization/agent-runtime';
import {
  capabilityFlagName,
  capabilityFunctionName,
  parseCapabilityFlags,
  parseResidentCommand,
} from '@aivilization/worker';
import { RESIDENT_COMMANDS } from './cliCatalog';
import { groupArea } from './cliGuide';

/**
 * How a text names a capability. `command-line`: `town city observe --view self`, for the `town`
 * CLI (the OpenCode driver and the committed Skill pages). `function`: `city_observe
 * {"view":"self"}`, for the native agent, whose tools are functions of these names.
 */
export type CommandForm = 'command-line' | 'function';

/** The native agent's tree and guide tools, named here so guide text can point at them. */
export const TOWN_TOOL = 'town';
export const READ_GUIDE_TOOL = 'read_guide';

/** `town {"command":"orders"}`: a call of the native agent's tree tool. */
export const townCall = (input: { readonly command?: string; readonly search?: string }) =>
  `${TOWN_TOOL} ${JSON.stringify(input)}`;

const byRoute = new Map(RESIDENT_COMMANDS.map((command) => [command.route, command.definition]));
const argumentNames = new Set(
  RESIDENT_COMMANDS.flatMap((command) => Object.keys(command.definition.inputSchema.properties)),
);

/** `--target-location-id` is the argument `targetLocationId`; undefined if no capability has it. */
export function flagArgument(flag: string): string | undefined {
  if (!/^--[a-z][a-z0-9-]*$/u.test(flag)) return undefined;
  const name = flag.slice(2).replace(/-([a-z0-9])/gu, (_, letter: string) => letter.toUpperCase());
  return argumentNames.has(name) && `--${capabilityFlagName(name)}` === flag ? name : undefined;
}

/** The property a flag sets on this capability, including `--<group>-id` for its own `--id`. */
function flagProperty(
  definition: OpenToolDefinition,
  flag: string,
): [string, OpenToolProperty] | undefined {
  const properties = definition.inputSchema.properties;
  const entry = Object.entries(properties).find(
    ([name]) => `--${capabilityFlagName(name)}` === flag,
  );
  if (entry !== undefined) return entry;
  const ownId = `--${definition.name.split('.')[0]!.replace(/s$/u, '')}-id`;
  return flag === ownId && properties.id !== undefined ? ['id', properties.id] : undefined;
}

/** A flag this capability's command line takes, including `--item NAME --quantity N`. */
function takesFlag(definition: OpenToolDefinition, flag: string): boolean {
  const { properties } = definition.inputSchema;
  const singleItem = properties.items?.type === 'object' && properties.quantity === undefined;
  return (
    flagProperty(definition, flag) !== undefined ||
    (singleItem && (flag === '--item' || flag === '--quantity'))
  );
}

const literal: Record<string, (value: string) => boolean> = {
  integer: (value) => /^-?\d+$/u.test(value),
  number: (value) => /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u.test(value),
  boolean: (value) => value === 'true' || value === 'false',
  object: (value) => {
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed !== null && typeof parsed === 'object';
    } catch {
      return false;
    }
  },
};

type Call = {
  readonly tool: string;
  readonly arguments: Record<string, unknown>;
  /** Values that name a slot to fill (`数量`, `ID`) where the argument takes a number or object. */
  readonly slots: ReadonlySet<string>;
};

/**
 * A capability command line (argv after `town`) as the call it is, by the CLI's own grammar. A
 * value that is not a literal of its argument's type (`--quantity 数量`) is kept as a named slot.
 */
function capabilityCall(argv: readonly string[]): Call {
  const route = `${argv[0]} ${argv[1]}`;
  const definition = byRoute.get(route);
  if (definition === undefined) throw new Error(`unknown-command:${route}`);
  const flags = argv.slice(2);
  const slots = new Set<string>();
  const placeholders: Record<string, string[]> = {};
  for (let index = 0; index < flags.length; index++) {
    const flag = flags[index]!;
    if (!flag.startsWith('--')) continue;
    const value = flags[++index];
    const property = flagProperty(definition, flag);
    if (value === undefined || property === undefined) continue;
    const [name, schema] = property;
    const isLiteral = literal[schema.type];
    if (isLiteral !== undefined && !isLiteral(value)) {
      (placeholders[name] ??= []).push(value);
      slots.add(value);
    }
    // An enum value is one of its values, alternatives of them (`yes/no/abstain`), or a slot
    // (`类型`, `KIND`); anything else (`market:`) is a misreading.
    const slot = /[^\x20-\x7e]|^[A-Z][A-Z0-9_]*$/u.test(value);
    if (
      schema.enum !== undefined &&
      !slot &&
      !value.split('/').every((part) => schema.enum!.includes(part))
    )
      throw new Error(`not-in-enum:${flag}:${value}`);
  }
  const parsed = parseCapabilityFlags(definition, flags, { validate: false, placeholders });
  // The grammar fills a required list left out with []; the call states only what was written.
  const args = Object.fromEntries(
    Object.entries(parsed).filter(
      ([name, value]) =>
        !Array.isArray(value) ||
        value.length > 0 ||
        flags.some((flag) => flagProperty(definition, flag)?.[0] === name),
    ),
  );
  // Plan steps given as command lines are typed calls in function form.
  const steps = definition.inputSchema.properties.steps;
  if (steps?.items !== undefined && 'anyOf' in steps.items && Array.isArray(args.steps)) {
    args.steps = args.steps.map((step: unknown) => {
      if (typeof step !== 'string' || !step.startsWith('town ')) return step;
      const call = capabilityCall(parseResidentCommand(step));
      for (const slot of call.slots) slots.add(slot);
      return { tool: call.tool, arguments: call.arguments };
    });
  }
  return { tool: capabilityFunctionName(definition.name), arguments: args, slots };
}

/** `tool {"argument":value}`; a slot stays a bare word, and no arguments is the name alone. */
function renderCall(call: Call): string {
  if (Object.keys(call.arguments).length === 0) return call.tool;
  const marked = new Map<string, string>();
  const json = JSON.stringify(call.arguments, (_, value: unknown) => {
    if (typeof value !== 'string' || !call.slots.has(value)) return value;
    const mark = `\u0000${marked.size}\u0000`;
    marked.set(mark, value);
    return mark;
  });
  let text = json;
  for (const [mark, value] of marked) text = text.split(JSON.stringify(mark)).join(value);
  return `${call.tool} ${text}`;
}

/**
 * One complete command line (`town` may be left out) in function form: a capability call, or
 * the native tool that does what a navigation command does (`town wiki`, `town find`, `town help`,
 * `--help`). Throws for anything the grammar does not parse.
 */
export function functionCommand(line: string): string {
  const argv = parseResidentCommand(
    line.startsWith('town ') || line === 'town' ? line : `town ${line}`,
  );
  const [first, second] = argv;
  if (first === 'wiki') {
    if (argv.length > 2) throw new Error('expected-one-wiki-page');
    return second === undefined
      ? READ_GUIDE_TOOL
      : `${READ_GUIDE_TOOL} ${JSON.stringify({ page: second })}`;
  }
  if (first === 'find') {
    if (argv.length !== 2) throw new Error('find-takes-one-query');
    return townCall({ search: second! });
  }
  if (first === 'help') {
    if (argv.length === 1) return `${TOWN_TOOL} {}`;
    if (argv.length !== 2 || groupArea(second!) === undefined) throw new Error('unknown-help');
    return townCall({ command: second! });
  }
  if (argv.length === 3 && argv[2] === '--help') {
    const route = `${first} ${second}`;
    const definition = byRoute.get(route);
    if (definition === undefined) throw new Error(`unknown-command:${route}`);
    // Named without args, an operation shows its usage only if it needs arguments; else ask.
    return townCall({ command: requiresArguments(definition) ? route : `help ${route}` });
  }
  return renderCall(capabilityCall(argv));
}

/**
 * Guide sources mark every command once, and each driver reads it in its own form:
 * - `⟦town groups create --id 群ID⟧`, `⟦groups messages⟧`: a command line or a route (`town` may be
 *   left out). Command-line form is the text as written; function form is the call it parses to.
 * - `⟦--expected-revision⟧`: an argument, `expectedRevision` in function form.
 * - `⟦command-line text‖function command⟧`: for CLI-only spellings (`town apps …`), the call that
 *   does the same, itself a command line; `‖=text` gives function-form text verbatim.
 * Anything unparseable throws, so a page cannot ship a command one driver cannot read.
 */
export function renderGuide(text: string, form: CommandForm): string {
  return text.replace(/⟦([^⟦⟧]*)⟧/gu, (_, inner: string) => {
    const [cli, alternative] = inner.split('‖') as [string, string | undefined];
    if (form === 'command-line') return cli;
    if (alternative !== undefined)
      return alternative.startsWith('=') ? alternative.slice(1) : functionCommand(alternative);
    if (cli.startsWith('--')) {
      const name = flagArgument(cli);
      if (name === undefined) throw new Error(`unknown-argument-marker:${cli}`);
      return name;
    }
    return functionCommand(cli);
  });
}

/** Punctuation that ends a value written in running text (`--view action.`, `--path index.md)`). */
const CLOSING = /[).,;:]+$/u;
/**
 * One argv word at `start`: a quoted word as the grammar quotes it, or a run up to a space or a
 * quote (a quote inside running text is prose), less closing punctuation.
 */
function word(text: string, start: number): { readonly raw: string; readonly end: number } {
  const quote = text[start];
  if (quote === "'" || quote === '"') {
    const close = text.indexOf(quote, start + 1);
    const end = close < 0 ? text.length : close + 1;
    return { raw: text.slice(start, end), end };
  }
  let end = start;
  while (end < text.length && !/[\s'"]/u.test(text[end]!)) end++;
  const raw = text.slice(start, end).replace(CLOSING, '');
  return { raw, end: start + raw.length };
}
const skipSpaces = (text: string, at: number) => {
  while (at < text.length && text[at] === ' ') at++;
  return at;
};

/**
 * A worker-written text (a context hint, a refusal, a catalog description) in function form, or
 * undefined when some command in it cannot be converted exactly. A command is `town`, a route and
 * the flags of that capability that follow, parsed by the grammar; `/ <operation>` after a bare
 * route names another operation of its group; a flag on its own is its argument name.
 */
export function functionFormText(text: string): string | undefined {
  if (!/town [a-z]|--[a-z]/u.test(text)) return text;
  let out = '';
  let at = 0;
  const commandAt = /(?<![A-Za-z0-9_-])town (?=[a-z])/gu;
  for (let match = commandAt.exec(text); match !== null; match = commandAt.exec(text)) {
    let end = match.index + 'town '.length;
    const group = word(text, end);
    end = group.end;
    const navigation = ['wiki', 'find', 'help'].includes(group.raw);
    let route = group.raw;
    if (!navigation) {
      const operation = word(text, skipSpaces(text, end));
      route = `${group.raw} ${operation.raw}`;
      const definition = byRoute.get(route);
      // `town` in prose ("the town reference", "the town bank") is not a command.
      if (definition === undefined) continue;
      out += text.slice(at, match.index);
      end = operation.end;
      // The flags of this capability that follow, each with its value.
      for (;;) {
        const next = skipSpaces(text, end);
        const flag = word(text, next);
        if (!flag.raw.startsWith('--') || !takesFlag(definition, flag.raw)) break;
        const value = word(text, skipSpaces(text, flag.end));
        if (value.raw === '') return undefined;
        end = value.end;
      }
    } else {
      out += text.slice(at, match.index);
      // `town wiki PAGE`, `town find 'WORDS'`, `town help GROUP`: one argument at most.
      const next = skipSpaces(text, end);
      const argument = word(text, next);
      const takes =
        (group.raw === 'wiki' && /\.md$/u.test(argument.raw)) ||
        (group.raw === 'find' && /^['"]/u.test(argument.raw)) ||
        (group.raw === 'help' && groupArea(argument.raw) !== undefined);
      if (takes) end = argument.end;
    }
    try {
      out += functionCommand(text.slice(match.index, end));
    } catch {
      return undefined;
    }
    // `town production recipes / create / start`: further operations of the same group.
    if (!navigation && text.slice(match.index, end).split(' ').length === 3) {
      const [groupName] = route.split(' ');
      for (;;) {
        const slash = /^ \/ ([a-z][a-z_-]*)/u.exec(text.slice(end));
        const other = slash === null ? undefined : byRoute.get(`${groupName} ${slash[1]}`);
        if (slash === null || other === undefined) break;
        out += ` / ${capabilityFunctionName(other.name)}`;
        end += slash[0].length;
      }
    }
    at = end;
    commandAt.lastIndex = end;
  }
  out += text.slice(at);
  let failed = false;
  const converted = out.replace(/(?<![A-Za-z0-9_-])--[a-z][a-z0-9-]*/gu, (flag) => {
    const name = flagArgument(flag);
    if (name === undefined) failed = true;
    return name ?? flag;
  });
  return failed ? undefined : converted;
}

/** A required array that may be empty can be left out (it means []), as the `town` CLI allows. */
export const isOptional = (
  definition: OpenToolDefinition,
  name: string,
  property: OpenToolProperty,
) =>
  !definition.inputSchema.required.includes(name) ||
  (property.type === 'array' && (property.minItems ?? 0) === 0);
/** Whether a call must state some argument. */
export const requiresArguments = (definition: OpenToolDefinition) =>
  Object.entries(definition.inputSchema.properties).some(
    ([name, property]) => !isOptional(definition, name, property),
  );
const TYPE_MARKS: Readonly<Record<string, string>> = {
  integer: 'int',
  number: 'num',
  boolean: 'bool',
  object: '{}',
  array: '[]',
};
function argumentMark(name: string, property: OpenToolProperty, optional: boolean): string {
  const values = property.enum?.join('|');
  const type =
    values !== undefined ? (values.length <= 40 ? values : 'enum') : TYPE_MARKS[property.type];
  return `${name}${optional ? '?' : ''}${type === undefined ? '' : `: ${type}`}`;
}
/**
 * `(offerRevision: int, quantity: num, id?, pickupPointId?)`: required arguments, then optional
 * ones marked `?`; a type is shown unless it is free text.
 */
export function argumentList(definition: OpenToolDefinition): string {
  const entries = Object.entries(definition.inputSchema.properties).map(([name, property]) => ({
    name,
    property,
    optional: isOptional(definition, name, property),
  }));
  const ordered = [
    ...entries.filter((entry) => !entry.optional),
    ...entries.filter((entry) => entry.optional),
  ];
  return `(${ordered.map((entry) => argumentMark(entry.name, entry.property, entry.optional)).join(', ')})`;
}
/** `orders_create(offerRevision: int, quantity: num, id?, pickupPointId?)`. */
export function toolSignature(definition: OpenToolDefinition): string {
  return `${capabilityFunctionName(definition.name)}${argumentList(definition)}`;
}

/** A tool's reference in function form: signature, description, then each argument. */
export function functionHelp(definition: OpenToolDefinition): string {
  const text = (value: string) => functionFormText(value) ?? value;
  return [
    toolSignature(definition),
    text(definition.description),
    ...Object.entries(definition.inputSchema.properties).map(([name, property]) => {
      const limits = [
        isOptional(definition, name, property)
          ? property.type === 'array' && definition.inputSchema.required.includes(name)
            ? 'optional, omitted means []'
            : 'optional'
          : 'required',
        ...(property.enum === undefined ? [] : [property.enum.join('|')]),
        ...(property.minItems === undefined ? [] : [`minItems=${property.minItems}`]),
        ...(property.maxItems === undefined ? [] : [`maxItems=${property.maxItems}`]),
        ...(property.minimum === undefined ? [] : [`min=${property.minimum}`]),
        ...(property.maximum === undefined || property.maximum === Number.MAX_SAFE_INTEGER
          ? []
          : [`max=${property.maximum}`]),
        ...(property.maxLength === undefined ? [] : [`maxLength=${property.maxLength}`]),
      ];
      return `${name} (${property.type}; ${limits.join(', ')})${property.description === undefined ? '' : ` ${text(property.description)}`}`;
    }),
  ].join('\n');
}
