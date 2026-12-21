import { randomUUID } from 'node:crypto';
import {
  validateOpenToolArguments,
  withOmittedArrays,
  type OpenToolDefinition,
  type OpenToolRequest,
} from '@aivilization/agent-runtime';
import type { ChatTool } from '@aivilization/llm';
import { APPEAL_USAGE_TEXT, capabilityFunctionName, FEATURE_GROUPS } from '@aivilization/worker';
import { RESIDENT_COMMANDS } from './cliCatalog';
import { CLI_GUIDE_AREAS } from './cliGuide';
import { residentCliResult } from './cliResult';
import { functionFormText, READ_GUIDE_TOOL, requiresArguments, TOWN_TOOL } from './commandForms';
import { residentSkillPages } from './residentSkill';
import { townRequest, type TownConnection } from './townConnection';
import {
  executeG2Tool,
  G2_RESIDENT_TOOLS,
  G2_RESIDENT_TOOLS_V2,
  G2_RESIDENT_TOOLS_V2_ASSOCIATIVE,
  G2_TOOL_NAMES,
} from './residentAgentToolsG2';
import {
  AI_NATIVE_DEBUG_LOCAL_TOOLS,
  AI_NATIVE_DEBUG_TOOL_NAMES,
  AI_NATIVE_LOCAL_TOOLS,
  AI_NATIVE_MUTATING_TOOLS,
  AI_NATIVE_RESIDENT_TOOLS,
  AI_NATIVE_RESIDENT_TOOLS_DEBUG,
  AI_NATIVE_SUBMIT_FEEDBACK_TOOL_NAME,
  AI_NATIVE_TOOL_NAMES,
  AI_NATIVE_TOOL_SET,
  AI_NATIVE_WORKER_TOOLS,
  executeAiNativeTool,
  RESIDENT_TOOL_SET_ENV,
  resolveResidentToolSet,
  type ResidentToolSet,
} from './residentAgentToolsAiNative';
import type { ResidentFeedbackSession } from './residentFeedback';

export {
  AI_NATIVE_DEBUG_LOCAL_TOOLS,
  AI_NATIVE_DEBUG_TOOL_NAMES,
  AI_NATIVE_LOCAL_TOOLS,
  AI_NATIVE_MUTATING_TOOLS,
  AI_NATIVE_RESIDENT_TOOLS,
  AI_NATIVE_RESIDENT_TOOLS_DEBUG,
  AI_NATIVE_SUBMIT_FEEDBACK_TOOL_NAME,
  AI_NATIVE_TOOL_NAMES,
  AI_NATIVE_TOOL_SET,
  AI_NATIVE_WORKER_TOOLS,
  RESIDENT_TOOL_SET_ENV,
  resolveResidentToolSet,
  type ResidentToolSet,
};
import { RESIDENT_MEMORY_V2_VERSION, type ResidentMemoryPolicy } from './memory/workingMemory';
import type { ResidentMemorySession } from './memory/memorySession';
import { menuHandleAddendum } from './menuHandleHints';
import {
  flagArguments,
  nearestNames,
  operationAtPath,
  operationNamed,
  parseTownCommand,
  prepareTownCommand,
  townHelp,
  TOWN_TREE,
  TOWN_TREE_G2,
  type TreeNode,
  type TreeOperation,
} from './townCommandTree';

export { toolPurpose } from './townCommandTree';

/**
 * The native resident agent's tools: typed functions generated from the capability catalog,
 * executed through the same identity-bound `/invoke` path as the `town` CLI (the CLI parses argv
 * into exactly this name and these arguments). Identity comes from the connection's credential;
 * no tool takes an actor. The array is static per prompt version and the same for every resident,
 * so it stays in the provider's cached prefix.
 *
 * The everyday set, chosen from the 12-resident real run of 2026-12-01 (240 wakes, 1,789 calls):
 * every capability called at least 12 times, counting direct calls and calls through the index
 * under any spelling, leaving out calls that capability changes since made unnecessary
 * (stocks_create: gather and deposit make the stock); plus cognition_list and memory_search,
 * which the system prompt names for reading the notebook and the archive; plus three acts of an
 * ordinary day that a 12-resident run of under two simulated days saw little of (study, trading
 * with the outside market, reading a message). The threshold kept the array under 25k characters
 * (10 would add orders_create and orders_pay, about 1.2k). Every capability is also an operation
 * in the `town` tree, one group listing away; nothing is hidden or ranked.
 *
 * resident-harness-v2 adds the two the W3 150-resident soak reached most often the long way:
 * market.compare (311 calls) and world.apply_job (175), both read through the tree before.
 */
export const RESIDENT_AGENT_EVERYDAY_CAPABILITIES = [
  'world.observe',
  'memory.search',
  'cognition.list',
  'cognition.update',
  'schedule.wait',
  'body.plan',
  'body.stop',
  'routines.set',
  'world.move',
  'world.eat',
  'world.sleep',
  'world.work',
  'world.study',
  'world.apply_exam',
  'world.trade',
  'market.compare',
  'world.apply_job',
  'messages.send',
  'messages.read',
  'sources.list',
  'production.gather',
  'production.start',
  'production.read',
  'stocks.read',
  'stocks.withdraw',
  'files.index',
  'files.read',
  'history.list',
  'offers.list',
  'orders.read',
  'orders.accept',
  'governance.status',
  'governance.employment',
  'governance.offices',
  'governance.elect',
] as const;

/**
 * Notes on arguments residents still got wrong in the run of 2026-12-01, appended to the catalog
 * description. Each states what a value is, not what to do.
 */
const ORDER_REVISION =
  "expectedRevision is the order's revision as you last read it (orders_read); it is required, because it is your consent to the order as it stands.";
const ARGUMENT_NOTES: Readonly<Record<string, string>> = {
  'governance.offices':
    'section is one of seats, candidates or acts; a seat is named with office, not with section.',
  'orders.accept': ORDER_REVISION,
  'orders.confirm': ORDER_REVISION,
  'parcels.send':
    "For a shipped order, expectedRevision is the order's revision (orders_read); it is required.",
  'cognition.update':
    'evidenceIds are IDs of your own records (memories, memory_search); an ID you cannot see is refused.',
};

const definitions = new Map(
  RESIDENT_COMMANDS.map((command) => [command.definition.name, command.definition]),
);
/**
 * A capability by function name (`production_start`, also with `_` for `-`), capability name,
 * CLI route or tree path (`town` or the area in front allowed).
 */
