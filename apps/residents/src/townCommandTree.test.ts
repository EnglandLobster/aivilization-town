import { expect, test } from 'vitest';
import type { OpenToolDefinition, OpenToolRequest } from '@aivilization/agent-runtime';
import { capabilityFunctionName, OPEN_SOCIETY_TOOLS } from '@aivilization/worker';
import { RESIDENT_COMMANDS } from './cliCatalog';
import { CLI_GUIDE_AREAS } from './cliGuide';
import { functionCommand } from './commandForms';
import {
  executeResidentAgentTool,
  RESIDENT_AGENT_EVERYDAY_CAPABILITIES,
  RESIDENT_AGENT_TOOLS,
  toolCallCapability,
} from './residentAgentTools';
import { SMALL_AREA_OPERATIONS, TOWN_TREE } from './townCommandTree';

const connection = { endpoint: 'http://127.0.0.1:1', token: 't' };
/** Runs tool calls against a town that answers every request ok and records what reached it. */
function harness() {
  const reached: OpenToolRequest[] = [];
  const invoke = (request: OpenToolRequest) => {
    reached.push(request);
    return Promise.resolve({ ok: true, data: { echo: request.name }, revision: 1 });
  };
  const call = (name: string, args: unknown) =>
    executeResidentAgentTool({ name, arguments: JSON.stringify(args) }, connection, invoke);
  return { reached, call, town: (args: unknown) => call('town', args) };
}
const lastReached = (reached: readonly OpenToolRequest[]) => {
  const { name, arguments: args } = reached.at(-1)!;
  return { name, arguments: args };
};

test('a plan step that calls town is expanded to the capability it names', async () => {
  const { call, reached } = harness();
  await call('schedule_plan', {
    id: 'p',
    note: 'n',
    steps: [
      { tool: 'town', arguments: { command: 'travel go', args: { targetLocationId: 'market' } } },
      // Flags written in the command itself are that capability's arguments too.
      {
        tool: 'town',
        arguments: { command: 'orders review --order-id order-7 --content 好吃 --stars 5' },
      },
      // The same value in the command and in args is not a conflict (the town tool accepts it).
      {
        tool: 'town',
        arguments: {
          command: 'travel go --target-location-id market',
          args: { targetLocationId: 'market' },
        },
      },
    ],
  });
  expect(lastReached(reached).arguments.steps).toEqual([
    { tool: 'travel_go', arguments: { targetLocationId: 'market' } },
    { tool: 'orders_review', arguments: { orderId: 'order-7', content: '好吃', stars: 5 } },
    { tool: 'travel_go', arguments: { targetLocationId: 'market' } },
  ]);
});

test('a plan step the town tool itself would refuse is left for the worker', async () => {
  const { call, reached } = harness();
  // The same inputs as a direct `town` call: a conflicting argument, malformed args, both
  // spellings at once, and a search. None is expanded, so nothing is dropped or overridden.
  const conflict = {
    tool: 'town',
    arguments: {
      command: 'market give --commodity-name Apple --quantity 1 --target-agent-id resident-0002',
      args: { targetAgentId: 'resident-0003' },
    },
  };
  const malformed = { tool: 'town', arguments: { command: 'travel go', args: ['market'] } };
  const bothSpellings = {
    tool: 'town',
    arguments: {
      command: 'travel go',
      args: { targetLocationId: 'market' },
      arguments: { targetLocationId: 'workshop' },
    },
  };
  const search = { tool: 'town', arguments: { command: 'travel go', search: 'market' } };
  await call('schedule_plan', {
    id: 'p2',
    note: 'n',
    steps: [conflict, malformed, bothSpellings, search],
  });
  expect(lastReached(reached).arguments.steps).toEqual([
    conflict,
    malformed,
    bothSpellings,
    search,
  ]);
});

test('every capability is at exactly one path, in catalog order, under the area of its group', () => {
  const paths = TOWN_TREE.flatMap((area) =>
    area.groups.flatMap((group) => group.operations.map((operation) => operation.path)),
  );
  expect(new Set(paths).size).toBe(paths.length);
  expect([...paths].sort()).toEqual(RESIDENT_COMMANDS.map((command) => command.route).sort());
  // Within a group, catalog order.
  for (const group of TOWN_TREE.flatMap((area) => area.groups))
    expect(group.operations.map((operation) => operation.path)).toEqual(
      RESIDENT_COMMANDS.filter((command) => command.route.startsWith(`${group.name} `)).map(
        (command) => command.route,
      ),
    );
  // Three levels, and a name means one node: no area is also a group.
  const groups = new Set(CLI_GUIDE_AREAS.flatMap((area) => area.groups.map((g) => g.group)));
  for (const area of CLI_GUIDE_AREAS) expect(groups.has(area.key), area.key).toBe(false);
});

