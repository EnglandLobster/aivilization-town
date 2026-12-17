import type { OpenToolDefinition, OpenToolProperty } from '@aivilization/agent-runtime';
import {
  capabilityFunctionName,
  parseCapabilityFlags,
  parseResidentCommand,
} from '@aivilization/worker';
import { RESIDENT_COMMANDS } from './cliCatalog';
import { CLI_GUIDE_AREAS } from './cliGuide';
import { argumentList, isOptional, READ_GUIDE_TOOL } from './commandForms';

/**
 * The capability catalog as one command tree for the native agent's `town` tool: area → group →
 * operation, three levels, each with help, read the way a model reads a command-line program
 * (`git --help`, `git remote --help`, `git remote add …`). Areas are the 11 stable action groups
 * from the guide (`CLI_GUIDE_AREAS`), groups are the concrete command groups, operations come
 * from the catalog, in catalog order; every capability is at exactly one path. Help is plain text
 * in the conventional layout of command help; nothing is ranked or hidden. A tree grows by one
 * lookup per level, so it keeps working at any catalog size.
 */

export type TreeOperation = {
  /** The operation's name in its group: the CLI route's second word (`review`, `apply-exam`). */
  readonly name: string;
  /** `orders review`. */
  readonly path: string;
  readonly definition: OpenToolDefinition;
};
export type TreeGroup = {
  readonly name: string;
  readonly plain: string;
  readonly area: string;
  readonly operations: readonly TreeOperation[];
};
export type TreeArea = {
  readonly key: string;
  readonly title: string;
  readonly groups: readonly TreeGroup[];
};

export const TOWN_TREE: readonly TreeArea[] = CLI_GUIDE_AREAS.map((area) => ({
  key: area.key,
  title: area.title,
  groups: area.groups.map((group) => ({
    name: group.group,
    plain: group.plain,
    area: area.key,
    operations: RESIDENT_COMMANDS.filter(
      (command) => command.route.split(' ')[0] === group.group,
    ).map((command) => ({
      name: command.route.split(' ')[1]!,
      path: command.route,
      definition: command.definition,
    })),
  })),
}));
const GROUPS = TOWN_TREE.flatMap((area) => area.groups);
const OPERATIONS = GROUPS.flatMap((group) => group.operations);

/** `apply_exam`, `Apply-Exam` and `apply-exam` are one name. */
const loose = (name: string) => name.toLowerCase().replace(/_/gu, '-');
const areaNamed = (name: string) => TOWN_TREE.find((area) => area.key === loose(name));
const groupNamed = (name: string) => GROUPS.find((group) => group.name === loose(name));
const operationIn = (group: TreeGroup, name: string) =>
  group.operations.find((operation) => loose(operation.name) === loose(name));

const byCapability = new Map(OPERATIONS.map((operation) => [operation.definition.name, operation]));
const byFunction = new Map(
  OPERATIONS.map((operation) => [
    loose(capabilityFunctionName(operation.definition.name)),
    operation,
  ]),
);
/**
 * An operation's own name where no other operation and no area or group has it (`mine`,
 * `apply-job`): a bare word reaches it. A name shared by several (`list`) reaches none.
 */
const byUniqueName: ReadonlyMap<string, TreeOperation> = (() => {
  const counts = new Map<string, TreeOperation[]>();
  for (const operation of OPERATIONS)
    counts.set(loose(operation.name), [...(counts.get(loose(operation.name)) ?? []), operation]);
  const taken = new Set([
    ...TOWN_TREE.map((area) => area.key),
    ...GROUPS.map((group) => group.name),
  ]);
  return new Map(
    [...counts]
      .filter(([name, operations]) => operations.length === 1 && !taken.has(name))
      .map(([name, operations]) => [name, operations[0]!]),
  );
})();
/**
 * An operation by any one-word name a model writes for it: capability name (`world.observe`),
 * function name (`city_observe`, also with `_` for `-`), or `group.operation`.
 */
export function operationNamed(name: string): TreeOperation | undefined {
  const exact =
    byCapability.get(name) ?? byFunction.get(loose(name)) ?? byUniqueName.get(loose(name));
  if (exact !== undefined) return exact;
  const [group, operation, ...rest] = name.split('.');
  const found = group === undefined ? undefined : groupNamed(group);
  return found === undefined || operation === undefined || rest.length > 0
    ? undefined
    : operationIn(found, operation);
}
/** An operation by its path (`orders review`), with `town` or the area in front if written. */
export function operationAtPath(path: string): TreeOperation | undefined {
  const resolved = resolve(path.trim().split(/\s+/u).filter(Boolean));
  return resolved.kind === 'operation' && resolved.rest.length === 0
    ? resolved.operation
    : undefined;
}

