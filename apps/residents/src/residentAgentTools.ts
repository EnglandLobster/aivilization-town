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
import { residentSkillPages } from './residentSkill';
import { townRequest, type TownConnection } from './townConnection';

/**
 * The native resident agent's tools: typed functions generated from the capability catalog,
 * executed through the same identity-bound `/invoke` path as the `town` CLI (the CLI parses argv
 * into exactly this name and these arguments). Identity comes from the connection's credential;
 * no tool takes an actor. The array is static per prompt version and the same for every resident,
 * so it stays in the provider's cached prefix.
 *
 * The everyday set was chosen from the calls residents made in the 12-resident real run of
 * 2026-11-29 (259 wakes, 4,228 calls): the most frequent reads (observe, stocks, sources,
 * production, files, offers, notebook) and mutations (wait, plan, travel, production, sleep, work,
 * messages, trade, study, eat, stocks). Every other capability is one `open_category` +
 * `call_tool` away; nothing is hidden or ranked.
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
  'world.trade',
  'messages.send',
  'messages.read',
  'sources.list',
  'production.gather',
  'production.create',
  'production.start',
  'production.read',
  'stocks.read',
  'stocks.withdraw',
  'stocks.create',
  'files.index',
  'files.read',
  'offers.list',
] as const;

/**
 * What an argument is, for the arguments residents most often got wrong or looked up (the runs of
 * 2026-11-29). Each states what a value is, not what to do; appended to the catalog description.
 */
const ARGUMENT_NOTES: Readonly<Record<string, string>> = {
  'world.work': 'occupationName must be your current job; laborSeconds is how long you work.',
  'world.eat': 'commodityName is food you carry (your inventory, not a stock).',
  'world.trade': 'Sells from or buys into what you carry (your inventory), not a stock.',
  'production.gather':
    "expectedRevision is the stock's revision (stocks_read); sourceRevision is the source's (sources_list); workers lists each person allowed to work, e.g. your own ID.",
  'production.start':
    "expectedRevision is the order's revision (production_read); forSeconds is how long you work from now, until an absolute simulation time.",
  'stocks.withdraw':
    'You take the goods yourself (present and idle) unless recipientId names someone; items is one object, e.g. {"Wood":4}.',
};

const definitions = new Map(
  RESIDENT_COMMANDS.map((command) => [command.definition.name, command.definition]),
);
/** A capability by function name (`production_start`), capability name or CLI route. */
export function residentAgentCapability(name: string): OpenToolDefinition | undefined {
  const exact = definitions.get(name);
  if (exact !== undefined) return exact;
  const spaced = name.trim().replace(/^town\s+/, '');
  return RESIDENT_COMMANDS.find(
    (command) =>
      capabilityFunctionName(command.definition.name) === name || command.route === spaced,
  )?.definition;
}

/** The catalog schema as a function's parameters; an integer's unbounded maximum is left out. */
function parameters(definition: OpenToolDefinition): Record<string, unknown> {
  const properties = Object.fromEntries(
    Object.entries(definition.inputSchema.properties).map(([name, property]) => {
      if (property.maximum !== Number.MAX_SAFE_INTEGER) return [name, property];
      const bounded = { ...property };
      delete bounded.maximum;
      return [name, bounded];
    }),
  );
  return { ...definition.inputSchema, properties };
}
export function capabilityTool(definition: OpenToolDefinition): ChatTool {
  const note = ARGUMENT_NOTES[definition.name];
  return {
    name: capabilityFunctionName(definition.name),
    description: note === undefined ? definition.description : `${definition.description} ${note}`,
    parameters: parameters(definition),
  };
}

/**
 * Level 1 of the tool index: the system prompt lists the areas (level 0); opening one returns its
 * tools with their full schemas as a tool result, so the request's tools array never changes and
 * an opened area stays in the conversation. Level 2 is call_tool.
 */