/** Arguments a capability accepts, from its schema: each required one with a valid value. */
function validArguments(definition: OpenToolDefinition): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const name of definition.inputSchema.required) {
    const property = definition.inputSchema.properties[name]!;
    const callItems = property.items !== undefined && 'anyOf' in property.items;
    const objectItems =
      property.items !== undefined && 'type' in property.items && property.items.type === 'object';
    args[name] =
      property.type === 'string'
        ? (property.enum?.[0] ?? 'x')
        : property.type === 'integer' || property.type === 'number'
          ? (property.minimum ?? 1)
          : property.type === 'boolean'
            ? true
            : property.type === 'object'
              ? {}
              : Array.from({ length: Math.max(1, property.minItems ?? 0) }, () =>
                  callItems ? { tool: 'travel_go', arguments: {} } : objectItems ? {} : 'x',
                );
  }
  return args;
}

test('running any capability through town reaches the town as the direct call would', async () => {
  const direct = harness();
  const tree = harness();
  for (const definition of OPEN_SOCIETY_TOOLS) {
    const route = RESIDENT_COMMANDS.find((c) => c.definition.name === definition.name)!.route;
    const args = validArguments(definition);
    const viaDirect = await direct.call(capabilityFunctionName(definition.name), args);
    const viaTree = await tree.town({ command: route, args });
    expect(viaDirect.capability, definition.name).toBe(definition.name);
    expect(viaTree).toEqual(viaDirect);
    expect(lastReached(tree.reached)).toEqual(lastReached(direct.reached));
    // The conversation's records name the same capability for both.
    expect(toolCallCapability('town', JSON.stringify({ command: route, args }))?.name).toBe(
      definition.name,
    );
  }
  expect(tree.reached).toHaveLength(OPEN_SOCIETY_TOOLS.length);
});

test('every spelling of a path reaches the same operation', async () => {
  const { reached, town } = harness();
  const args = { orderId: 'order-7', content: '好吃', stars: 5 };
  for (const command of [
    'orders review',
    'orders_review',
    'trade orders review',
    'town orders review',
    'town trade orders review',
    'trade orders_review',
    'orders.review',
    'Orders Review',
    '  orders   review ',
  ]) {
    const outcome = await town({ command, args });
    expect(outcome, command).toMatchObject({ ok: true, capability: 'orders.review' });
    expect(lastReached(reached)).toEqual({ name: 'orders.review', arguments: args });
  }
  // The capability name where it differs from the path, and `_` or `-` in an operation name.
  for (const command of [
    'world.apply_exam',
    'education apply-exam',
    'education apply_exam',
    'education_apply-exam',
    'education_apply_exam',
    'living education apply_exam',
  ])
    expect(await town({ command, args: { targetLevel: 1 } }), command).toMatchObject({
      capability: 'world.apply_exam',
    });
  expect(await town({ command: 'world.observe', args: { view: 'self' } })).toMatchObject({
    capability: 'world.observe',
  });
  // A list of words, and `arguments` for `args`.
  expect(await town({ command: ['orders', 'review'], arguments: args })).toMatchObject({
    capability: 'orders.review',
  });
});

test('help is asked for in any of the usual ways; an operation without args shows usage or runs', async () => {
  const { reached, town } = harness();
  const text = async (args: unknown) => (await town(args)).content;
  const root = await text({});
  for (const command of ['', 'help', '--help', '-h', 'town', 'town --help'])
    expect(await text({ command }), command).toBe(root);
  const group = await text({ command: 'orders' });
  for (const command of [
    'orders help',
    'orders --help',
    'orders -h',
    'help orders',
    'trade orders',
    'town orders',
  ])
    expect(await text({ command }), command).toBe(group);
  const usage = await text({ command: 'orders review' });
  expect(usage.startsWith('usage: town {"command": "orders review", "args": {…}}')).toBe(true);
  for (const command of ['orders review --help', 'help orders review', 'orders review help'])
    expect(await text({ command }), command).toBe(usage);
  // An operation that takes no arguments runs when named; explicit help shows its usage.
  const list = await town({ command: 'orders list' });
  expect(list).toMatchObject({ ok: true, capability: 'orders.list' });
  expect(lastReached(reached)).toEqual({ name: 'orders.list', arguments: {} });
  expect(await text({ command: 'help orders list' })).toContain(
    'usage: town {"command": "orders list", "args": {…}}',
  );
  expect(reached).toHaveLength(1);
  // One that changes something and takes only optional arguments shows its usage when named,
  // since naming an operation is how usage is asked for; empty args run it.
  const create = await town({ command: 'stocks create' });
  expect(create.ok).toBe(true);
  expect(create.capability).toBeUndefined();
  expect(create.content).toContain('usage: town {"command": "stocks create", "args": {…}}');
  expect(create.content).toContain(
    'To run it with none: town {"command":"stocks create","args":{}}',
  );
  expect(reached).toHaveLength(1);
  expect(await town({ command: 'stocks create', args: {} })).toMatchObject({
    capability: 'stocks.create',
  });
  expect(lastReached(reached)).toEqual({ name: 'stocks.create', arguments: {} });
});