export type TreeNode =
  | { readonly kind: 'root' }
  | { readonly kind: 'area'; readonly area: TreeArea }
  | { readonly kind: 'group'; readonly group: TreeGroup }
  | {
      readonly kind: 'operation';
      readonly operation: TreeOperation;
      /** Words after the operation: flags, or a first positional ID. */
      readonly rest: readonly string[];
    };
type Resolved =
  | TreeNode
  | {
      readonly kind: 'not-found';
      readonly at: Exclude<TreeNode, { kind: 'operation' }>;
      readonly word: string;
    };

const HELP_WORDS = new Set(['help', '--help', '-h']);

/**
 * Walks the words of a command down the tree. A word where a group is expected may name a whole
 * operation (`orders_review`, `world.observe`); an area in front is optional; `town` in front is
 * dropped.
 */
function resolve(words: readonly string[]): Resolved {
  const queue = [...words];
  while (queue[0]?.toLowerCase() === 'town') queue.shift();
  const first = queue.shift();
  if (first === undefined) return { kind: 'root' };
  const fromGroup = (word: string, at: Exclude<TreeNode, { kind: 'operation' }>): Resolved => {
    const group = groupNamed(word);
    if (group !== undefined) {
      const next = queue.shift();
      if (next === undefined) return { kind: 'group', group };
      const operation = operationIn(group, next);
      return operation === undefined
        ? { kind: 'not-found', at: { kind: 'group', group }, word: next }
        : { kind: 'operation', operation, rest: queue };
    }
    const operation = operationNamed(word);
    if (operation !== undefined) return { kind: 'operation', operation, rest: queue };
    return { kind: 'not-found', at, word };
  };
  const area = areaNamed(first);
  if (area === undefined) return fromGroup(first, { kind: 'root' });
  const next = queue.shift();
  return next === undefined ? { kind: 'area', area } : fromGroup(next, { kind: 'area', area });
}

/** What a model wrote as `command`: the node it names, whether help was asked for, and flags. */
type ParsedCommand =
  | (Resolved & { readonly help: boolean })
  | { readonly kind: 'unreadable'; readonly error: string };

/**
 * Reads a command as the CLI does (its argv quoting), then splits it into a path and flags: the
 * path is the words before the first one that starts with `-`. Help is any of `help`, `--help`
 * or `-h`, anywhere in the path or as a flag.
 */
export function parseTownCommand(command: string): ParsedCommand {
  let argv: string[];
  try {
    argv = parseResidentCommand(`town ${command}`);
  } catch (error) {
    return { kind: 'unreadable', error: error instanceof Error ? error.message : String(error) };
  }
  let help = false;
  const flagAt = argv.findIndex((word) => word.startsWith('-') && !HELP_WORDS.has(word));
  const path = (flagAt < 0 ? argv : argv.slice(0, flagAt)).filter((word) => {
    if (!HELP_WORDS.has(word.toLowerCase())) return true;
    help = true;
    return false;
  });
  const flags = (flagAt < 0 ? [] : argv.slice(flagAt)).filter((word) => {
    if (word !== '--help' && word !== '-h') return true;
    help = true;
    return false;
  });
  const resolved = resolve(path);
  return resolved.kind === 'operation'
    ? { ...resolved, rest: [...resolved.rest, ...flags], help }
    : { ...resolved, help };
}

/**
 * Common ways a small model writes a path or argument that mean one thing:
 * `governance_propose`/`governance/propose` → `governance propose`, `key=value` words in the
 * command become args, a trailing JSON object becomes args, and a few near-names map to the
 * operation that does what was meant.
 */