export const OPEN_CATEGORY: ChatTool = {
  name: 'open_category',
  description:
    'List one area of town life: each of its tools with its purpose and full parameter schema, to run with call_tool. Tools already in your tool list are named without their schema. Documentation only: it does not check what your world enables or permits.',
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string', enum: CLI_GUIDE_AREAS.map((area) => area.key) },
      search: {
        type: 'string',
        maxLength: 100,
        description: 'Optional words that must all appear in a tool name or purpose',
      },
    },
    required: ['name'],
    additionalProperties: false,
  },
};
export const CALL_TOOL: ChatTool = {
  name: 'call_tool',
  description:
    'Run any town capability by its tool name (from open_category, e.g. governance_offices) with its arguments, as yourself.',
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
  name: 'read_guide',
  description:
    'Read one page of the town guide: how the world and its institutions work, with examples in town command-line form. Without page: the guide entry with its index.',
  parameters: {
    type: 'object',
    properties: { page: { type: 'string', maxLength: 240, description: 'e.g. society/index.md' } },
    required: [],
    additionalProperties: false,
  },
};

export const RESIDENT_AGENT_TOOLS: readonly ChatTool[] = [
  ...RESIDENT_AGENT_EVERYDAY_CAPABILITIES.map((name) => capabilityTool(definitions.get(name)!)),
  OPEN_CATEGORY,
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
const refusal = (error: string, extra: Record<string, unknown> = {}): ResidentAgentToolOutcome => ({
  ok: false,
  content: JSON.stringify({ ok: false, error, ...extra }),
});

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
  if (call.name === OPEN_CATEGORY.name) return openCategory(args);
  if (call.name === READ_GUIDE.name) {
    const page = args.page ?? 'SKILL.md';
    const pages = residentSkillPages();
    if (typeof page !== 'string' || !Object.hasOwn(pages, page))
      return refusal('unknown-guide-page', { index: 'read_guide without page' });
    return { ok: true, content: JSON.stringify({ ok: true, page, text: pages[page] }) };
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
    return refusal(`unknown-tool:${name}`, { help: 'open_category lists the tools of an area' });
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
      content: JSON.stringify(residentCliResult(definition.name, result)),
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

const EVERYDAY = new Set<string>(RESIDENT_AGENT_EVERYDAY_CAPABILITIES);
/** Room for one area's listing within a tool result's cap (24,000 characters). */
const CATEGORY_CHARS = 23_000;
type Detail = 'full' | 'lean' | 'names';
/** An area's tools; an area too large for one result drops argument descriptions, then schemas. */
function openCategory(args: Record<string, unknown>): ResidentAgentToolOutcome {
  const area =
    typeof args.name === 'string'
      ? (CLI_GUIDE_AREAS.find((entry) => entry.key === args.name) ?? groupArea(args.name))
      : undefined;
  if (area === undefined)
    return refusal('unknown-category', { categories: CLI_GUIDE_AREAS.map((entry) => entry.key) });
  if (args.search !== undefined && typeof args.search !== 'string')
    return refusal('invalid-search');
  const terms = (args.search ?? '').toLowerCase().split(/\s+/u).filter(Boolean);
  const groups = new Set(area.groups.map((entry) => entry.group));
  const tools = RESIDENT_COMMANDS.filter((command) => groups.has(command.route.split(' ')[0]!))
    .map((command) => capabilityTool(command.definition))
    .filter((tool) =>
      terms.every((term) => `${tool.name} ${tool.description}`.toLowerCase().includes(term)),
    );
  const listing = (detail: Detail) =>
    tools.map((tool) => {
      const inline = EVERYDAY.has(residentAgentCapability(tool.name)!.name);
      if (inline || detail === 'names')
        return {
          name: tool.name,
          description: tool.description,
          ...(inline ? { inToolList: true } : {}),
        };
      if (detail === 'full') return tool;
      const schema = tool.parameters as { properties: Record<string, Record<string, unknown>> };
      return {
        ...tool,
        parameters: {
          ...schema,
          properties: Object.fromEntries(
            Object.entries(schema.properties).map(([key, property]) => {
              const lean = { ...property };
              delete lean.description;
              return [key, lean];
            }),
          ),
        },
      };
    });
  const answer = (detail: Detail) =>
    JSON.stringify({
      ok: true,
      category: area.key,
      title: area.title,
      groups: area.groups,
      ...(terms.length === 0 ? {} : { search: args.search }),
      tools: listing(detail),
      ...(detail === 'full'
        ? {}
        : {
            note: `${detail === 'lean' ? 'argument descriptions' : 'schemas'} left out to fit; open with search for fewer tools and full schemas`,
          }),
      availability: 'documentation-only-check-current-world-and-authorization',
    });
  for (const detail of ['full', 'lean'] as const) {
    const content = answer(detail);
    if (content.length <= CATEGORY_CHARS) return { ok: true, content };
  }
  return { ok: true, content: answer('names') };
}