test('each level reads as command-line help', async () => {
  const { town } = harness();
  const text = async (args: unknown) => (await town(args)).content;
  // Areas: one line each, with their groups.
  const root = await text({});
  for (const area of CLI_GUIDE_AREAS)
    expect(root).toMatch(
      new RegExp(
        `^ {2}${area.key} +${area.title} — ${area.groups.map((g) => g.group).join(', ')}$`,
        'mu',
      ),
    );
  // A large area lists its groups, each with its purpose and its operations' names.
  const trade = await text({ command: 'trade' });
  expect(trade).toContain('\ngroups:\n');
  expect(trade).toMatch(/^ {2}orders +按别人的报价下单/mu);
  expect(trade).toMatch(
    /^ +review-reply, buy-now, reviews, review, reply, registry, create, accept, pay, /mu,
  );
  // A small area lists every operation, as its groups would.
  const money = TOWN_TREE.find((area) => area.key === 'money')!;
  expect(money.groups.reduce((sum, g) => sum + g.operations.length, 0)).toBeLessThanOrEqual(
    SMALL_AREA_OPERATIONS,
  );
  expect(await text({ command: 'money' })).toMatch(
    /^ {2}transfer\(targetId, amount: num, note\) — /mu,
  );
  // A group: a usage line, one line per operation with signature and purpose, the guide page
  // that the guide itself ties to it.
  const orders = await text({ command: 'orders' });
  expect(orders).toContain('usage: town {"command": "orders <operation>", "args": {…}}');
  expect(orders).toContain(
    '\n  review(orderId, content, stars?: int) — Review an order you bought and completed',
  );
  // Direct functions are marked, not repeated.
  expect(orders).toContain('\n  read — direct function orders_read\n');
  expect(orders).toContain('\n  accept — direct function orders_accept\n');
  expect(orders.trimEnd().split('\n').at(-1)).toBe(
    'guide: read_guide {"page": "commerce/index.md"}',
  );
  // An operation: usage, description, aligned arguments.
  const review = await text({ command: 'orders review' });
  expect(review).toMatch(/^arguments:\n {2}orderId +string ≤\d+ chars, required\. /mu);
  expect(review).toMatch(/^ {2}stars +integer 1\.\.5, optional\. /mu);
  expect(await text({ command: 'life eat' })).toContain('Also a direct function: life_eat.');
  // Plain text, not JSON; every listing fits a tool result many times over.
  for (const node of [
    {},
    { command: 'trade' },
    { command: 'orders' },
    { command: 'orders review' },
  ]) {
    const listing = await text(node);
    expect(() => JSON.parse(listing) as unknown).toThrow();
  }
  for (const area of TOWN_TREE) {
    expect((await text({ command: area.key })).length, area.key).toBeLessThan(4_000);
    for (const group of area.groups)
      expect((await text({ command: group.name })).length, group.name).toBeLessThan(6_000);
  }
});

test('a refused call answers with the error line and that operation usage', async () => {
  const { reached, town } = harness();
  const usage = (await town({ command: 'orders review' })).content;
  for (const [args, error] of [
    [{ command: 'orders review', args: { orderId: 'o' } }, 'missing-argument:content'],
    [
      { command: 'orders review', args: { orderId: 'o', content: 'c', mood: 1 } },
      'unknown-argument:mood',
    ],
    [{ command: 'orders review --order-id o --mood good' }, 'unknown-flag:--mood'],
    [
      { command: 'orders review --order-id o --content c', args: { orderId: 'p' } },
      'conflicting-argument:orderId (given in the command and in args)',
    ],
  ] as const) {
    const outcome = await town(args);
    expect(outcome.ok).toBe(false);
    expect(outcome.capability).toBeUndefined();
    expect(outcome.content).toBe(`error: ${error}\n\n${usage}`);
  }
  expect(reached).toHaveLength(0);
  // A direct function's refusal still carries its schema.
  const direct = JSON.parse(
    (await harness().call('messages_send', { recipientId: 'r2' })).content,
  ) as Record<string, unknown>;
  expect(direct).toMatchObject({
    ok: false,
    error: 'missing-argument:content',
    tool: 'messages_send',
  });
});