const TOWN_COMMAND_ALIASES: Readonly<Record<string, string>> = {
  'governance proposals': 'governance list',
  'governance proposals list': 'governance list',
  'governance proposal list': 'governance list',
  'governance elections': 'governance offices',
  'governance election': 'governance offices',
  'governance vote list': 'governance list',
  'governance vote cast': 'governance vote',
  'governance run for office': 'governance stand',
  'work production create': 'production create',
  'messages unread': 'messages list',
  'agreements list': 'household agreements',
  organization: 'manage',
  organizations: 'manage',
};
export function prepareTownCommand(command: string): {
  readonly command: string;
  readonly inlineArgs: Readonly<Record<string, unknown>>;
} {
  let text = command.trim();
  const inlineArgs: Record<string, unknown> = {};
  const brace = text.indexOf('{');
  if (brace > 0) {
    try {
      const parsed: unknown = JSON.parse(text.slice(brace));
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        Object.assign(inlineArgs, parsed as Record<string, unknown>);
        text = text.slice(0, brace).trim();
      }
    } catch {
      // Not JSON: leave the words for the normal path.
    }
  }
  const kept: string[] = [];
  for (const token of text.split(/\s+/u).filter(Boolean)) {
    // Flags keep their CLI spelling (--key value); only bare `key=value` words are args.
    const pair = /^([a-zA-Z][a-zA-Z0-9_-]*)=(.*)$/u.exec(token);
    if (pair !== null) {
      const key = pair[1]!.replace(/-([a-zA-Z0-9])/gu, (_, ch: string) => ch.toUpperCase());
      const raw = pair[2]!;
      inlineArgs[key] = /^-?\d+(?:\.\d+)?$/u.test(raw)
        ? Number(raw)
        : raw === 'true'
          ? true
          : raw === 'false'
            ? false
            : raw;
    } else kept.push(token);
  }
  let base = kept.join(' ').replace(/\s+/gu, ' ').trim();
  const aliasKey = base
    .toLowerCase()
    .replace(/^town\s+/u, '')
    .replace(/[_/]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (TOWN_COMMAND_ALIASES[aliasKey] !== undefined) base = TOWN_COMMAND_ALIASES[aliasKey]!;
  else
    base = kept
      .map((token) => (token.startsWith('-') ? token : token.replace(/[_/]+/gu, ' ')))
      .join(' ')
      .replace(/\s+/gu, ' ')
      .trim();
  return { command: base, inlineArgs };
}

/** Arguments written as flags after the operation, by the CLI grammar; throws what it refuses. */
export function flagArguments(
  operation: TreeOperation,
  rest: readonly string[],
): Record<string, unknown> {
  if (rest.length === 0) return {};
  const parsed = parseCapabilityFlags(operation.definition, rest, { validate: false });
  // The grammar fills a required list left out with []; keep only what was written.
  return Object.fromEntries(
    Object.entries(parsed).filter(([, value]) => !Array.isArray(value) || value.length > 0),
  );
}

/** A tool's purpose in one line: its description's opening sentences, up to about 160 characters. */
export function toolPurpose(description: string): string {
  const [first = '', ...rest] = description.split(/(?<=[.!?。])\s+/u);
  let text = first;
  for (const sentence of rest) {
    if (text.length + 1 + sentence.length > 160) break;
    text += ` ${sentence}`;
  }
  return text.length > 200 ? `${text.slice(0, 199)}…` : text;
}

/** How help is written for an agent: its direct functions, and how a description reads. */
type TownHelpOptions = {
  readonly direct: ReadonlySet<string>;
  /** A capability's description as the agent reads it (function form, argument notes). */
  readonly describe: (definition: OpenToolDefinition) => string;
  readonly argumentText: (text: string) => string;
  /** Guide pages that link a group's command page, by group. */
  readonly guidePages: (group: string) => readonly string[];
};

/** An area whose operations are this few lists them in full, saving the group step. */
export const SMALL_AREA_OPERATIONS = 15;
/** Lines in one search result, within a tool result's cap at any catalog size. */
const SEARCH_LINES = 80;

const USAGE = 'usage: town {"command": "<area or group> [operation]", "args": {…}}';
const SIGNATURE_NOTE =
  '"?" marks an optional argument; a type is shown unless it is text. Named without "args", an operation shows its usage if it needs arguments and runs if it takes none.';
const indent = (lines: readonly string[]) => lines.map((line) => `  ${line}`);
const column = (names: readonly string[]) => Math.max(...names.map((name) => name.length)) + 2;