export function residentAgentCapability(
  name: string,
  gen2 = false,
): OpenToolDefinition | undefined {
  return (operationNamed(name.trim(), gen2) ?? operationAtPath(name, gen2))?.definition;
}

/** Text the catalog writes in command-line form, as the native agent reads it. */
const functionText = (text: string) => functionFormText(text) ?? text;

/**
 * The catalog schema as a function's parameters: argument descriptions in function form, an
 * integer's unbounded maximum left out.
 */
function parameters(definition: OpenToolDefinition): Record<string, unknown> {
  const properties = Object.fromEntries(
    Object.entries(definition.inputSchema.properties).map(([name, property]) => {
      const shown: Record<string, unknown> = { ...property };
      if (property.maximum === Number.MAX_SAFE_INTEGER) delete shown.maximum;
      // Internal validator hint only; the provider schema stays a plain JSON type.
      delete shown.acceptsNumber;
      if (property.description !== undefined)
        shown.description = functionText(property.description);
      return [name, shown];
    }),
  );
  return { ...definition.inputSchema, properties };
}
export function capabilityTool(definition: OpenToolDefinition): ChatTool {
  const note = ARGUMENT_NOTES[definition.name];
  return {
    name: capabilityFunctionName(definition.name),
    description: functionText(
      note === undefined ? definition.description : `${definition.description} ${note}`,
    ),
    parameters: parameters(definition),
  };
}

const EVERYDAY = new Set<string>(RESIDENT_AGENT_EVERYDAY_CAPABILITIES);

/** The top two levels of the tree, one line per area with its groups and their purposes. */
export function toolAreas(): string {
  return CLI_GUIDE_AREAS.map(
    (area) =>
      `${area.key} — ${area.title}: ${area.groups.map((g) => `${g.group}（${g.plain}）`).join('; ')}`,
  ).join('\n');
}

let guidePages: Readonly<Record<string, string>> | undefined;
let guidePagesBalanceOfPayments: Readonly<Record<string, string>> | undefined;
/** The guide as the native agent reads it: every command in function form. */
export function residentAgentGuidePages(
  balanceOfPayments = false,
): Readonly<Record<string, string>> {
  if (balanceOfPayments) {
    guidePagesBalanceOfPayments ??= residentSkillPages('function', { balanceOfPayments: true });
    return guidePagesBalanceOfPayments;
  }
  guidePages ??= residentSkillPages('function');
  return guidePages;
}
let groupPages: ReadonlyMap<string, readonly string[]> | undefined;
/**
 * Guide pages tied to a group by the guide itself: pages that link the group's command page.
 * The command pages and the capability index, which link every group, are left out.
 */
function guidePagesOf(group: string): readonly string[] {
  if (groupPages === undefined) {
    const map = new Map<string, string[]>();
    for (const [page, text] of Object.entries(residentAgentGuidePages())) {
      if (page.startsWith('commands/') || page === 'capabilities.md') continue;
      for (const match of text.matchAll(/\]\((?:\.\.\/)*commands\/([a-z-]+)\.md\)/gu)) {
        const pages = map.get(match[1]!) ?? [];
        if (!pages.includes(page)) map.set(match[1]!, [...pages, page]);
      }
    }
    groupPages = map;
  }
  return groupPages.get(group) ?? [];
}

/** A capability's description as the native agent reads it: function form, argument notes. */
const descriptions = new Map<string, string>();
const describe = (definition: OpenToolDefinition) => {
  let text = descriptions.get(definition.name);
  if (text === undefined) {
    text = capabilityTool(definition).description;
    descriptions.set(definition.name, text);
  }
  return text;
};
/** Help text of the tree, as the `town` tool returns it. */
export const townTreeHelp = townHelp({
  direct: EVERYDAY,
  describe,
  argumentText: functionText,
  guidePages: guidePagesOf,
});
const TOWN_TREE_HELP = townTreeHelp;
/**
 * A generation-2 town's tree: none of the first generation's functions is among its tools, so
 * every operation shows its own usage (the first tree said "direct function business_work", a
 * function the resident does not have).
 */
export const townTreeHelpG2 = townHelp({
  direct: new Set(),
  describe,
  argumentText: functionText,
  guidePages: guidePagesOf,
  gen2: true,
});

/**
 * The capability tree as one tool, used like a command-line program with help at every level.
 * Results of listings and usage are plain text; results of running an operation are the town's
 * JSON, exactly as a direct function returns it.
 */
export const TOWN_TREE_TOOL: ChatTool = {
  name: TOWN_TOOL,
  description:
    'Every town capability, as a tree used like a command-line program: area, group, operation. command is a path ("orders", "orders review"). A path that stops at an area or group lists what is under it; an operation with args runs; without args it shows its usage, or runs if it takes no arguments. No command: the areas. search finds operations by words, anywhere or under command. Listings are documentation only: they do not check what your world enables or permits.',
  parameters: {
    type: 'object',
    properties: {
      command: {
        type: 'string',
        maxLength: 4000,
        description: 'A path in the tree, e.g. orders review; a tool name works too',
      },
      args: { type: 'object', description: "The operation's arguments" },
      search: {
        type: 'string',
        maxLength: 100,
        description: 'Words that must all appear in an operation name, purpose or group purpose',
      },
    },
    required: [],
    additionalProperties: false,
  },
};
export const READ_GUIDE: ChatTool = {
  name: READ_GUIDE_TOOL,
  description:
    'Read one page of the town guide: how the world and its institutions work. Without page: the guide entry with its index.',
  parameters: {
    type: 'object',
    properties: { page: { type: 'string', maxLength: 240, description: 'e.g. society/index.md' } },
    required: [],
    additionalProperties: false,
  },
};

