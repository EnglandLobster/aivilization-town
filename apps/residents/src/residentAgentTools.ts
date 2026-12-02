import { randomUUID } from 'node:crypto';
import {
  validateOpenToolArguments,
  withOmittedArrays,
  type OpenToolDefinition,
  type OpenToolRequest,
} from '@aivilization/agent-runtime';
import type { ChatTool } from '@aivilization/llm';
import { capabilityFunctionName } from '@aivilization/worker';
import { RESIDENT_COMMANDS } from './cliCatalog';
import { CLI_GUIDE_AREAS, groupArea } from './cliGuide';
import { residentCliResult } from './cliResult';
import {
  DESCRIBE_TOOLS,
  functionFormText,
  LIST_TOOLS,
  READ_GUIDE_TOOL,
  toolSignature,
} from './commandForms';
import { residentSkillPages } from './residentSkill';
import { townRequest, type TownConnection } from './townConnection';

/**
 * The native resident agent's tools: typed functions generated from the capability catalog,
 * executed through the same identity-bound `/invoke` path as the `town` CLI (the CLI parses argv
 * into exactly this name and these arguments). Identity comes from the connection's credential;
 * no tool takes an actor. The array is static per prompt version and the same for every resident,
 * so it stays in the provider's cached prefix.
 *
 * The everyday set, chosen from the 12-resident real run of 2026-12-01 (240 wakes, 1,789 calls):
 * every capability called at least 12 times, counting direct calls and call_tool targets under
 * any spelling, leaving out calls that capability changes since made unnecessary (stocks_create:
 * gather and deposit make the stock); plus cognition_list and memory_search, which the system
 * prompt names for reading the notebook and the archive; plus three acts of an ordinary day that
 * a 12-resident run of under two simulated days saw little of (study, trading with the outside
 * market, reading a message). The threshold keeps the array under 25k characters (10 would add
 * orders_create and orders_pay, about 1.2k). Every other capability is one list_tools and
 * describe_tools away; nothing is hidden or ranked.
 */