export function townHelp(options: TownHelpOptions) {
  const directName = (operation: TreeOperation) =>
    options.direct.has(operation.definition.name)
      ? capabilityFunctionName(operation.definition.name)
      : undefined;
  /** `review(orderId, content, stars?: int) — Review an order…`, or `read — direct function orders_read`. */
  const operationLine = (operation: TreeOperation, name = operation.name) => {
    const direct = directName(operation);
    return direct !== undefined
      ? `${name} — direct function ${direct}`
      : `${name}${argumentList(operation.definition)} — ${toolPurpose(options.describe(operation.definition))}`;
  };
  const guideLines = (...groups: readonly TreeGroup[]) =>
    [...new Set(groups.flatMap((group) => options.guidePages(group.name)))].map(
      (page) => `guide: ${READ_GUIDE_TOOL} {"page": "${page}"}`,
    );

  function root(): string {
    const width = column(TOWN_TREE.map((area) => area.key));
    return [
      USAGE,
      '       town {"search": "words"}',
      '',
      'areas:',
      ...indent(
        TOWN_TREE.map(
          (area) =>
            `${area.key.padEnd(width)}${area.title} — ${area.groups.map((group) => group.name).join(', ')}`,
        ),
      ),
      '',
      'An area lists its groups, a group its operations with their arguments, an operation its usage; with "args" an operation runs. search finds operations anywhere, or under a path.',
      "Your town reference lists this town's own mechanism groups (banking, justice, civic…), if it has any: they are groups of this tree too. mine lists the roles you hold.",
    ].join('\n');
  }

  function groupSection(group: TreeGroup): string[] {
    return [
      `${group.name} — ${group.plain}`,
      ...indent(group.operations.map((operation) => operationLine(operation))),
    ];
  }

  function area(node: TreeArea): string {
    const operations = node.groups.reduce((sum, group) => sum + group.operations.length, 0);
    if (operations <= SMALL_AREA_OPERATIONS)
      return [
        `${node.key} — ${node.title}`,
        `usage: town {"command": "<group> <operation>", "args": {…}}`,
        '',
        ...node.groups.flatMap((group) => [...groupSection(group), '']),
        SIGNATURE_NOTE,
        ...guideLines(...node.groups),
      ].join('\n');
    const width = column(node.groups.map((group) => group.name));
    return [
      `${node.key} — ${node.title}`,
      `usage: town {"command": "<group> [operation]", "args": {…}}`,
      '',
      'groups:',
      ...indent(
        node.groups.flatMap((group) => [
          `${group.name.padEnd(width)}${group.plain}`,
          `${' '.repeat(width)}${group.operations.map((operation) => operation.name).join(', ')}`,
        ]),
      ),
      '',
      'A group lists its operations with their arguments and purpose.',
    ].join('\n');
  }

  function group(node: TreeGroup): string {
    return [
      `${node.name} — ${node.plain}`,
      `usage: town {"command": "${node.name} <operation>", "args": {…}}`,
      '',
      'operations:',
      ...indent(node.operations.map((operation) => operationLine(operation))),
      '',
      SIGNATURE_NOTE,
      ...guideLines(node),
    ].join('\n');
  }

  /** `integer 1..5, optional`: an argument's type, limits and whether it must be given. */
  function argumentDetail(
    definition: OpenToolDefinition,
    name: string,
    property: OpenToolProperty,
  ): string {
    const item = property.items?.type;
    const parts = [
      property.enum !== undefined
        ? property.enum.join('|')
        : property.type === 'array'
          ? `list of ${item ?? 'string'}`
          : property.type,
    ];
    const max = property.maximum === Number.MAX_SAFE_INTEGER ? undefined : property.maximum;
    if (property.minimum !== undefined || max !== undefined)
      parts.push(`${property.minimum ?? ''}..${max ?? ''}`);
    if (property.maxLength !== undefined) parts.push(`≤${property.maxLength} chars`);
    if (property.minItems !== undefined || property.maxItems !== undefined)
      parts.push(`${property.minItems ?? 0}..${property.maxItems ?? ''} items`);
    const required = definition.inputSchema.required.includes(name);
    const optional = isOptional(definition, name, property);
    return `${parts.join(' ')}, ${!optional ? 'required' : required ? 'optional, omitted means []' : 'optional'}`;
  }

  function usage(operation: TreeOperation): string {
    const { definition } = operation;
    const entries = Object.entries(definition.inputSchema.properties);
    const ordered = [
      ...entries.filter(([name, property]) => !isOptional(definition, name, property)),
      ...entries.filter(([name, property]) => isOptional(definition, name, property)),
    ];
    const width = ordered.length === 0 ? 0 : column(ordered.map(([name]) => name));
    const direct = directName(operation);
    return [
      `usage: town {"command": "${operation.path}"${ordered.length === 0 ? '' : ', "args": {…}'}}`,
      '',
      options.describe(definition),
      ...(ordered.length === 0
        ? ['', 'Takes no arguments.']
        : [
            '',
            'arguments:',
            ...indent(
              ordered.map(([name, property]) => {
                const detail = argumentDetail(definition, name, property);
                const text =
                  property.description === undefined
                    ? ''
                    : ` ${options.argumentText(property.description)}`;
                return `${name.padEnd(width)}${detail}.${text}`;
              }),
            ),
          ]),
      ...(direct === undefined ? [] : ['', `Also a direct function: ${direct}.`]),
    ].join('\n');
  }

  function listing(node: TreeNode): string {
    if (node.kind === 'root') return root();
    if (node.kind === 'area') return area(node.area);
    if (node.kind === 'group') return group(node.group);
    return usage(node.operation);
  }

  /** What was not found, the nearest names at that level, and the level that did match. */
  function notFound(
    at: Exclude<TreeNode, { kind: 'operation' }>,
    word: string,
    /** This town's mechanism groups and operation names, candidates at any level. */
    mechanisms: readonly string[] = [],
  ): string {
    const [names, where] =
      at.kind === 'root'
        ? [
            [
              ...TOWN_TREE.map((entry) => entry.key),
              ...GROUPS.map((entry) => entry.name),
              ...OPERATIONS.map((entry) => entry.name),
              ...mechanisms,
            ],
            'no area, group or operation',
          ]
        : at.kind === 'area'
          ? [[...GROUPS.map((entry) => entry.name), ...mechanisms], `${at.area.key} has no group`]
          : [
              [...at.group.operations.map((operation) => operation.name), ...mechanisms],
              `${at.group.name} has no operation`,
            ];
    const near = nearestNames(word, names);
    return [
      `town: ${where} named '${word}'.${near.length === 0 ? '' : ` Nearest: ${near.join(', ')}.`}`,
      '',
      listing(at),
    ].join('\n');
  }

  /** Operations whose path, name, purpose or group purpose contain all the words, with their paths. */
  function search(words: string, under: Exclude<TreeNode, { kind: 'operation' }>): string {
    const terms = words.toLowerCase().split(/\s+/u).filter(Boolean);
    const groups =
      under.kind === 'root' ? GROUPS : under.kind === 'area' ? under.area.groups : [under.group];
    const matching = groups.flatMap((entry) =>
      entry.operations.filter((operation) => {
        const text =
          `${operation.path} ${capabilityFunctionName(operation.definition.name)} ${options.describe(operation.definition)} ${entry.plain}`.toLowerCase();
        return terms.every((term) => text.includes(term));
      }),
    );
    const scope =
      under.kind === 'root'
        ? ''
        : ` under ${under.kind === 'area' ? under.area.key : under.group.name}`;
    if (matching.length === 0)
      return `search "${words}"${scope}: no operation contains all the words. Try fewer or English words, or list a group: town {"command": "<group>"}.`;
    const shown = matching.slice(0, SEARCH_LINES);
    return [
      `search "${words}"${scope}: ${matching.length} operation${matching.length === 1 ? '' : 's'}`,
      ...indent(shown.map((operation) => operationLine(operation, operation.path))),
      ...(matching.length > shown.length
        ? [`${matching.length - shown.length} more match; add words or search under an area.`]
        : []),
    ].join('\n');
  }

  return { root, area, group, usage, listing, notFound, search };
}

/** Edit distance, for the nearest names to a word that was not found. */
function distance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++)
      current[j] = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    previous = current;
  }
  return previous[b.length]!;
}
/**
 * Up to three names nearest the word, nearest first: containing it (or contained) first, then by
 * edit distance. Always three when there are three names, so a miss never ends without a lead.
 */
export function nearestNames(word: string, names: readonly string[]): string[] {
  const target = loose(word);
  return [...new Set(names)]
    .map((name) => ({
      name,
      score:
        name.includes(target) || (name.length > 2 && target.includes(name))
          ? 0.5
          : distance(target, name),
    }))
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name, 'en'))
    .slice(0, 3)
    .map((entry) => entry.name);
}
