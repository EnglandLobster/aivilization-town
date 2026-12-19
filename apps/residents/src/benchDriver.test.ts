import {
  RESIDENT_AGENT_PROMPT_SHA256,
  RESIDENT_AGENT_SYSTEM_PROMPT_G2,
} from './residentAgentPrompt';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from 'vitest';
import { benchConfig, benchDriver } from './benchDriver';
import { loadResidentConversation } from './residentConversation';

test('archive settings win over defaults, legacy dossier and explicit policy are supported', () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-config-'));
  try {
    expect(benchConfig({}, root).promptPolicy).toBe('continuing-v1');
    expect(benchConfig({}, root, { promptPolicy: 'dossier-v1' }).promptPolicy).toBe('dossier-v1');
    const settings = {
      promptPolicy: 'continuing-v1',
      memory: 'resident-memory-v2',
      compactTokens: 32000,
      hardLimitTokens: 42000,
      contextWindowTokens: 131072,
      softCompactTokens: 0,
      softCompactLowTokens: 12000,
      tailTokens: 5000,
      toolSoftCompactChars: 256,
      reasoningAcrossWakes: 'drop',
    };
    writeFileSync(join(root, 'run.json'), JSON.stringify({ driver: settings }));
    expect(benchConfig({}, root)).toMatchObject(settings);
    expect(benchConfig({ promptPolicy: 'dossier-v1' }, root).promptPolicy).toBe('dossier-v1');
    expect(() => benchConfig({ promptPolicy: 'bogus' }, root)).toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('historical replay restores earlier messages in numeric order without the target or future', () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-prefix-'));
  try {
    const dir = join(root, 'agent', 'r');
    const directory = join(root, 'fork', 'agent', 'r');
    mkdirSync(dir, { recursive: true });
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'conversation.json'), 'future');
    const key = RESIDENT_AGENT_PROMPT_SHA256.slice(0, 16);
    writeFileSync(join(root, 'agent', 'system-prompt-' + key + '.txt'), 'system');
    writeFileSync(join(root, 'agent', 'tools-' + key + '.json'), '[]');
    for (const [i, n] of [8, 10, 15, 20].entries()) {
      const messages = [
        { role: 'user', content: 'wake ' + n },
        { role: 'assistant', content: 'reply ' + n },
      ];
      if (!i) messages.unshift({ role: 'system', content: 'system' });
      writeFileSync(
        join(dir, 'turn-' + n + '-r.json'),
        JSON.stringify({
          model: 'stub',
          driverVersion: 'agent',
          promptSha256: RESIDENT_AGENT_PROMPT_SHA256,
          conversation: {
            id: 'conversation',
            startIndex: i === 0 ? 0 : i * 2 + 1,
            kept: true,
            sizeTokens: 100,
            compactNext: false,
          },
          messages,
        }),
      );
    }
    benchDriver(
      {},
      root,
      'r',
      'turn-15-r',
      0,
      {
        model: 'stub',
        client: {
          url: 'http://offline.invalid',
          complete: () => {
            throw new Error('unexpected');
          },
        },
      },
      { directory, gen2: true, connection: { endpoint: 'in-process://test', token: 'token' } },
      join(dir, 'turn-15-r.json'),
    );
    const tip = join(root, 'tip');
    mkdirSync(tip);
    writeFileSync(join(tip, 'turn-8-r.json'), '{}');
    writeFileSync(
      join(dir, 'turn-8-r.json'),
      JSON.stringify({
        turnId: 'turn-8-r',
        messages: [{ role: 'user', content: '时间：Day 8（simulationTime 671100000）' }],
      }),
    );
    const evidence = benchDriver(
      {},
      root,
      'r',
      'turn-9-r',
      671100000,
      {
        model: 'stub',
        client: {
          url: 'http://offline.invalid',
          complete: () => {
            throw new Error('unexpected');
          },
        },
      },
      { directory: tip, connection: { endpoint: 'in-process://test', token: 'token' } },
    ).check();
    expect(evidence.source).toContain('turn-8-r');
    expect(loadResidentConversation(directory)?.messages.map((m) => m.content)).toEqual([
      RESIDENT_AGENT_SYSTEM_PROMPT_G2,
      'wake 8',
      'reply 8',
      'wake 10',
      'reply 10',
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