export const RESIDENT_AGENT_TOOLS: readonly ChatTool[] = [
  ...RESIDENT_AGENT_EVERYDAY_CAPABILITIES.map((name) => capabilityTool(definitions.get(name)!)),
  TOWN_TREE_TOOL,
  READ_GUIDE,
];
/** Generation 2 (`county-town-2024-g2` and later): about ten tools plus the tree as a fallback. */
export const RESIDENT_AGENT_TOOLS_G2: readonly ChatTool[] = [...G2_RESIDENT_TOOLS, TOWN_TREE_TOOL];
/** Generation 2 with resident-memory-v2: `remember`/`recall` replace `note`. */
export const RESIDENT_AGENT_TOOLS_G2_V2: readonly ChatTool[] = [
  ...G2_RESIDENT_TOOLS_V2,
  TOWN_TREE_TOOL,
];
/** Generation 2 with resident-memory-v2 and the gated associative recall variant. */
export const RESIDENT_AGENT_TOOLS_G2_V2_ASSOCIATIVE: readonly ChatTool[] = [
  ...G2_RESIDENT_TOOLS_V2_ASSOCIATIVE,
  TOWN_TREE_TOOL,
];
/** The tools of a town's tool set (`toolSet: "ai-native"` | `"gen2"` | legacy). */
export const residentAgentToolsFor = (
  toolSet: ResidentToolSet,
  memory?: ResidentMemoryPolicy,
  associativeRecall = false,
  debugFeedback = false,
): readonly ChatTool[] =>
  toolSet === AI_NATIVE_TOOL_SET
    ? debugFeedback
      ? AI_NATIVE_RESIDENT_TOOLS_DEBUG
      : AI_NATIVE_RESIDENT_TOOLS
    : toolSet === 'gen2'
      ? memory === 'resident-memory-v2'
        ? associativeRecall
          ? RESIDENT_AGENT_TOOLS_G2_V2_ASSOCIATIVE
          : RESIDENT_AGENT_TOOLS_G2_V2
        : RESIDENT_AGENT_TOOLS_G2
      : RESIDENT_AGENT_TOOLS;

/** Posts one capability call to the town as the connection's resident. */
export type ResidentAgentInvoke = (
  request: OpenToolRequest,
  connection: TownConnection,
) => Promise<unknown>;
export const invokeTown: ResidentAgentInvoke = (request, connection) =>
  townRequest(connection, '/invoke', request);

export type ResidentAgentToolOutcome = {
  /** The capability that reached the town, if any (a refused name or argument never does). */
  readonly capability?: string;
  /** The mechanism operation a `feature.invoke` call ran (tool-diagnostics-v1 counts by it). */
  readonly operation?: string;
  /** An older spelling that was routed to its current path (`feature.invoke`, `enterprise.x.y`). */
  readonly legacy?: string;
  readonly arguments?: Readonly<Record<string, unknown>>;
  /** The town answered ok, or help was given. */
  readonly ok: boolean;
  /** What the model sees (before the driver's size cap): compact JSON, or the tree's help text. */
  readonly content: string;
};
const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const answer = (value: Record<string, unknown>): ResidentAgentToolOutcome => ({
  ok: value.ok === true,
  content: JSON.stringify(value),
});
const refusal = (error: string, extra: Record<string, unknown> = {}): ResidentAgentToolOutcome =>
  answer({ ok: false, error, ...extra });
const text = (ok: boolean, content: string): ResidentAgentToolOutcome => ({ ok, content });

const parseArguments = (raw: string): unknown => {
  try {
    return raw.trim() === '' ? {} : JSON.parse(raw);
  } catch {
    return undefined;
  }
};
/** The command of a `town` call, written as a string or as a list of words. */
const commandOf = (value: unknown): string | undefined =>
  value === undefined
    ? ''
    : typeof value === 'string'
      ? value
      : Array.isArray(value) && value.every((word) => typeof word === 'string')
        ? value.join(' ')
        : undefined;

/**
 * The capability a tool call of the conversation ran or would run: a direct function, or the
 * operation a `town` command names. Undefined for listings, the guide and unknown names.
 */
export function toolCallCapability(
  name: string,
  rawArguments: string,
  gen2 = false,
): OpenToolDefinition | undefined {
  if (name === READ_GUIDE_TOOL) return undefined;
  if (name !== TOWN_TOOL) return residentAgentCapability(name, gen2);
  const args = parseArguments(rawArguments);
  const command = isObject(args) ? commandOf(args.command) : undefined;
  if (command === undefined) return undefined;
  const parsed = parseTownCommand(command, gen2);
  return parsed.kind === 'operation' ? parsed.operation.definition : undefined;
}

/**
 * One tool call. Malformed JSON, unknown names and invalid arguments come back as model-readable
 * errors: a direct function's carries its schema, a `town` operation's its usage, so no second
 * lookup is needed. The town's own validation and capability boundaries still decide everything
 * that reaches it.
 */
