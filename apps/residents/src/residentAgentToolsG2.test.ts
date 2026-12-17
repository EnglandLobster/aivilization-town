import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { RESIDENT_AGENT_SYSTEM_PROMPT_G2 } from './residentAgentPrompt';
import {
  RESIDENT_AGENT_TOOLS_G2,
  RESIDENT_AGENT_TOOLS_G2_V2,
  executeResidentAgentTool,
  residentAgentToolsFor,
  toolCallCapability,
  RESIDENT_AGENT_TOOLS,
} from './residentAgentTools';
import {
  G2_RESIDENT_TOOLS,
  G2_RESIDENT_TOOLS_V2,
  G2_RESIDENT_TOOLS_V2_INTENTIONS,
  G2_RESIDENT_TOOLS_V2_INTENTIONS_TEMPERAMENT,
  G2_RESIDENT_TOOLS_V2_TEMPERAMENT,
  executeG2Tool,
  g2Call,
  g2ResidentToolsV2With,
} from './residentAgentToolsG2';
import { projectWorkingMemory } from './memory/workingMemory';
import { createResidentMemorySession } from './memory/memorySession';
import { prepareTownCommand } from './townCommandTree';

describe('generation-2 resident tools', () => {
  test('about ten static tools plus the tree; a gen-1 town keeps its own array', () => {
    expect(RESIDENT_AGENT_TOOLS_G2.map((tool) => tool.name)).toEqual([
      'look',
      'do',
      'go',
      'say',
      'propose',
      'respond',
      'give',
      'appeal',
      'habit',
      'note',
      'wait',
      'org',
      'town',
    ]);
    expect(residentAgentToolsFor('gen2')).toBe(RESIDENT_AGENT_TOOLS_G2);
    expect(residentAgentToolsFor(undefined)).toBe(RESIDENT_AGENT_TOOLS);
    expect(RESIDENT_AGENT_SYSTEM_PROMPT_G2).toContain('# How to act (this town)');
    expect(RESIDENT_AGENT_SYSTEM_PROMPT_G2).not.toContain('city_query');
  });

  test('resident-memory-v2 swaps note for remember/recall and narrows wait to one sentence', () => {
    const names = RESIDENT_AGENT_TOOLS_G2_V2.map((tool) => tool.name);
    expect(names).toEqual([
      'look',
      'do',
      'go',
      'say',
      'propose',
      'respond',
      'give',
      'appeal',
      'habit',
      'remember',
      'recall',
      'wait',
      'org',
      'town',
    ]);
    expect(names).not.toContain('note');
    expect(residentAgentToolsFor('gen2', 'resident-memory-v2')).toBe(RESIDENT_AGENT_TOOLS_G2_V2);
    expect(G2_RESIDENT_TOOLS_V2).toHaveLength(G2_RESIDENT_TOOLS.length + 1);
    const waitV2 = RESIDENT_AGENT_TOOLS_G2_V2.find((tool) => tool.name === 'wait')!;
    const waitOld = RESIDENT_AGENT_TOOLS_G2.find((tool) => tool.name === 'wait')!;
    expect(
      (waitV2.parameters as { properties: { summary: { maxLength?: number } } }).properties.summary
        .maxLength,
    ).toBe(80);
    expect(waitV2.description).toContain('where you stopped');
    expect(waitV2.description).toContain('not a todo list');
    expect(
      (waitOld.parameters as { properties: { summary: { maxLength?: number } } }).properties.summary
        .maxLength,
    ).toBe(2000);
    const remember = RESIDENT_AGENT_TOOLS_G2_V2.find((tool) => tool.name === 'remember')!;
    expect(
      (remember.parameters as { properties: { text: { maxLength?: number } } }).properties.text
        .maxLength,
    ).toBe(120);
  });

  test('intentions/temperament extend remember fields without adding a tool', () => {
    const baseNames = G2_RESIDENT_TOOLS_V2.map((tool) => tool.name);
    for (const variant of [
      G2_RESIDENT_TOOLS_V2_INTENTIONS,
      G2_RESIDENT_TOOLS_V2_TEMPERAMENT,
      G2_RESIDENT_TOOLS_V2_INTENTIONS_TEMPERAMENT,
      g2ResidentToolsV2With({ intentions: true }),
    ]) {
      expect(variant.map((tool) => tool.name)).toEqual(baseNames);
      expect(variant).toHaveLength(G2_RESIDENT_TOOLS_V2.length);
    }
    expect(g2ResidentToolsV2With({})).toBe(G2_RESIDENT_TOOLS_V2);
    const schemaOf = (tool: (typeof G2_RESIDENT_TOOLS_V2)[number]) =>
      tool.parameters as { properties: Record<string, unknown>; required?: string[] };
    const baseRemember = G2_RESIDENT_TOOLS_V2.find((tool) => tool.name === 'remember')!;
    expect(schemaOf(baseRemember).required).toEqual(['text']);
    expect(schemaOf(baseRemember).properties).not.toHaveProperty('horizon');
    const extended = G2_RESIDENT_TOOLS_V2_INTENTIONS.find((tool) => tool.name === 'remember')!;
    expect(schemaOf(extended).properties).toHaveProperty('intentionId');
    expect(schemaOf(extended).properties).toHaveProperty('status');
    expect(schemaOf(extended).properties).toHaveProperty('cueOpportunity');
    const temperament = G2_RESIDENT_TOOLS_V2_TEMPERAMENT.find((tool) => tool.name === 'remember')!;
    expect(schemaOf(temperament).properties).toHaveProperty('temperamentDimension');
    expect(schemaOf(temperament).properties).toHaveProperty('temperamentWording');
  });

  test('resident-memory-v2 executes remember/recall locally and refuses note with a hint', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tools-v2-'));
    try {
      const memory = projectWorkingMemory([]);
      const session = createResidentMemorySession({
        directory: dir,
        context: {
          identity: { id: 'r1', displayName: '李四' },
          toolSet: 'gen2',
          simulationTime: 1000,
          clock: { now: 'Day 1 · 01:00', nowMs: 1000, dayLengthMs: 86_400_000 },
        },
        memory,
        turnId: 't1',
      });
      const connection = { endpoint: 'http://town.test', token: 't' };
      let invoked = 0;
      const invoke = () => {
        invoked++;
        return Promise.resolve({ ok: true, data: {} });
      };
      const remember = await executeResidentAgentTool(
        { name: 'remember', arguments: JSON.stringify({ text: '王二欠我 30 元', about: '王二' }) },
        connection,
        invoke,
        { toolSet: 'gen2', memory: session },
      );
      expect(remember.ok).toBe(true);
      expect(remember.capability).toBe('memory.remember');
      expect(remember.content).toBe(JSON.stringify({ ok: true, message: '记下了' }));
      expect(invoked).toBe(0);
      const recall = await executeResidentAgentTool(
        { name: 'recall', arguments: JSON.stringify({ query: '王二' }) },
        connection,
        invoke,
        { toolSet: 'gen2', memory: session },
      );
      expect(recall.capability).toBe('memory.recall');
      expect(JSON.parse(recall.content)).toMatchObject({ ok: true, items: [] });
      expect(invoked).toBe(0);
      const note = await executeResidentAgentTool(
        { name: 'note', arguments: JSON.stringify({ key: 'self', text: '我是谁' }) },
        connection,
        invoke,
        { toolSet: 'gen2', memory: session },
      );
      expect(note.ok).toBe(false);
      const refused = JSON.parse(note.content) as { error?: string; help?: string };
      expect(refused.error).toBe('unknown-tool:note');
      expect(refused.help).toContain('remember');
      expect(refused.help).toContain('recall');
      expect(invoked).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('resident-memory-v2 refusal next-steps speak of remember, not notebook notes', async () => {
    const connection = { endpoint: 'http://town.test', token: 't' };
    const out = await executeG2Tool(
      'give',
      { to: 'g2-r03', amount: '10 元' },
      connection,
      () => Promise.resolve({ ok: false, error: 'invalid-transfer' }),
      undefined,
      true,
    );
    const refused = JSON.parse(out.content) as { next?: string };
    expect(refused.next).toContain('组织 app');
    expect(refused.next).not.toContain('note');
    const old = await executeG2Tool('give', { to: 'g2-r03', amount: '10 元' }, connection, () =>
      Promise.resolve({ ok: false, error: 'invalid-transfer' }),
    );
    expect((JSON.parse(old.content) as { next: string }).next).toContain('不写 note 也可以');
  });

  test('each tool is one town capability; answers and amounts are read, not guessed', () => {
    expect(g2Call('respond', { ref: 'A3', answer: 'accept' })).toEqual({
      name: 'agreements.respond',
      arguments: { ref: 'A3', answer: 'accept' },
    });
    expect(g2Call('respond', { ref: 'A3.2', answer: 'pay' })).toEqual({
      name: 'obligations.settle',
      arguments: { ref: 'A3.2' },
    });
    expect(g2Call('respond', { ref: 'A3.2', answer: 'extend', due: '3 天后' })).toEqual({
      name: 'obligations.release',
      arguments: { ref: 'A3.2', act: 'extend', due: '3 天后' },
    });
    expect(g2Call('give', { to: 'r2', amount: '50 元', note: '还你' })).toEqual({
      name: 'payments.transfer',
      arguments: { targetId: 'r2', amount: 50, note: '还你' },
    });
    expect(g2Call('say', { text: '你好', here: true })).toMatchObject({ name: 'nearby.speak' });
    expect(g2Call('say', { text: '你好', to: 'r2' })).toMatchObject({ name: 'messages.send' });
    expect(g2Call('appeal', { action: 'file', ref: 'A3.2', text: '没还' })).toEqual({
      name: 'cases.file',
      arguments: { ref: 'A3.2', claim: '没还' },
    });
    expect(g2Call('wait', { summary: '明早再说', until: '明天 7:00' })).toEqual({
      name: 'schedule.wait',
      arguments: { summary: '明早再说', untilTime: '明天 7:00' },
    });
    expect(g2Call('give', { to: 'r2' })).toEqual({
      error: 'give: amount, or commodity and quantity',
    });
  });

  test('note writes self/goal with the kind it reads them by, and accepts common aliases', () => {
    expect(g2Call('note', { key: '自述页', text: '我是谁' })).toMatchObject({
      name: 'cognition.update',
      arguments: { key: 'self', kind: 'self', statement: '我是谁' },
    });
    expect(g2Call('note', { key: 'self', text: '又一篇' })).toMatchObject({
      name: 'cognition.update',
      arguments: { key: 'self', kind: 'self' },
    });
    // The old copyable literal from the description is normalized too, never hashed as a page.
    expect(g2Call('note', { key: 'self/自述页', text: '我是谁' })).toMatchObject({
      name: 'cognition.update',
      arguments: { key: 'self', kind: 'self' },
    });
    expect(g2Call('note', { key: '目标', text: '先攒钱' })).toMatchObject({
      name: 'cognition.update',
      arguments: { key: 'goal', kind: 'goal' },
    });
    expect(g2Call('note', { key: 'goal', text: '开一家店' })).toMatchObject({
      name: 'cognition.update',
      arguments: { key: 'goal', kind: 'goal' },
    });
    expect(g2Call('note', { key: '计划', text: '本周' })).toMatchObject({
      name: 'cognition.update',
      arguments: { kind: 'note' },
    });
    expect(g2Call('note', { key: '自述页' })).toEqual({
      name: 'cognition.list',
      arguments: { key: 'self' },
    });
    expect(g2Call('note', {})).toEqual({ name: 'cognition.list', arguments: {} });
    expect(g2Call('note', { action: 'list' })).toEqual({ name: 'cognition.list', arguments: {} });
    expect(g2Call('note', { list: 'np' })).toEqual({ name: 'cognition.list', arguments: {} });
    expect(g2Call('note', { remind: '今晚 20:00', text: '投票' })).toEqual({
      name: 'schedule.remind',
      arguments: { atTime: '今晚 20:00', text: '投票' },
    });
    // The handoff is read-only by its reserved key; a write under it would be invisible.
    expect(g2Call('note', { key: '交接' })).toEqual({
      name: 'cognition.list',
      arguments: { key: 'handoff' },
    });
    for (const key of ['交接', 'handoff']) {
      const result = g2Call('note', { key, text: '别写这里' });
      expect(result).toHaveProperty('error');
      expect((result as { error?: string }).error).toContain('handoff is saved automatically');
    }
  });

  test('town command paths accept separators, inline key=value and a trailing JSON object', () => {
    expect(prepareTownCommand('governance_propose')).toMatchObject({
      command: 'governance propose',
    });
    expect(prepareTownCommand('governance proposals')).toMatchObject({
      command: 'governance list',
    });
    expect(prepareTownCommand('governance offices section=candidates office=judge')).toMatchObject({
      command: 'governance offices',
      inlineArgs: { section: 'candidates', office: 'judge' },
    });
    expect(prepareTownCommand('governance vote p-1 {"id":"p-1","choice":"no"}')).toMatchObject({
      command: 'governance vote p-1',
      inlineArgs: { id: 'p-1', choice: 'no' },
    });
  });
});

test('look filtering aliases, propose template details and no copyable fake handle', () => {
  expect(
    g2Call('look', {
      app: '市集',
      对象: '大米',
      类别: '买',
      地点: '镇供水站',
      游标: 12,
      每页: 5,
    }),
  ).toEqual({
    name: 'affordances.look',
    arguments: {
      app: '市集',
      object: '大米',
      category: '买',
      place: '镇供水站',
      cursor: '12',
      limit: 5,
    },
  });
  const text = JSON.stringify(G2_RESIDENT_TOOLS);
  expect(text).not.toContain('hk3x97q');
  // No stale town-prefix example that residents copy into give/say/give IDs.
  expect(text).not.toContain('g2-r');
  expect(text).not.toContain('g2-dp');
  const note = G2_RESIDENT_TOOLS.find((tool) => tool.name === 'note')!;
  expect(note.description).not.toContain('交接');
  expect(note.description).not.toContain('查全文');
  const propose = G2_RESIDENT_TOOLS.find((tool) => tool.name === 'propose')!;
  expect(propose.description).toContain('template+values OR legs');
  expect(propose.description).toContain('TOTAL 元');
  expect(propose.description).toContain('日薪');
  expect(propose.description).toContain('repay');
  expect(propose.description).toContain('price 总价元');
  expect(propose.description).toContain('apply-job 应聘');
  expect((propose.parameters as { properties: Record<string, unknown> }).properties).toHaveProperty(
    'values',
  );
  const look = G2_RESIDENT_TOOLS.find((tool) => tool.name === 'look')!;
  const lookProps = (look.parameters as { properties?: Record<string, unknown> }).properties ?? {};
  for (const field of ['object', 'category', 'place', 'cursor', 'limit'])
    expect(lookProps).toHaveProperty(field);
});

test('say explains private message vs face-to-face; old IDs are named on read and refused without copying', async () => {
  const say = G2_RESIDENT_TOOLS.find((tool) => tool.name === 'say')!;
  expect(say.description).toContain('private message');
  expect(say.description).toContain('do not set here=true');
  const connection = { endpoint: 'http://town.test', token: 't' };
  const note = await executeG2Tool('note', { key: 'self' }, connection, () =>
    Promise.resolve({
      ok: true,
      data: { items: [{ key: 'self', statement: '我丈夫 g2-r07 在磨坊。' }] },
    }),
  );
  const noteJson = JSON.parse(note.content) as { hint?: string };
  expect(noteJson.hint).toContain('旧版居民编号');
  const give = await executeG2Tool('give', { to: 'g2-r03', amount: '10 元' }, connection, () =>
    Promise.resolve({ ok: false, error: 'invalid-transfer' }),
  );
  const refused = JSON.parse(give.content) as { next?: string; hint?: string };
  expect(refused.next).not.toContain('g2-r');
  expect(refused.hint).toContain('旧版居民编号');
});

test('town/org argument errors include correct syntax and current menu handles', async () => {
  const connection = { endpoint: 'http://town.test', token: 't' };
  const menuLine = '[h8q9i9i] 全镇各户表决「提议罢免镇长 ctv2-r066」：投赞成票';
  const out = await executeResidentAgentTool(
    { name: 'town', arguments: JSON.stringify({ command: 'governance vote', args: { id: 'p1' } }) },
    connection,
    () => Promise.resolve({ ok: true, data: {} }),
    { toolSet: 'gen2', seenLines: [menuLine] },
  );
  expect(out.ok).toBe(false);
  expect(out.content).toContain('error: missing-argument:');
  expect(out.content).toContain('可用的菜单句柄');
  expect(out.content).toContain('h8q9i9i');
  expect(out.content).toContain('正确写法');
  const org = await executeResidentAgentTool(
    { name: 'org', arguments: JSON.stringify({ command: 'governance vote', args: {} }) },
    connection,
    () => Promise.resolve({ ok: true, data: {} }),
    { toolSet: 'gen2', seenLines: [menuLine] },
  );
  expect(org.ok).toBe(false);
  expect(org.content).toContain('h8q9i9i');
  expect(org.content).toContain('正确写法');
});

test('appeal argument errors show the correct shapes and matching menu handles', async () => {
  const connection = { endpoint: 'http://town.test', token: 't' };
  const menuLine = '[hcase01] 回应案件 C3：提交答辩';
  const out = await executeG2Tool(
    'appeal',
    { action: 'answer', ref: 'C3', text: '' },
    connection,
    () => Promise.resolve({ ok: false, error: 'invalid-string:ref' }),
    [menuLine],
  );
  const parsed = JSON.parse(out.content) as { next?: string; handles?: string[] };
  expect(parsed.next).toContain('appeal 正确写法');
  expect(parsed.handles?.join('\n')).toContain('[hcase01]');
});

test('appeal remedy refusals list every remedy shape and attach matching menu handles', async () => {
  const connection = { endpoint: 'http://town.test', token: 't' };
  const menuLine =
    '[hcase02] 案件 C3 可以判了，请你裁决：appeal {"action":"rule","ref":"C3","text":"理由","remedies":[…]}';
  const out = await executeG2Tool(
    'appeal',
    { action: 'rule', ref: 'C3', text: '理由', remedies: [] },
    connection,
    () => Promise.resolve({ ok: false, error: 'array-too-short:remedies' }),
    [menuLine],
  );
  const parsed = JSON.parse(out.content) as { next?: string; handles?: string[] };
  expect(parsed.next).toContain('remedies 写法不对');
  expect(parsed.next).toContain('transfer');
  expect(parsed.next).toContain('judgment-obligation');
  expect(parsed.next).toContain('discharge');
  expect(parsed.handles?.join('\n')).toContain('[hcase02]');
});

test('appeal file refusal carries the town guidance and menu handles', async () => {
  const connection = { endpoint: 'http://town.test', token: 't' };
  const menuLine =
    '[hcase03] 起诉 于桂英（g2-r02）：欠你 5000 元，已违约（义务 A2.1；text=发生了什么、要法官怎么判）';
  const out = await executeG2Tool(
    'appeal',
    { action: 'file', ref: 'A2.1', text: '' },
    connection,
    () =>
      Promise.resolve({
        ok: false,
        error: 'claim-required',
        data: { next: '起诉要写 text：发生了什么、你要法官怎么判。' },
      }),
    [menuLine],
  );
  const parsed = JSON.parse(out.content) as { next?: string; handles?: string[] };
  expect(parsed.next).toContain('起诉要写 text');
  expect(parsed.handles?.join('\n')).toContain('[hcase03]');
});

test('a town capability refusal keeps the worker next step and adds matching menu handles', async () => {
  const connection = { endpoint: 'http://town.test', token: 't' };
  const menuLine =
    '[hcase04] 案件 C3 可以判了，等你裁决：appeal {"action":"rule","ref":"C3","text":"理由","remedies":[…]}';
  const out = await executeResidentAgentTool(
    {
      name: 'town',
      arguments: JSON.stringify({
        command: 'courts rule',
        args: { id: 'C3', expectedRevision: 1, remedy: 'dismiss' },
      }),
    },
    connection,
    () =>
      Promise.resolve({
        ok: false,
        error: 'use-appeal-in-this-town',
        data: { next: '这个二代镇用 appeal：appeal {"action":"rule","ref":"C3"}' },
      }),
    { toolSet: 'gen2', seenLines: [menuLine] },
  );
  expect(out.ok).toBe(false);
  const parsed = JSON.parse(out.content) as { error?: string; next?: string; handles?: string[] };
  expect(parsed.error).toBe('use-appeal-in-this-town');
  expect(parsed.next).toContain('appeal');
  expect(parsed.handles?.join('\n')).toContain('[hcase04]');
});

test('a mechanism group with an unknown operation lists its operations and related paths', async () => {
  const connection = { endpoint: 'http://town.test', token: 't' };
  const listing = {
    operations: [
      { name: 'custody.read', group: 'justice', description: 'Read custody accounts.' },
      { name: 'custody.release', group: 'justice', description: 'Release custody.' },
      { name: 'ledger.statement', group: 'enterprise', description: 'Read the ledger.' },
    ],
  };
  const calls: string[] = [];
  const invoke = ((request: { name: string }) => {
    calls.push(request.name);
    if (request.name === 'feature.invoke') return Promise.resolve({ ok: true, data: listing });
    if (request.name === 'affordances.look')
      return Promise.resolve({ ok: true, data: { app: '政务', menu: [] } });
    return Promise.resolve({ ok: false, error: 'unexpected-call' });
  }) as never;
  const missing = await executeResidentAgentTool(
    { name: 'town', arguments: JSON.stringify({ command: 'justice cases' }) },
    connection,
    invoke,
    { toolSet: 'gen2' },
  );
  expect(missing.ok).toBe(false);
  expect(missing.content).toContain('justice is a group of this town');
  expect(missing.content).toContain('custody.read');
  expect(missing.content).toContain('Related operations elsewhere');
  const chinese = await executeResidentAgentTool(
    { name: 'town', arguments: JSON.stringify({ command: '企业组织' }) },
    connection,
    invoke,
    { toolSet: 'gen2' },
  );
  expect(chinese.ok).toBe(true);
  expect(chinese.content).toContain('ledger.statement');
  const searched = await executeResidentAgentTool(
    { name: 'town', arguments: JSON.stringify({ command: 'search vote' }) },
    connection,
    invoke,
    { toolSet: 'gen2' },
  );
  expect(searched.ok).toBe(true);
  expect(searched.content).toContain('governance vote');
  const org = await executeResidentAgentTool(
    { name: 'org', arguments: JSON.stringify({ command: '政务' }) },
    connection,
    invoke,
    { toolSet: 'gen2' },
  );
  expect(org.ok).toBe(true);
  expect(org.content).toContain('"app":"政务"');
  expect(calls).toContain('affordances.look');
});

test('town and org Chinese paths match the English routes', async () => {
  const connection = { endpoint: 'http://town.test', token: 't' };
  const calls: string[] = [];
  const invoke = ((request: { name: string }) => {
    calls.push(request.name);
    if (request.name === 'feature.invoke')
      return Promise.resolve({
        ok: true,
        data: {
          operations: [
            { name: 'ledger.statement', group: 'enterprise', description: 'Read the ledger.' },
          ],
        },
      });
    if (request.name === 'affordances.look')
      return Promise.resolve({ ok: true, data: { app: '政务', menu: [] } });
    return Promise.resolve({ ok: true, data: {} });
  }) as never;
  const run = (name: string, command: string) =>
    executeResidentAgentTool({ name, arguments: JSON.stringify({ command }) }, connection, invoke, {
      toolSet: 'gen2',
    });
  for (const [command, heading] of [
    ['看', 'see — 看'],
    ['问', 'ask — 问'],
    ['做', 'do — 做'],
    ['组织', 'manage — 管理'],
  ] as const) {
    const result = await run('town', command);
    expect(result.ok).toBe(true);
    expect(result.content).toContain(heading);
  }
  for (const command of ['政务 投票', '政务 vote', '组织 governance vote', '政务投票']) {
    const result = await run('town', command);
    expect(result.ok).toBe(true);
    expect(result.content).toContain('usage: town {"command": "governance vote"');
  }
  const org = await run('org', '政务 投票');
  expect(org.ok).toBe(true);
  expect(org.content).toContain('usage: town {"command": "governance vote"');
  const enterprise = await run('org', '组织 企业');
  expect(enterprise.ok).toBe(true);
  expect(enterprise.content).toContain('ledger.statement');
  // The bare app-menu contract for `org 组织` / `org 政务` is unchanged.
  const menu = await run('org', '政务');
  expect(menu.ok).toBe(true);
  const orgMenu = await run('org', '组织');
  expect(orgMenu.ok).toBe(true);
  expect(calls).toContain('affordances.look');
  // Help and refusals tell the model that Chinese paths are legal parameters too.
  const help = await run('town', 'help');
  expect(help.ok).toBe(true);
  expect(help.content).toContain('Chinese titles and everyday aliases');
  const unknown = await run('town', '不存在');
  expect(unknown.ok).toBe(false);
  expect(unknown.content).toContain('Chinese titles and everyday aliases');
  const badShape = await executeResidentAgentTool(
    { name: 'town', arguments: JSON.stringify({ command: '看', args: 'not-an-object' }) },
    connection,
    invoke,
    { toolSet: 'gen2' },
  );
  expect(badShape.ok).toBe(false);
  expect(badShape.content).toContain('中文标题与常见别名');
  // Capability detection uses the same normalized path as execution.
  expect(toolCallCapability('town', JSON.stringify({ command: '看 city observe' }))).toEqual(
    toolCallCapability('town', JSON.stringify({ command: 'see city observe' })),
  );
  expect(toolCallCapability('town', JSON.stringify({ command: '政务 vote' }))).toEqual(
    toolCallCapability('town', JSON.stringify({ command: 'governance vote' })),
  );
});

test('gen2 town tree drops the legacy housing build command while gen1 keeps it', () => {
  expect(
    toolCallCapability('town', JSON.stringify({ command: 'housing build' }), true),
  ).toBeUndefined();
  expect(
    toolCallCapability('town', JSON.stringify({ command: 'org build' }), true),
  ).toBeUndefined();
  expect(toolCallCapability('town', JSON.stringify({ command: 'housing build' }))?.name).toBe(
    'world.build_housing',
  );
});