test('flags written in the command run by the CLI grammar, merged with args', async () => {
  const { reached, town } = harness();
  await town({ command: 'orders review --order-id order-7 --content "很好吃" --stars 5' });
  expect(lastReached(reached)).toEqual({
    name: 'orders.review',
    arguments: { orderId: 'order-7', content: '很好吃', stars: 5 },
  });
  // The same value in both is fine; args adds what the command left out.
  await town({
    command: 'orders review --order-id order-7',
    args: { orderId: 'order-7', content: 'c' },
  });
  expect(lastReached(reached).arguments).toEqual({ orderId: 'order-7', content: 'c' });
  // A first word that is not a flag is the operation's own ID, as on the CLI.
  await town({ command: 'stocks read stock-7' });
  expect(lastReached(reached)).toEqual({ name: 'stocks.read', arguments: { id: 'stock-7' } });
  await town({ command: 'stocks withdraw --id s --items \'{"Wood":2}\'' });
  expect(lastReached(reached).arguments).toEqual({ id: 's', items: { Wood: 2 } });
  // What the grammar cannot read is refused, naming the form that works.
  const unreadable = await town({ command: 'orders review {"orderId": "o"}' });
  expect(unreadable.ok).toBe(false);
  expect(unreadable.content).toContain('town: cannot read the command');
});

test('an unknown path answers like a shell: what was not found, the nearest names, the level that matched', async () => {
  const { reached, town } = harness();
  const root = (await town({})).content;
  const group = (await town({ command: 'orders' })).content;
  const area = (await town({ command: 'trade' })).content;
  expect(await town({ command: 'ordrs' })).toEqual({
    ok: false,
    content: `town: no area, group or operation named 'ordrs'. Nearest: orders, offers, runs.\n\n${root}`,
  });
  expect((await town({ command: 'orders reveiw' })).content).toBe(
    `town: orders has no operation named 'reveiw'. Nearest: review, reviews, read.\n\n${group}`,
  );
  expect((await town({ command: 'trade nothing-here' })).content).toBe(
    `town: trade has no group named 'nothing-here'. Nearest: housing, routines, business.\n\n${area}`,
  );
  // Arguments for a group, not an operation.
  const misplaced = await town({ command: 'orders', args: { id: 'o' } });
  expect(misplaced.ok).toBe(false);
  expect(misplaced.content).toBe(
    `town: orders is a group; name an operation to run with "args".\n\n${group}`,
  );
  // A miss reads this town's mechanism names once (for the nearest names), never an operation.
  expect(reached.map((entry) => entry.name)).toEqual(['feature.invoke']);
});

test('search finds operations anywhere by name, purpose or group purpose, and narrows under a path', async () => {
  const { town } = harness();
  const text = async (args: unknown) => (await town(args)).content;
  expect(await text({ search: 'exam' })).toBe(
    'search "exam": 1 operation\n  education apply-exam — direct function education_apply-exam',
  );
  // The group's Chinese purpose line.
  expect(await text({ search: '押金' })).toContain(
    '\n  deposits lock(beneficiaryId, amount: num, purpose, id?) — ',
  );
  const reviews = await text({ search: 'review' });
  expect(reviews).toContain('\n  orders review(orderId, content, stars?: int) — ');
  expect(reviews).toContain('\n  offers storefront(');
  // Under a group only that group; under an area only its groups.
  const under = await text({ command: 'orders', search: 'review' });
  expect(
    under
      .split('\n')
      .slice(1)
      .every((line) => line.startsWith('  orders ')),
  ).toBe(true);
  expect(under.startsWith('search "review" under orders: ')).toBe(true);
  expect(await text({ command: 'self', search: 'remind reminder' })).toMatch(
    /^search "remind reminder" under self: \d+ operations?\n {2}schedule /u,
  );
  expect(await text({ search: 'no such words here' })).toContain(
    'no operation contains all the words',
  );
});

test('the tools array holds the everyday functions, town and read_guide, within budget', () => {
  expect(RESIDENT_AGENT_TOOLS.map((tool) => tool.name)).toEqual([
    ...RESIDENT_AGENT_EVERYDAY_CAPABILITIES.map((name) => capabilityFunctionName(name)),
    'town',
    'read_guide',
  ]);
  // Wave 2 adds body_plan, body_stop and routines_set to the everyday set.
  expect(JSON.stringify(RESIDENT_AGENT_TOOLS).length).toBeLessThan(30_000);
});

test('guide text for the old index commands now points at town', () => {
  expect(functionCommand('town help')).toBe('town {}');
  expect(functionCommand('town help orders')).toBe('town {"command":"orders"}');
  expect(functionCommand("town find 'exam'")).toBe('town {"search":"exam"}');
  // Named without args, an operation needing arguments shows its usage; else help is asked for.
  expect(functionCommand('town orders review --help')).toBe('town {"command":"orders review"}');
  expect(functionCommand('town orders list --help')).toBe('town {"command":"help orders list"}');
});