export async function executeResidentAgentTool(
  call: { readonly name: string; readonly arguments: string },
  connection: TownConnection,
  invoke: ResidentAgentInvoke = invokeTown,
  options: {
    readonly balanceOfPayments?: boolean;
    readonly toolSet?: ResidentToolSet;
    /** Complete menu lines the model was actually sent before this call (gen2 do consent). */
    readonly seenLines?: readonly string[];
    /** resident-memory-v2: the per-wake frozen memory session (remember/recall). */
    readonly memory?: ResidentMemorySession;
    /** Debug-phase local `feedback` tool enabled for this wake (`ai-native`). */
    readonly debugFeedback?: boolean;
    /** Per-wake side-channel session for local `feedback` recording. */
    readonly feedback?: ResidentFeedbackSession;
  } = {},
): Promise<ResidentAgentToolOutcome> {
  const args = parseArguments(call.arguments);
  if (args === undefined) return refusal('invalid-tool-arguments-json');
  if (!isObject(args)) return refusal('tool-arguments-must-be-an-object');
  if (options.toolSet === AI_NATIVE_TOOL_SET)
    return executeAiNativeTool(call.name, args, connection, invoke, options.memory, {
      ...(options.debugFeedback === undefined ? {} : { debugFeedback: options.debugFeedback }),
      ...(options.feedback === undefined ? {} : { feedback: options.feedback }),
    });
  const tree = options.toolSet === 'gen2' ? townTreeHelpG2 : townTreeHelp;
  if (call.name === TOWN_TOOL)
    return runTown(args, connection, invoke, tree, options.seenLines, options.toolSet === 'gen2');
  const memory = options.toolSet === 'gen2' ? options.memory : undefined;
  const memoryV2 = memory?.policy === RESIDENT_MEMORY_V2_VERSION;
  if (memory !== undefined) {
    if (call.name === 'remember') return memory.remember(args, connection, invoke);
    if (call.name === 'recall') return memory.recall(args);
    if (call.name === 'note')
      return refusal('unknown-tool:note', {
        help: 'resident-memory-v2 has no note: use remember to add one sentence, recall to search your memory',
      });
  }
  // gen2: the ten tools of the generation-2 surface; `org` is the tree under its own name.
  // The app names 组织/政务 in `org` naturally mean the city app menus (look app=…), not tree paths.
  if (options.toolSet === 'gen2' && G2_TOOL_NAMES.has(call.name)) {
    if (call.name === 'org') {
      const command = typeof args.command === 'string' ? args.command.trim() : '';
      const app = /^(组织|政务)(?:\s+menu)?\s*$/u.exec(command)?.[1];
      if (app !== undefined && (args.args === undefined || isObject(args.args))) {
        const extra = isObject(args.args) ? args.args : {};
        const lookArgs = Object.fromEntries(
          Object.entries(extra).filter(([key]) =>
            ['cursor', 'limit', 'object', 'category', 'place', 'more'].includes(key),
          ),
        );
        return executeG2Tool('look', { app, ...lookArgs }, connection, invoke, undefined, memoryV2);
      }
      return runTown(
        { command: args.command, args: args.args },
        connection,
        invoke,
        tree,
        options.seenLines,
        options.toolSet === 'gen2',
      );
    }
    return executeG2Tool(call.name, args, connection, invoke, options.seenLines, memoryV2);
  }
  // The versioned-mechanism entry by its function name (`feature_invoke`), in the tools or not.
  if (loose(call.name) === 'feature-invoke' || call.name === FEATURE_CAPABILITY) {
    const operation = args.operation;
    if (typeof operation !== 'string' || operation.trim() === '')
      return refusal('feature-operation-required', { help: FEATURE_HELP_HINT });
    return runFeature(operation.trim(), args.payload, connection, invoke, call.name);
  }
  if (call.name === READ_GUIDE_TOOL) {
    const page = args.page ?? 'SKILL.md';
    const pages = residentAgentGuidePages(options.balanceOfPayments === true);
    if (typeof page !== 'string')
      return refusal('unknown-guide-page', { pages: Object.keys(pages) });
    if (Object.hasOwn(pages, page)) return answer({ ok: true, page, text: pages[page] });
    // A page named by its words (`labor`, `rules/labor`, `governance_employment`) is the one page
    // whose path holds them all; otherwise the refusal lists the pages.
    const words = page
      .toLowerCase()
      .replace(/\.md$/u, '')
      .split(/[\s/_.-]+/u)
      .filter(Boolean);
    const found = Object.keys(pages).filter((key) =>
      words.every((word) => key.toLowerCase().includes(word)),
    );
    if (found.length === 1) return answer({ ok: true, page: found[0], text: pages[found[0]!] });
    return refusal('unknown-guide-page', {
      pages: found.length > 1 ? found : Object.keys(pages),
    });
  }
  // A capability's function name runs it, in the tools array or not.
  const definition = residentAgentCapability(call.name, options.toolSet === 'gen2');
  if (definition === undefined)
    return refusal(`unknown-tool:${call.name}`, {
      help: 'town {} lists the areas; town {"search": "words"} finds an operation',
    });
  return runCapability(
    definition,
    args,
    connection,
    invoke,
    (error) =>
      refusal(error, {
        tool: capabilityFunctionName(definition.name),
        parameters: parameters(definition),
      }),
    options.seenLines,
    options.toolSet === 'gen2',
  );
}

const nodeName = (node: Exclude<TreeNode, { kind: 'operation' }>) =>
  node.kind === 'root'
    ? 'no command was given'
    : node.kind === 'area'
      ? `${node.area.key} is an area`
      : `${node.group.name} is a group`;

/**
 * `town {command?, args?, search?}`: list a level, show an operation's usage, run it, or search.
 * `arguments` is read as `args` (the name other tools use). Flags written in the command
 * (`orders review --order-id order-7`) are parsed by the CLI grammar and merged with `args`; the
 * same argument given differently in both is refused.
 */
