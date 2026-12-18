/**
 * `resident-associative-recall-v1` prompt/tool/wake wiring: default-off bytes stay identical,
 * the associative variant adds one fixed cacheable explanation and optional recall lookup fields
 * without changing tool names/count, and the wake snippet sits in its own column before current
 * perception content and is never the final line.
 */
import { describe, expect, test } from 'vitest';
import {
  ASSOCIATIVE_RECALL_GUIDANCE,
  ASSOCIATIVE_RECALL_SECTION_TITLE,
} from './associativeRecallText';
import { renderWake } from './brainInput/dossier';
import {
  RESIDENT_DOSSIER_PROMPT_VERSION_G2_ASSOCIATIVE,
  RESIDENT_DOSSIER_PROMPT_VERSION_G2_V2,
  dossierPrefix,
} from './brainInput/dossierPrompt';
import {
  RESIDENT_AGENT_SYSTEM_PROMPT_G2,
  RESIDENT_AGENT_SYSTEM_PROMPT_G2_ASSOCIATIVE,
} from './residentAgentPrompt';
import {
  RESIDENT_AGENT_TOOLS_G2_V2,
  RESIDENT_AGENT_TOOLS_G2_V2_ASSOCIATIVE,
  residentAgentToolsFor,
} from './residentAgentTools';

const DAY = 86_400_000;
const now = 190 * DAY;

const baseContext = (shown?: string) => ({
  identity: { id: 'r1', displayName: '李四', background: '', provenance: 'initial-background' },
  wakeReason: 'free-activity',
  toolSet: 'gen2',
  memoryVersion: 'resident-memory-v2',
  simulationTime: now,
  revision: 1,
  clock: { now: 'Day 190 · 15:00', nowMs: now, dayLengthMs: DAY },
  budget: { maxCallsPerTurn: 40, usedCalls: 0 },
  standing: {
    version: 'resident-standing-v1',
    name: '李四',
    now: 'Day 190 · 15:00',
    day: 190,
    place: { id: 'bai-lu', name: '白鹿咖啡馆' },
    residence: null,
    body: { energy: 80, satiety: 70, health: 100 },
    balance: 120,
    job: null,
    roles: [],
    rolesTotal: 0,
    household: [],
    householdTotal: 0,
    educationScore: 50,
    inTownSince: 'founding',
    acquaintances: [],
    acquaintancesTotal: 0,
    provenance: 'world-fact',
  },
  personCards: [],
  ...(shown === undefined
    ? {}
    : {
        associativeRecall: {
          version: 'resident-associative-recall-v1',
          variant: 'facts',
          scene: { at: now, place: { id: 'bai-lu', name: '白鹿咖啡馆' } },
          shown,
        },
      }),
});