export const RESIDENT_AGENT_EVERYDAY_CAPABILITIES = [
  'world.observe',
  'memory.search',
  'cognition.list',
  'cognition.update',
  'schedule.wait',
  'schedule.plan',
  'world.move',
  'world.eat',
  'world.sleep',
  'world.work',
  'world.study',
  'world.apply_exam',
  'world.trade',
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
/** `education_apply_exam` for `education_apply-exam`: the spelling models write for a hyphen. */
const loose = (name: string) => name.replace(/-/gu, '_');
const byLooseName = new Map(
  RESIDENT_COMMANDS.map((command) => [
    loose(capabilityFunctionName(command.definition.name)),
    command.definition,
  ]),
);
/** A capability by function name (`production_start`), capability name or CLI route. */
export function residentAgentCapability(name: string): OpenToolDefinition | undefined {
  const exact = definitions.get(name);
  if (exact !== undefined) return exact;
  const spaced = name.trim().replace(/^town\s+/u, '');
  return (
    RESIDENT_COMMANDS.find(
      (command) =>
        capabilityFunctionName(command.definition.name) === name || command.route === spaced,
    )?.definition ?? byLooseName.get(loose(name))
  );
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

const EVERYDAY = new Set<string>(RESIDENT_AGENT_EVERYDAY_CAPABILITIES);
/** One listing line; a tool in the tools array is named, its schema already at hand. */
function listingLine(definition: OpenToolDefinition): string {
  if (EVERYDAY.has(definition.name))
    return `${capabilityFunctionName(definition.name)} — in your tool list`;
  return `${toolSignature(definition)} — ${toolPurpose(functionText(definition.description))}`;
}

/** Level 0 of the tool index: one line per area, with the groups (tool-name prefixes) it covers. */
export function toolAreas(): string {
  return CLI_GUIDE_AREAS.map(
    (area) =>
      `${area.key} — ${area.title}: ${area.groups.map((g) => `${g.group}（${g.plain}）`).join('; ')}`,
  ).join('\n');
}

/**
 * Level 1: an area's (or a group's) tools, or the tools whose name, description or group purpose
 * contain all the given words, as one line each in catalog order. Level 2 is describe_tools for
 * schemas, level 3 call_tool. Results are tool results, so the tools array never changes.
 */
export const LIST_TOOLS_TOOL: ChatTool = {
  name: LIST_TOOLS,
  description:
    'List tools in catalog order, one line each: name(arguments) — purpose. "?" marks an optional argument; a type is shown unless it is text. With area: every tool of that area (or of one group, a tool-name prefix). With search: tools whose name or purpose contain all the words, across all areas or within area. Without either: the areas. Documentation only: it does not check what your world enables or permits.',
  parameters: {
    type: 'object',
    properties: {
      area: {
        type: 'string',
        maxLength: 40,
        description: `An area (${CLI_GUIDE_AREAS.map((area) => area.key).join(', ')}) or a group`,
      },
      search: {
        type: 'string',
        maxLength: 100,
        description: 'Words that must all appear in a tool name, description or group purpose',
      },
    },
    required: [],
    additionalProperties: false,
  },
};
export const DESCRIBE_TOOLS_TOOL: ChatTool = {
  name: DESCRIBE_TOOLS,
  description:
    'The full description and parameter schema of each named tool, for calling it with call_tool.',
  parameters: {
    type: 'object',
    properties: {
      names: {
        type: 'array',
        items: { type: 'string', maxLength: 64 },
        minItems: 1,
        maxItems: 8,
        description: 'Tool names, e.g. governance_offices',
      },
    },
    required: ['names'],
    additionalProperties: false,
  },
};
export const CALL_TOOL: ChatTool = {
  name: 'call_tool',
  description:
    'Run any town capability by its tool name (e.g. governance_offices) with its arguments, as yourself.',
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string', maxLength: 64, description: 'Tool name' },
      arguments: { type: 'object', description: "That tool's arguments" },
    },
    required: ['name', 'arguments'],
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
  LIST_TOOLS_TOOL,
  DESCRIBE_TOOLS_TOOL,
  CALL_TOOL,
  READ_GUIDE,
];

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
  readonly arguments?: Readonly<Record<string, unknown>>;
  /** The town answered ok. */
  readonly ok: boolean;
  /** Compact JSON the model sees (before the driver's size cap). */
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

let guidePages: Readonly<Record<string, string>> | undefined;
/** The guide as the native agent reads it: every command in function form. */
export function residentAgentGuidePages(): Readonly<Record<string, string>> {
  guidePages ??= residentSkillPages('function');
  return guidePages;
}

/**
 * One tool call. Malformed JSON, unknown names and invalid arguments come back as model-readable
 * errors (an argument error carries the tool's schema, so no second lookup is needed); the town's
 * own validation and capability boundaries still decide everything that reaches it.
 */
export async function executeResidentAgentTool(
  call: { readonly name: string; readonly arguments: string },
  connection: TownConnection,
  invoke: ResidentAgentInvoke = invokeTown,
): Promise<ResidentAgentToolOutcome> {
  let args: unknown;
  try {
    args = call.arguments.trim() === '' ? {} : JSON.parse(call.arguments);
  } catch {
    return refusal('invalid-tool-arguments-json');
  }
  if (!isObject(args)) return refusal('tool-arguments-must-be-an-object');
  if (call.name === LIST_TOOLS) return listTools(args);
  if (call.name === DESCRIBE_TOOLS) return describeTools(args);
  if (call.name === READ_GUIDE_TOOL) {
    const page = args.page ?? 'SKILL.md';
    const pages = residentAgentGuidePages();
    if (typeof page !== 'string' || !Object.hasOwn(pages, page))
      return refusal('unknown-guide-page', { index: 'read_guide without page' });
    return answer({ ok: true, page, text: pages[page] });
  }
  if (call.name === CALL_TOOL.name) {
    if (typeof args.name !== 'string') return refusal('call_tool-needs-name');
    if (args.arguments !== undefined && !isObject(args.arguments))
      return refusal('call_tool-arguments-must-be-an-object');
    return runCapability(args.name, args.arguments ?? {}, connection, invoke);
  }
  return runCapability(call.name, args, connection, invoke);
}

async function runCapability(
  name: string,
  given: Record<string, unknown>,
  connection: TownConnection,
  invoke: ResidentAgentInvoke,
): Promise<ResidentAgentToolOutcome> {
  const definition = residentAgentCapability(name);
  if (definition === undefined)
    return refusal(`unknown-tool:${name}`, { help: 'list_tools with search or an area' });
  const tool = capabilityFunctionName(definition.name);
  // As the `town` CLI does: a required list that may be empty can be left out.
  const args = withOmittedArrays(definition, given);
  const invalid = validateOpenToolArguments(definition, args);
  if (invalid !== undefined) return refusal(invalid, { tool, parameters: parameters(definition) });
  const reached = { capability: definition.name, arguments: args };
  // A fresh request ID per call, as the CLI does by default; a retry is a new request.
  const requestId = randomUUID();
  try {
    const result = await invoke({ name: definition.name, arguments: args, requestId }, connection);
    if (!isObject(result)) throw new Error('invalid-town-response');
    return {
      ...reached,
      ok: result.ok === true,
      content: JSON.stringify(residentCliResult(definition.name, result, 'function')),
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

/** Lines in one listing, within a tool result's cap (24,000 characters) at any catalog size. */
const LISTING_LINES = 80;
function listTools(args: Record<string, unknown>): ResidentAgentToolOutcome {
  if (args.area !== undefined && typeof args.area !== 'string') return refusal('invalid-area');
  if (args.search !== undefined && typeof args.search !== 'string')
    return refusal('invalid-search');
  const areaName = args.area?.trim();
  const area =
    areaName === undefined || areaName === ''
      ? undefined
      : (CLI_GUIDE_AREAS.find((entry) => entry.key === areaName) ?? groupArea(areaName));
  if (areaName !== undefined && areaName !== '' && area === undefined)
    return refusal('unknown-area', { areas: CLI_GUIDE_AREAS.map((entry) => entry.key) });
  const terms = (args.search ?? '').toLowerCase().split(/\s+/u).filter(Boolean);
  if (area === undefined && terms.length === 0) return answer({ ok: true, areas: toolAreas() });
  // A group name lists that group alone; an area name lists all its groups.
  const groups = new Set(
    area === undefined
      ? CLI_GUIDE_AREAS.flatMap((entry) => entry.groups.map((group) => group.group))
      : area.key === areaName
        ? area.groups.map((group) => group.group)
        : [areaName!],
  );
  const plain = new Map(
    CLI_GUIDE_AREAS.flatMap((entry) => entry.groups.map((group) => [group.group, group.plain])),
  );
  const matching = RESIDENT_COMMANDS.filter((command) => {
    const group = command.route.split(' ')[0]!;
    if (!groups.has(group)) return false;
    const text =
      `${capabilityFunctionName(command.definition.name)} ${functionText(command.definition.description)} ${plain.get(group) ?? ''}`.toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  const lines = matching.slice(0, LISTING_LINES).map((command) => listingLine(command.definition));
  return answer({
    ok: true,
    ...(area === undefined ? {} : { area: areaName, title: area.title }),
    ...(terms.length === 0 ? {} : { search: args.search }),
    tools: lines,
    ...(matching.length > lines.length
      ? { more: `${matching.length - lines.length} more match; add words or name an area` }
      : {}),
    ...(matching.length === 0
      ? { hint: 'No tool matches all the words; try fewer or English words, or an area.' }
      : {}),
  });
}

function describeTools(args: Record<string, unknown>): ResidentAgentToolOutcome {
  const names = args.names;
  if (!Array.isArray(names) || names.length === 0 || names.length > 8)
    return refusal('names-must-list-1-to-8-tools');
  const tools: ChatTool[] = [];
  const unknown: unknown[] = [];
  for (const name of names) {
    const definition = typeof name === 'string' ? residentAgentCapability(name) : undefined;
    if (definition === undefined) unknown.push(name);
    else tools.push(capabilityTool(definition));
  }
  if (tools.length === 0)
    return refusal('unknown-tools', { unknown, help: 'list_tools with search or an area' });
  return answer({ ok: true, tools, ...(unknown.length === 0 ? {} : { unknown }) });
}