async function runTown(
  input: Record<string, unknown>,
  connection: TownConnection,
  invoke: ResidentAgentInvoke,
  townTreeHelp: ReturnType<typeof townHelp> = TOWN_TREE_HELP,
  seenLines: readonly string[] = [],
  gen2 = false,
): Promise<ResidentAgentToolOutcome> {
  const shapeRefusal = (message: string, capability = 'town.', args?: Record<string, unknown>) => {
    const addendum = menuHandleAddendum(seenLines, capability, args);
    const lines = [message];
    if (typeof addendum.next === 'string' && addendum.next !== '')
      lines.push('', `next: ${addendum.next}`);
    if (Array.isArray(addendum.handles))
      lines.push(
        '',
        `可用的菜单句柄（本次醒来/之前 look 已发出，直接 do 即可）：\n${(addendum.handles as readonly string[]).map((line) => `  ${line}`).join('\n')}`,
      );
    lines.push(
      '',
      '正确写法：town/org {"command": "<area或组> <operation>", "args": {…}}；分类/组可写英文键或中文标题与常见别名（看/问/做/组织/政务…）；醒来简报或 look 的 [handle] 行可直接 do {"handle": "…"}。',
    );
    return text(false, lines.join('\n'));
  };
  const rawArgs = input.args ?? input.arguments;
  const commandForGuidance = () =>
    typeof input.command === 'string' ? input.command.replace(/\s+/gu, '.') : 'town.';
  if (input.args !== undefined && input.arguments !== undefined)
    return shapeRefusal(
      'town: give the arguments once, as "args".',
      commandForGuidance(),
      isObject(rawArgs) ? rawArgs : undefined,
    );
  if (rawArgs !== undefined && !isObject(rawArgs))
    return shapeRefusal(
      'town: "args" must be an object of argument names and values.',
      commandForGuidance(),
    );
  const rawCommand = commandOf(input.command);
  if (rawCommand === undefined)
    return shapeRefusal(
      'town: "command" must be a string, e.g. "orders review".',
      commandForGuidance(),
    );
  const prepared = prepareTownCommand(rawCommand, gen2);
  const mergedArgs: Record<string, unknown> | undefined =
    Object.keys(prepared.inlineArgs).length === 0 && rawArgs === undefined
      ? undefined
      : { ...prepared.inlineArgs, ...(rawArgs ?? {}) };
  const given: Record<string, unknown> | undefined = mergedArgs;
  const command = prepared.command;
  const feature = featurePath(command);
  if (feature !== undefined) return runFeatureCommand(feature, given, connection, invoke);
  if (input.search !== undefined && typeof input.search !== 'string')
    return shapeRefusal('town: "search" must be a string of words.', commandForGuidance());
  // A model sometimes writes town {"command": "search words"} instead of the tool's search field.
  const aliasSearch = input.search === undefined ? /^search(?:\s+|$)/iu.exec(command) : null;
  if (aliasSearch !== null) {
    const words = command.slice(aliasSearch[0].length).trim();
    if (words === '')
      return shapeRefusal(
        'town: search needs words: town {"search": "words"}.',
        commandForGuidance(),
      );
    return text(true, townTreeHelp.search(words, { kind: 'root' }));
  }
  // resident-harness-v2: this town's mechanism groups and operations are groups of the same tree.
  // A group key (`banking`) or the Chinese title the reference prints after it (`司法`), an
  // operation's own name (`ledger.statement`), its words (`ledger statement`) or the group and
  // the name (`banking bank.loan.offer`) reach it; an exact operation name of this town wins over
  // a static `group.operation` alias.
  const mechanism = await mechanismCommand(command, connection, invoke, 'before');
  if (mechanism?.kind === 'unknown-operation') {
    const members = mechanism.listing.operations
      .filter((entry) => entry.group === mechanism.group)
      .map((entry) => entry.name);
    const near = nearestNames(mechanism.word, members);
    const related = relatedOperationPaths(mechanism.word, mechanism.listing).filter(
      (path) => !members.includes(path),
    );
    return text(
      false,
      [
        `town: ${mechanism.group} is a group of this town, but has no operation named '${mechanism.word}'.${near.length === 0 ? '' : ` Nearest operations in ${mechanism.group}: ${near.join(', ')}.`}`,
        ...(related.length === 0 ? [] : [`Related operations elsewhere: ${related.join(', ')}.`]),
        '',
        mechanismGroupListing(mechanism.group, mechanism.listing),
      ].join('\n'),
    );
  }
  if (mechanism?.kind === 'disabled-group')
    return text(
      false,
      `town: this town enables no ${mechanism.group} operations. Enabled mechanism groups: ${[...new Set(mechanism.listing.operations.map((entry) => entry.group ?? '').filter(Boolean))].join(', ') || 'none'}.`,
    );
  if (mechanism?.kind === 'group') {
    if (given !== undefined && Object.keys(given).length > 0)
      return text(
        false,
        `town: ${mechanism.group} is a group; name an operation to run with "args".\n\n${mechanismGroupListing(mechanism.group, mechanism.listing)}`,
      );
    return text(true, mechanismGroupListing(mechanism.group, mechanism.listing));
  }
  if (mechanism?.kind === 'operation' && mechanism.exact)
    return runFeatureCommand(
      {
        operation: mechanism.name,
        help: mechanism.help,
        ...(mechanism.legacy === undefined ? {} : { legacy: mechanism.legacy }),
      },
      given,
      connection,
      invoke,
    );
  const parsed = parseTownCommand(command, gen2);
  if (parsed.kind === 'unreadable')
    return text(
      false,
      `town: cannot read the command (${parsed.error}). Write the path as words, e.g. "orders review", and the arguments as "args".`,
    );
  if (parsed.kind === 'not-found') {
    const missed = await mechanismCommand(command, connection, invoke, 'after');
    if (missed?.kind === 'operation')
      return runFeatureCommand(
        { operation: missed.name, help: missed.help },
        given,
        connection,
        invoke,
      );
    const listing = await featureListing(connection, invoke);
    const names =
      'error' in listing
        ? []
        : [
            ...new Set(listing.operations.flatMap((entry) => [entry.group ?? '', entry.name])),
          ].filter(Boolean);
    const related = relatedOperationPaths(
      parsed.word,
      'error' in listing ? undefined : listing,
      gen2,
    ).slice(0, 4);
    return text(
      false,
      `${townTreeHelp.notFound(parsed.at, parsed.word, names)}${related.length === 0 ? '' : `\nRelated operations: ${related.join(', ')}.`}`,
    );
  }
  const search = input.search?.trim() ?? '';
  if (search !== '') {
    const under: Exclude<TreeNode, { kind: 'operation' }> =
      parsed.kind === 'operation'
        ? { kind: 'group', group: groupOf(parsed.operation, gen2) }
        : parsed;
    return text(true, townTreeHelp.search(search, under));
  }
  if (parsed.kind !== 'operation') {
    // Empty args with a listing is a listing; arguments for something that is not an operation
    // are refused with the listing, so the next call can name one.
    if (given === undefined || Object.keys(given).length === 0)
      return text(true, townTreeHelp.listing(parsed));
    return text(
      false,
      `town: ${nodeName(parsed)}; name an operation to run with "args".\n\n${townTreeHelp.listing(parsed)}`,
    );
  }
  const { operation } = parsed;
  const { definition } = operation;
  const bare = given === undefined && parsed.rest.length === 0;
  if (parsed.help || (bare && requiresArguments(definition)))
    return text(true, townTreeHelp.usage(operation));
  // Naming an operation is how its usage is asked for, so one that changes something and takes
  // arguments, all of them optional, does not run on its name alone.
  if (bare && definition.mutates && Object.keys(definition.inputSchema.properties).length > 0)
    return text(
      true,
      `${townTreeHelp.usage(operation)}\n\nEvery argument is optional. To run it with none: ${TOWN_TOOL} ${JSON.stringify({ command: operation.path, args: {} })}`,
    );
  const refused = (error: string) => {
    const hint = townRefusalHint(error, operation.definition.name);
    const addendum = menuHandleAddendum(
      seenLines,
      operation.definition.name,
      isObject(given) ? given : undefined,
      hint,
    );
    const lines = [`error: ${error}`];
    if (typeof addendum.next === 'string' && addendum.next !== '')
      lines.push('', `next: ${addendum.next}`);
    if (Array.isArray(addendum.handles))
      lines.push(
        '',
        `可用的菜单句柄（本次醒来/之前 look 已发出，直接 do 即可）：\n${(addendum.handles as readonly string[]).map((line) => `  ${line}`).join('\n')}`,
      );
    lines.push(
      '',
      '正确写法：town/org {"command": "<area或组> <operation>", "args": {…}}；分类/组可写英文键或中文标题与常见别名（看/问/做/组织/政务…）；醒来简报或 look 的 [handle] 行可直接 do {"handle": "…"}。',
      '',
      townTreeHelp.usage(operation),
    );
    return text(false, lines.join('\n'));
  };
  const positional: string[] = [];
  const flagStart = parsed.rest.findIndex((word) => word.startsWith('-'));
  const beforeFlags = flagStart < 0 ? parsed.rest : parsed.rest.slice(0, flagStart);
  const flagRest = flagStart < 0 ? [] : parsed.rest.slice(flagStart);
  let flags: Record<string, unknown>;
  try {
    flags = flagArguments(operation, flagRest);
  } catch (error) {
    return refused(error instanceof Error ? error.message : String(error));
  }
  // Positional words a model writes after the operation: an enum value for section, a known
  // office, or the operation's own ID (e.g. `governance offices candidates`, `governance vote p-1`).
  const properties = operation.definition.inputSchema.properties;
  for (const word of beforeFlags) {
    const section = properties.section?.enum as readonly unknown[] | undefined;
    if (properties.section !== undefined && section?.includes(word) === true) {
      positional.push(`section:${word}`);
      continue;
    }
    if (properties.id !== undefined && !Object.hasOwn(flags, 'id')) {
      positional.push(`id:${word}`);
      continue;
    }
    positional.push(`unrecognized:${word}`);
  }
  const positionalArgs: Record<string, unknown> = {};
  for (const entry of positional) {
    const colon = entry.indexOf(':');
    const name = entry.slice(0, colon);
    const value = entry.slice(colon + 1);
    if (name === 'unrecognized')
      return refused(
        `expected-flag:${value} (write arguments after the path, e.g. ${operation.path} --section acts)`,
      );
    positionalArgs[name] = value;
  }
  const stated: Record<string, unknown> = { ...given };
  for (const [name, value] of Object.entries(positionalArgs))
    if (stated[name] === undefined) stated[name] = value;
  for (const [name, value] of Object.entries(flags))
    if (Object.hasOwn(stated, name) && JSON.stringify(stated[name]) !== JSON.stringify(value))
      return refused(`conflicting-argument:${name} (given in the command and in args)`);
  return runCapability(
    operation.definition,
    { ...flags, ...stated },
    connection,
    invoke,
    refused,
    seenLines,
    gen2,
  );
}