describe('associative recall prompt and tools', () => {
  test('default-off dossier prefix and gen2 tool list stay byte-identical', () => {
    const base = dossierPrefix('gen2', undefined, 'resident-memory-v2');
    expect(base.version).toBe(RESIDENT_DOSSIER_PROMPT_VERSION_G2_V2);
    expect(base.system).not.toContain(ASSOCIATIVE_RECALL_GUIDANCE);
    const recallOff = base.tools.find((tool) => tool.name === 'recall')!;
    expect(recallOff.parameters).not.toHaveProperty('properties.goods');
    expect(residentAgentToolsFor('gen2', 'resident-memory-v2', false)).toBe(
      RESIDENT_AGENT_TOOLS_G2_V2,
    );
    expect(residentAgentToolsFor('gen2', 'resident-memory-v2', true)).toBe(
      RESIDENT_AGENT_TOOLS_G2_V2_ASSOCIATIVE,
    );
    expect(RESIDENT_AGENT_SYSTEM_PROMPT_G2).not.toContain('脑子里闪过');
  });

  test('associative variant adds one fixed explanation and optional recall fields only', () => {
    const off = dossierPrefix('gen2', undefined, 'resident-memory-v2');
    const on = dossierPrefix('gen2', undefined, 'resident-memory-v2', { associativeRecall: true });
    expect(on.version).toBe(RESIDENT_DOSSIER_PROMPT_VERSION_G2_ASSOCIATIVE);
    expect(on.system.startsWith(off.system)).toBe(true);
    expect(on.system.split(ASSOCIATIVE_RECALL_GUIDANCE).length - 1).toBe(1);
    // Static per combination: same inputs are the exact same prefix bytes.
    expect(
      dossierPrefix('gen2', undefined, 'resident-memory-v2', { associativeRecall: true }).sha256,
    ).toBe(on.sha256);
    expect(on.tools.map((tool) => tool.name)).toEqual(off.tools.map((tool) => tool.name));
    expect(on.tools).toHaveLength(off.tools.length);
    // Associative recall extends only `recall`; every other tool, including `remember`, stays
    // byte-identical to the default gen2 v2 table.
    expect(on.tools.find((tool) => tool.name === 'remember')).toEqual(
      off.tools.find((tool) => tool.name === 'remember'),
    );
    const recallOn = on.tools.find((tool) => tool.name === 'recall')!;
    const props = (recallOn.parameters as { properties: Record<string, unknown> }).properties;
    for (const field of ['goods', 'category', 'subcategory', 'experience', 'time', 'activity'])
      expect(props).toHaveProperty(field);
    expect(Object.keys(props).sort()).toEqual(
      [
        ...Object.keys(
          (
            off.tools.find((tool) => tool.name === 'recall')!.parameters as {
              properties: Record<string, unknown>;
            }
          ).properties,
        ),
        'goods',
        'category',
        'subcategory',
        'experience',
        'time',
        'activity',
      ].sort(),
    );
    // Composition with intentions/temperament keeps all active fields and uses a distinct version.
    const composed = dossierPrefix('gen2', undefined, 'resident-memory-v2', {
      intentions: true,
      temperament: true,
      associativeRecall: true,
    });
    const composedProps = (
      composed.tools.find((tool) => tool.name === 'recall')!.parameters as {
        properties: Record<string, unknown>;
      }
    ).properties;
    expect(composedProps).toHaveProperty('goods');
    expect(
      (
        composed.tools.find((tool) => tool.name === 'remember')!.parameters as {
          properties: Record<string, unknown>;
        }
      ).properties,
    ).toHaveProperty('horizon');
    expect(composed.version).not.toBe(on.version);
    // Wording: natural thought, no requests/advocacy, no "please ignore".
    expect(ASSOCIATIVE_RECALL_GUIDANCE).toContain('不是谁的要求或提醒');
    expect(ASSOCIATIVE_RECALL_GUIDANCE).not.toMatch(/请忽略|你应该|快去|不要理会/u);
    expect(RESIDENT_AGENT_SYSTEM_PROMPT_G2_ASSOCIATIVE).toBe(
      `${RESIDENT_AGENT_SYSTEM_PROMPT_G2}# 脑子里闪过的往事\n${ASSOCIATIVE_RECALL_GUIDANCE}\n`,
    );
  });

  test('wake snippet has its own column before perception content and is never the last line', () => {
    const shown = '冬天在白鹿咖啡馆喝黄油拿铁（Day 9 · 15:00，E1）';
    const plain = renderWake(baseContext(), 2_000).text;
    expect(plain).not.toContain(ASSOCIATIVE_RECALL_SECTION_TITLE);
    const rendered = renderWake(baseContext(shown), 2_000).text;
    const sectionAt = rendered.indexOf(ASSOCIATIVE_RECALL_SECTION_TITLE);
    expect(sectionAt).toBeGreaterThanOrEqual(0);
    const afterSection = rendered.slice(sectionAt + ASSOCIATIVE_RECALL_SECTION_TITLE.length);
    const sectionEnd = afterSection.indexOf('\n【');
    const snippetAt = rendered.indexOf(shown);
    expect(snippetAt).toBeGreaterThan(sectionAt);
    const hereAt = rendered.indexOf('【身边所见】');
    expect(hereAt).toBeGreaterThan(snippetAt);
    const tail = rendered.slice(Math.max(0, rendered.lastIndexOf('\n') + 1)).trim();
    expect(tail).not.toBe(shown);
    expect(sectionEnd).toBeGreaterThanOrEqual(0);
  });
});
