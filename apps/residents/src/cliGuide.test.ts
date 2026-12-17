import { describe, expect, test } from 'vitest';
import { CLI_GROUPS } from './cliCatalog';
import { CLI_GUIDE_AREAS, capabilityIndexPage, cliOverview } from './cliGuide';
import { TOWN_TREE, parseTownCommand } from './townCommandTree';

describe('stable action groups', () => {
  test('the tree has the 11 stable areas and each command group belongs to exactly one', () => {
    expect(CLI_GUIDE_AREAS.map((area) => [area.key, area.title])).toEqual([
      ['see', '看'],
      ['ask', '问'],
      ['say', '说'],
      ['go', '去'],
      ['do', '做'],
      ['trade', '交易'],
      ['agree', '约定'],
      ['manage', '管理'],
      ['recall', '回忆'],
      ['arrange', '安排'],
      ['rest', '休息'],
    ]);
    const placed = CLI_GUIDE_AREAS.flatMap((area) => area.groups.map((entry) => entry.group));
    expect(new Set(placed).size).toBe(placed.length);
    expect(new Set(placed)).toEqual(new Set(CLI_GROUPS));
  });

  test('plans, reminders and conditional habits live together under arrange', () => {
    const arrange = CLI_GUIDE_AREAS.find((area) => area.key === 'arrange');
    expect(arrange?.groups.map((entry) => entry.group)).toEqual(['body', 'routines', 'schedule']);
    expect(parseTownCommand('arrange')).toMatchObject({ kind: 'area' });
    expect(parseTownCommand('arrange routines')).toMatchObject({ kind: 'group' });
    expect(parseTownCommand('arrange routines set')).toMatchObject({ kind: 'operation' });
  });

  test('the overview and guide index present all 11 action groups', () => {
    const overview = cliOverview();
    for (const area of CLI_GUIDE_AREAS) expect(overview).toContain(`${area.key} ${area.title}:`);
    const index = capabilityIndexPage();
    for (const area of CLI_GUIDE_AREAS) expect(index).toContain(`## ${area.title}（${area.key}）`);
    expect(TOWN_TREE).toHaveLength(11);
  });
});