const groupOf = (operation: TreeOperation, gen2 = false) =>
  (gen2 ? TOWN_TREE_G2 : TOWN_TREE)
    .flatMap((area) => area.groups)
    .find((group) => group.operations.includes(operation))!;

async function runCapability(
  definition: OpenToolDefinition,
  given: Record<string, unknown>,
  connection: TownConnection,
  invoke: ResidentAgentInvoke,
  refused: (error: string) => ResidentAgentToolOutcome,
  seenLines?: readonly string[],
  gen2 = false,
): Promise<ResidentAgentToolOutcome> {
  // As the `town` CLI does: a required list that may be empty can be left out.
  const args = withOmittedArrays(definition, given);
  const invalid = validateOpenToolArguments(definition, args);
  if (invalid !== undefined) return refused(invalid);
  const reached = { capability: definition.name, arguments: args };
  // A fresh request ID per call, as the CLI does by default; a retry is a new request.
  const requestId = randomUUID();
  try {
    const result = await invoke({ name: definition.name, arguments: args, requestId }, connection);
    if (!isObject(result)) throw new Error('invalid-town-response');
    const shown = residentCliResult(definition.name, result, 'function');
    if (result.ok !== true && gen2) {
      const content = { ...shown };
      const error = typeof content.error === 'string' ? content.error : '';
      const data = isObject(content.data) ? content.data : undefined;
      const dataNext = data !== undefined && typeof data.next === 'string' ? data.next : undefined;
      const next = dataNext ?? townRefusalHint(error, definition.name);
      if (next !== undefined && content.next === undefined) content.next = next;
      const addendum = menuHandleAddendum(seenLines, definition.name, args);
      if (Array.isArray(addendum.handles) && content.handles === undefined)
        content.handles = addendum.handles;
      return { ...reached, ok: false, content: JSON.stringify(content) };
    }
    return {
      ...reached,
      ok: result.ok === true,
      content: JSON.stringify(shown),
    };
  } catch (error) {
    // The town may or may not have committed it: say so, as the CLI does.
    return {
      ...refusal(error instanceof Error ? error.message : 'transport-error', {
        outcome: 'unknown-check-before-retrying',
      }),
      ...reached,
    };
  }
}

export { operationAtPath, operationNamed };

/**
 * The versioned mechanisms a town enabled (W1/W2a/W2b), reached as `town feature <operation>`.
 * They are not static rows of the tree: which ones exist is a fact of the town, so the tree asks
 * the town (`feature.invoke` with `list`) and a town that enabled none answers that it has none.
 * The static tree, its help and the tools array stay exactly the same for every town.
 */
const FEATURE_CAPABILITY = 'feature.invoke';
const FEATURE_GROUP = 'feature';
const FEATURE_HELP_HINT = 'town {"command": "feature"} lists the operations this town enabled';
const loose = (name: string) => name.toLowerCase().replace(/_/gu, '-');

type FeaturePath = {
  readonly operation?: string;
  readonly help: boolean;
  /** The older spelling the call used, when it was routed to the current path. */
  readonly legacy?: string;
};

/** `feature`, `town feature list`, `feature skill.practice --help`, `feature.invoke`… or undefined. */
function featurePath(command: string): FeaturePath | undefined {
  const words = command.trim().split(/\s+/u).filter(Boolean);
  while (words[0]?.toLowerCase() === 'town') words.shift();
  const first = words[0] === undefined ? undefined : loose(words[0]);
  if (first !== FEATURE_GROUP && first !== 'feature.invoke' && first !== 'feature-invoke')
    return undefined;
  const rest = words.slice(1);
  const help = rest.some((word) => ['help', '--help', '-h'].includes(word.toLowerCase()));
  const operation = rest.find((word) => !['help', '--help', '-h'].includes(word.toLowerCase()));
  const legacy = first === FEATURE_GROUP ? {} : { legacy: first };
  return operation === undefined || operation === 'list'
    ? { help, ...legacy }
    : { operation, help, ...legacy };
}

type FeatureListing = {
  readonly operations: readonly {
    readonly name: string;
    readonly description?: string;
    readonly payload?: string;
    /** The tree group it belongs to (resident-harness-v2). */
    readonly group?: string;
    /** Who may run it, when not everyone may ("需要：…"). */
    readonly requires?: string;
  }[];
};

/**
 * A town's enabled mechanisms never change after founding, so one listing per town connection is
 * read once per process and kept (per invoke function, so separate towns in one process do not
 * share it). A failed read is not kept.
 */
const listings = new WeakMap<
  ResidentAgentInvoke,
  Map<string, FeatureListing | { readonly error: string }>
