import { describe, expect, test } from 'vitest';
import { CLI_GROUPS } from './cliCatalog';
import { CLI_GUIDE_AREAS, capabilityIndexPage, cliOverview } from './cliGuide';
import { TOWN_TREE, parseTownCommand, prepareTownCommand } from './townCommandTree';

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
    expect(overview).toContain('Chinese titles');
    expect(overview).toContain('政务/治理→governance');
    expect(index).toContain('中文标题和常见中文别名');
  });

  test('Chinese aliases route strictly like their English keys', () => {
    const sameRoute = (chinese: string, english: string) => {
      expect(prepareTownCommand(chinese).command).toBe(prepareTownCommand(english).command);
      const parsed = parseTownCommand(chinese);
      expect(parseTownCommand(english)).toEqual(parsed);
      expect(['area', 'group', 'operation']).toContain(parsed.kind);
    };
    const areaPairs: [string, string][] = [
      ['看', 'see'],
      ['查看', 'see'],
      ['查', 'see'],
      ['问', 'ask'],
      ['说', 'say'],
      ['谈', 'say'],
      ['去', 'go'],
      ['走', 'go'],
      ['做', 'do'],
      ['办', 'do'],
      ['交易', 'trade'],
      ['买卖', 'trade'],
      ['约定', 'agree'],
      ['管理', 'manage'],
      ['管', 'manage'],
      ['回忆', 'recall'],
      ['安排', 'arrange'],
      ['休息', 'rest'],
      ['政务', 'governance'],
      ['治理', 'governance'],
      ['公共', 'governance'],
      ['组织', 'manage'],
      ['银行', 'bank'],
    ];
    for (const [chinese, english] of areaPairs) sameRoute(chinese, english);
    sameRoute('看 城市', 'see city');
    sameRoute('看 城市 observe', 'see city observe');
    sameRoute('问 文件', 'ask files');
    sameRoute('做 生产 recipes', 'do production recipes');
    sameRoute('交易 订单', 'trade orders');
    sameRoute('管理 政务 投票', 'manage governance vote');
    sameRoute('政务 投票', 'governance vote');
    sameRoute('政务 vote', 'governance vote');
    sameRoute('组织 governance vote', 'governance vote');
    sameRoute('组织 政务 vote', 'governance vote');
    sameRoute('政务投票', 'governance vote');
    sameRoute('治理投票', 'governance vote');
    sameRoute('政务 选举', 'governance offices');
    sameRoute('治理 提案', 'governance propose');
    sameRoute('公共 法院', 'courts');
    sameRoute('公共事务 法院', 'courts');
    sameRoute('法院 案件', 'courts cases');
    sameRoute('看 消息', 'see messages');
    sameRoute('消息', 'messages');
    sameRoute('账目', 'bank');
    sameRoute('看 账目', 'see bank');
    sameRoute('外地', 'market');
    sameRoute('看 外地', 'see market');
    sameRoute('利害', 'city');
    sameRoute('利害账', 'city');
    sameRoute('看 利害', 'see city');
    sameRoute('问 城市', 'ask city');
    sameRoute('休息 生活', 'rest life');
    sameRoute('回忆 记忆', 'recall memory');
    sameRoute('司法 案件查阅', 'courts cases');
    sameRoute('做 工作', 'do business');
    sameRoute('我的组织', 'city mine');
    sameRoute('查看未读消息', 'messages list');
    sameRoute('银行 账户', 'bank');
    sameRoute('看 city observe --view action', 'see city observe --view action');
    // Flags and positional IDs after the path are never rewritten as aliases.
    expect(prepareTownCommand('看 city observe --view action')).toEqual({
      command: 'see city observe --view action',
      inlineArgs: {},
    });
    expect(parseTownCommand('看 city observe')).toEqual(parseTownCommand('see city observe'));
  });
});
