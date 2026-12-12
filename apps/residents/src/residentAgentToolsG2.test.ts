import { describe, expect, test } from 'vitest';
import { RESIDENT_AGENT_SYSTEM_PROMPT_G2 } from './residentAgentPrompt';
import {
  RESIDENT_AGENT_TOOLS_G2,
  residentAgentToolsFor,
  RESIDENT_AGENT_TOOLS,
} from './residentAgentTools';
import { g2Call } from './residentAgentToolsG2';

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
});