>();
async function featureListing(
  connection: TownConnection,
  invoke: ResidentAgentInvoke,
): Promise<FeatureListing | { readonly error: string }> {
  const byTown =
    listings.get(invoke) ?? new Map<string, FeatureListing | { readonly error: string }>();
  listings.set(invoke, byTown);
  const key = `${connection.endpoint}\n${connection.token}`;
  const kept = byTown.get(key);
  if (kept !== undefined) return kept;
  const read = await readFeatureListing(connection, invoke);
  // What the town answered holds for good; a transport failure is tried again next time.
  if (!('transient' in read)) byTown.set(key, read);
  return read;
}
async function readFeatureListing(
  connection: TownConnection,
  invoke: ResidentAgentInvoke,
): Promise<FeatureListing | { readonly error: string; readonly transient?: true }> {
  try {
    const result = await invoke(
      { name: FEATURE_CAPABILITY, arguments: { operation: 'list' }, requestId: randomUUID() },
      connection,
    );
    if (!isObject(result)) return { error: 'invalid-town-response' };
    if (result.ok !== true)
      return {
        error: typeof result.error === 'string' ? result.error : 'feature-not-enabled',
      };
    const data = result.data;
    return isObject(data) && Array.isArray(data.operations)
      ? (data as FeatureListing)
      : { error: 'invalid-town-response' };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'transport-error', transient: true };
  }
}

const featureUsage = (entry: FeatureListing['operations'][number]) =>
  `${entry.name} — ${entry.description ?? ''}${entry.requires === undefined ? '' : ` [需要：${entry.requires}]`}${entry.payload === undefined ? '' : `\n    args: ${entry.payload}`}`;

const HELP_WORD = /^(?:help|--help|-h)$/iu;
type MechanismCommand =
  | { readonly kind: 'group'; readonly group: string; readonly listing: FeatureListing }
  | {
      readonly kind: 'operation';
      readonly name: string;
      readonly help: boolean;
      /** Named exactly as one word: it wins over a static `group.operation` alias. */
      readonly exact: boolean;
      /** An older spelling with a group prefix (`enterprise.ledger.statement`). */
      readonly legacy?: string;
    }
  | {
      readonly kind: 'unknown-operation';
      readonly group: string;
      readonly word: string;
      readonly listing: FeatureListing;
    }
  | { readonly kind: 'disabled-group'; readonly group: string; readonly listing: FeatureListing };

/** A hint after a refused operation argument, saying what the value is rather than retrying. */
function townRefusalHint(error: string, capability?: string): string | undefined {
  if (capability?.startsWith('courts.'))
    return `这个二代镇打官司用 appeal 工具（不是 courts.*）：${APPEAL_USAGE_TEXT}`;
  if (/^missing-argument:expectedRevision\b/u.test(error))
    return 'expectedRevision 是被操作对象自己的 revision（不是 town 返回的全局 revision）：先用 town governance read 或 look app=政务 看当前提案的 revision，再原样填入；能点政务菜单里的句柄则直接 do 该句柄。';
  if (/^missing-argument:recipientId\b/u.test(error))
    return 'messages send 的参数名是 recipientId（不是 to）；日常发话直接用 say 工具：say {"to": "居民ID", "text": "…"}。';
  if (/^invalid-number:limit\b/u.test(error) || /^invalid-number:offset\b/u.test(error))
    return 'limit 最多 30、offset 从 0 开始；按用法里的范围重写。';
  return undefined;
}

/** Operation paths and enabled mechanism operations whose name or description holds the word. */
function relatedOperationPaths(word: string, listing?: FeatureListing, gen2 = false): string[] {
  const target = loose(word);
  if (target.length < 2) return [];
  const staticMatches = (gen2 ? TOWN_TREE_G2 : TOWN_TREE)
    .flatMap((area) => area.groups)
    .flatMap((group) =>
      group.operations
        .filter(
          (operation) =>
            loose(operation.path).includes(target) ||
            loose(operation.name).includes(target) ||
            (operation.definition.description ?? '').toLowerCase().includes(target),
        )
        .map((operation) => operation.path),
    );
  const featureMatches = (listing?.operations ?? [])
    .filter(
      (entry) =>
        loose(entry.name).includes(target) ||
        (entry.description ?? '').toLowerCase().includes(target) ||
        loose(entry.group ?? '').includes(target),
    )
    .map((entry) => entry.name);
  return [...new Set([...staticMatches, ...featureMatches])].slice(0, 6);
}

/**
 * What a command names among this town's mechanisms, if anything: a group, or an operation by its
 * exact name, its group and name, or its words joined by dots (`ledger statement`,
 * `bank loan offer`). Only path words count (up to the first flag); help words ask for usage.
 */
async function mechanismCommand(
  command: string,
  connection: TownConnection,
  invoke: ResidentAgentInvoke,
  stage: 'before' | 'after',
): Promise<MechanismCommand | undefined> {
  const words = command.trim().split(/\s+/u).filter(Boolean);
  while (words[0]?.toLowerCase() === 'town') words.shift();
  const flagAt = words.findIndex((word) => word.startsWith('-') && !HELP_WORD.test(word));
  const path = flagAt < 0 ? words : words.slice(0, flagAt);
  const help = words.some((word) => HELP_WORD.test(word));
  const plain = path.filter((word) => !HELP_WORD.test(word)).map((word) => word.toLowerCase());
  const first = plain[0];
  if (first === undefined) return undefined;
  const group = mechanismGroupOf(first);
  // Before the static tree is tried, only a mechanism group or a dotted word that is not a static
  // capability's own name needs the listing; after a miss, the words joined by dots too.
  const candidate =
    group !== undefined ||
    (first.includes('.') && residentAgentCapabilityByName(first) === undefined);
  if (!candidate && (stage === 'before' || plain.length < 2)) return undefined;
  const listing = await featureListing(connection, invoke);
  if ('error' in listing) return undefined;
  const names = new Set(listing.operations.map((entry) => entry.name));
  if (group !== undefined) {
    const members = listing.operations.filter((entry) => entry.group === group);
    if (plain.length === 1)
      return members.length > 0
        ? { kind: 'group', group, listing }
        : { kind: 'disabled-group', group, listing };
    const rest = plain.slice(1);
    const name = [rest[0]!, rest.join('.')].find((candidate) => names.has(candidate));
    if (name !== undefined) return { kind: 'operation', name, help, exact: true };
    return members.length > 0
      ? { kind: 'unknown-operation', group, word: rest[0]!, listing }
      : { kind: 'disabled-group', group, listing };
  }
  if (plain.length === 1) {
    if (names.has(first)) return { kind: 'operation', name: first, help, exact: true };
    // An older spelling with its group in front (`enterprise.ledger.statement`, W3-era prompts).
    const [prefix, ...rest] = first.split('.');
    const name = rest.join('.');
    return prefix !== undefined &&
      (MECHANISM_GROUP_KEYS.has(prefix) || prefix === FEATURE_GROUP) &&
      names.has(name)
      ? { kind: 'operation', name, help, exact: true, legacy: first }
      : undefined;
  }
  for (let length = plain.length; length >= 2; length--) {
    const name = plain.slice(0, length).join('.');
    if (names.has(name)) return { kind: 'operation', name, help, exact: false };
  }
  return names.has(first) ? { kind: 'operation', name: first, help, exact: true } : undefined;
}

