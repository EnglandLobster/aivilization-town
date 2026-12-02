import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import {
  createTownManifest,
  OpenSocietyRuntime,
  OPEN_SOCIETY_TOOLS,
  TOWN_INFRASTRUCTURE,
} from '@aivilization/worker';
import { RESIDENT_COMMANDS } from './cliCatalog';
import { residentCliContext } from './cliContext';
import { residentCliResult } from './cliResult';
import { functionCommand, functionFormText, renderGuide } from './commandForms';
import { RESIDENT_AGENT_SYSTEM_PROMPT } from './residentAgentPrompt';
import { residentAgentGuidePages, RESIDENT_AGENT_TOOLS } from './residentAgentTools';
import { residentSkillPages } from './residentSkill';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const step of cleanup.splice(0)) step();
});

/** A `town <group> <operation>` command line, a navigation command, or a `--flag`. */
const COMMAND_LINE = new RegExp(
  `\\btown (?:${[...RESIDENT_COMMANDS.map((command) => command.route), 'wiki', 'find', 'help', 'apps', 'context'].join('|')})(?![\\w-])|(?<![A-Za-z0-9_-])--[a-z][a-z0-9-]*`,
  'u',
);
const commandLines = (text: string) => text.match(new RegExp(COMMAND_LINE, 'gu')) ?? [];

test('a command line becomes the call it parses to, by the CLI grammar', () => {
  expect(functionCommand('town city observe --view self')).toBe('city_observe {"view":"self"}');
  expect(functionCommand('governance offices')).toBe('governance_offices');
  // A value that is not a literal of its type is a slot to fill, left bare.
  expect(functionCommand('town groups accept --id 邀请ID --expected-revision 当前版本')).toBe(
    'groups_accept {"id":"邀请ID","expectedRevision":当前版本}',
  );
  expect(functionCommand('town stocks deposit --items \'{"Wood":2}\'')).toBe(
    'stocks_deposit {"items":{"Wood":2}}',
  );
  // Plan steps written as command lines are typed steps.
  expect(
    functionCommand("town schedule plan --note n --steps 'town travel go --target-location-id w'"),
  ).toBe(
    'schedule_plan {"note":"n","steps":[{"tool":"travel_go","arguments":{"targetLocationId":"w"}}]}',
  );
  expect(functionCommand('town wiki apps/index.md')).toBe('read_guide {"page":"apps/index.md"}');
  expect(functionCommand('town help business')).toBe('list_tools {"area":"business"}');
  expect(functionCommand('town orders read --help')).toBe(
    'describe_tools {"names":["orders_read"]}',
  );
  expect(() => functionCommand('town city observe --view nowhere')).toThrow('not-in-enum');
  expect(() => functionCommand('town sites estimate')).toThrow('unknown-command');
});

test('guide markers keep the command line as written and give the call in function form', () => {
  const source =
    '用 ⟦town orders read --id 订单ID⟧，省略 ⟦--expected-revision⟧；⟦town apps‖=上下文⟧。';
  expect(renderGuide(source, 'command-line')).toBe(
    '用 town orders read --id 订单ID，省略 --expected-revision；town apps。',
  );
  expect(renderGuide(source, 'function')).toBe(
    '用 orders_read {"id":"订单ID"}，省略 expectedRevision；上下文。',
  );
  expect(() => renderGuide('⟦--no-such-argument⟧', 'function')).toThrow();
});

test('worker text converts only what it can convert exactly', () => {
  expect(
    functionFormText(
      'town files index (the apps: town files read --space-id city-directory --path index.md)',
    ),
  ).toBe('files_index (the apps: files_read {"spaceId":"city-directory","path":"index.md"})');
  expect(functionFormText('town production recipes / create / start')).toBe(
    'production_recipes / production_create / production_start',
  );
  expect(functionFormText('town city observe --view market: outside bid/ask')).toBe(
    'city_observe {"view":"market"}: outside bid/ask',
  );
  // "town" in prose is not a command; a flag alone is its argument name.
  expect(functionFormText('the town bank; only notes tagged with --people')).toBe(
    'the town bank; only notes tagged with people',
  );
  expect(functionFormText('use --no-such-flag')).toBeUndefined();
});

test('results: navigation in function form, resident text untouched', () => {
  const original = 'town city observe --view self is what I typed';
  const result = residentCliResult(
    'history.list',
    {
      ok: true,
      data: {
        items: [{ content: original, record: { readWith: 'town courts read --id case-1' } }],
        more: 'town history list --kind election',
      },
      error: undefined,
    },
    'function',
  );
  expect(result).toMatchObject({
    data: {
      items: [{ content: original, record: { readWith: 'courts_read {"id":"case-1"}' } }],
      more: 'history_list {"kind":"election"}',
    },
  });
});

test('nothing the native agent reads names a command line or a flag', () => {
  expect(commandLines(RESIDENT_AGENT_SYSTEM_PROMPT)).toEqual([]);
  expect(commandLines(JSON.stringify(RESIDENT_AGENT_TOOLS))).toEqual([]);
  for (const [page, text] of Object.entries(residentAgentGuidePages()))
    expect(commandLines(text), page).toEqual([]);
  // The OpenCode driver's pages keep the command-line form.
  expect(residentSkillPages()['commerce/index.md']).toContain('town offers publish --help');
  // Every catalog description reads in function form (what describe_tools and refusals return).
  for (const tool of OPEN_SOCIETY_TOOLS)
    for (const text of [
      tool.description,
      ...Object.values(tool.inputSchema.properties).map((p) => p.description ?? ''),
    ])
      expect(commandLines(functionFormText(text) ?? text), tool.name).toEqual([]);

  // A town with every optional feature, its reference and a resident's context.
  const root = mkdtempSync(join(tmpdir(), 'aiv-wording-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createTownManifest({
    profile: 'town-interdependent-v1',
    count: 3,
    districts: 2,
    ...TOWN_INFRASTRUCTURE,
    marketStreet: true,
    outsideTrader: true,
    residentMemory: true,
    addressedWake: true,
    residentProducts: true,
    vitality: true,
    townFacilities: true,
    openLabor: true,
    skilledWork: true,
    openResidence: true,
    residentProvision: true,
    residentSpending: true,
    immigration: { maxArrivalsPerInterval: 1, maxPopulation: 4 },
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  cleanup.unshift(() => runtime.close());
  expect(commandLines(runtime.townReference().text)).toEqual([]);
  const actorId = manifest.residents[0]!.id;
  const context = residentCliContext(runtime.context(actorId), 'function');
  expect(commandLines(JSON.stringify(context))).toEqual([]);
  // The same context for the CLI keeps its command lines and interface.
  const cli = residentCliContext(runtime.context(actorId), 'command-line');
  expect(JSON.stringify(cli)).toContain('town city observe --view self');
  expect(cli).toHaveProperty('interface');
  expect(context).not.toHaveProperty('interface');
});