const MECHANISM_GROUP_KEYS = new Set(FEATURE_GROUPS.map((group) => group.key));
/** The Chinese title each mechanism group prints before its colon, as a command alias. */
const MECHANISM_GROUP_TITLES = new Map(
  FEATURE_GROUPS.flatMap((group) => {
    const title = group.plain.split(/[：:]/u)[0]?.trim();
    return title === undefined || title === '' ? [] : [[title, group.key] as const];
  }),
);
function mechanismGroupOf(word: string): string | undefined {
  const lower = word.toLowerCase();
  if (MECHANISM_GROUP_KEYS.has(lower)) return lower;
  return MECHANISM_GROUP_TITLES.get(word.trim());
}
/** A static capability by its exact catalog name (`orders.review`), not by an alias. */
const residentAgentCapabilityByName = (name: string) => definitions.get(name);
const mechanismPlain = (key: string) =>
  FEATURE_GROUPS.find((group) => group.key === key)?.plain ?? '';

/** One mechanism group of this town: its enabled operations, gated ones marked with their need. */
function mechanismGroupListing(group: string, listing: FeatureListing): string {
  return [
    `${group} — ${mechanismPlain(group)}`,
    'usage: town {"command": "<operation>", "args": {…}}',
    '',
    'operations (this town):',
    ...listing.operations
      .filter((entry) => entry.group === group)
      .map((entry) => `  ${featureUsage(entry)}`),
    '',
    'An operation runs by its own name with "args" (its payload object; {} when it takes none); named alone it shows its usage. One marked 需要 is for the holder of that role; town {"command": "mine"} lists the roles you hold.',
  ].join('\n');
}

async function runFeatureCommand(
  path: FeaturePath,
  given: unknown,
  connection: TownConnection,
  invoke: ResidentAgentInvoke,
): Promise<ResidentAgentToolOutcome> {
  if (path.operation !== undefined && !path.help && given !== undefined)
    return runFeature(path.operation, given, connection, invoke, path.legacy);
  // `feature.invoke` written as a town command with its old arguments ({operation, payload}):
  // the operation runs, and the result says the name to use (never a listing taken for a result).
  const named =
    isObject(given) && typeof given.operation === 'string' ? given.operation.trim() : '';
  if (path.operation === undefined && !path.help && named !== '' && named !== 'list')
    return runFeature(
      named,
      (given as Record<string, unknown>).payload ?? {},
      connection,
      invoke,
      path.legacy ?? 'feature',
    );
  const listing = await featureListing(connection, invoke);
  if ('error' in listing)
    return text(
      false,
      `town: this town has no versioned mechanism to run (${listing.error}). Everything else is in the tree: town {}.`,
    );
  const usage = 'usage: town {"command": "<operation>", "args": {…}}';
  if (path.operation === undefined)
    return text(
      true,
      [
        'this town\'s mechanisms, by group (a group lists its operations: town {"command": "<group>"})',
        usage,
        '',
        ...FEATURE_GROUPS.flatMap((group) => {
          const count = listing.operations.filter((entry) => entry.group === group.key).length;
          return count === 0 ? [] : [`  ${group.key} — ${group.plain} (${count})`];
        }),
        '',
        'An operation runs by its own name with "args" (its payload object; {} when it takes none).',
      ].join('\n'),
    );
  const entry = listing.operations.find((candidate) => candidate.name === path.operation);
  if (entry === undefined) {
    const near = nearestNames(
      path.operation,
      listing.operations.map((candidate) => candidate.name),
    );
    return text(
      false,
      `town: this town has no mechanism operation named '${path.operation}'. Nearest: ${near.join(', ')}.\n\n${usage}`,
    );
  }
  return text(
    true,
    `usage: town {"command": "${entry.name}", "args": ${entry.payload ?? '{…}'}}\n\n${entry.description ?? ''}${entry.requires === undefined ? '' : `\n需要：${entry.requires}（town {"command": "mine"} lists the roles you hold）`}\n\nTo run it with no arguments: town ${JSON.stringify({ command: entry.name, args: {} })}`,
  );
}

/** Run one operation through the town's `feature.invoke`; its payload travels as JSON text. */
async function runFeature(
  operation: string,
  payload: unknown,
  connection: TownConnection,
  invoke: ResidentAgentInvoke,
  legacy?: string,
): Promise<ResidentAgentToolOutcome> {
  let json: string | undefined;
  if (payload === undefined) json = undefined;
  else if (typeof payload === 'string') json = payload;
  else if (isObject(payload)) json = JSON.stringify(payload);
  else return refusal('feature-payload-must-be-an-object', { help: FEATURE_HELP_HINT });
  const args = { operation, ...(json === undefined ? {} : { payload: json }) };
  const reached = {
    capability: FEATURE_CAPABILITY,
    operation,
    arguments: args,
    ...(legacy === undefined ? {} : { legacy }),
  };
  // An older spelling ran under its current name; the result says that name once.
  const routed =
    legacy === undefined
      ? {}
      : { routedAs: `town {"command": "${operation}", "args": {…}} (${legacy} is an older name)` };
  try {
    const result = await invoke(
      { name: FEATURE_CAPABILITY, arguments: args, requestId: randomUUID() },
      connection,
    );
    if (!isObject(result)) throw new Error('invalid-town-response');
    return {
      ...reached,
      ok: result.ok === true,
      content: JSON.stringify({
        ...residentCliResult(FEATURE_CAPABILITY, result, 'function'),
        ...routed,
      }),
    };
  } catch (error) {
    return {
      ...refusal(error instanceof Error ? error.message : 'transport-error', {
        outcome: 'unknown-check-before-retrying',
      }),
      ...reached,
    };
  }
}
