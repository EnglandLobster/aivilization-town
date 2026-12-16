import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { legalCapacityOf } from './lifeCourseV2/legalCapacity';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { OpenSocietyRuntime } from './runtime';

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function town() {
  const dir = mkdtempSync(join(tmpdir(), 'courts-guidance-'));
  dirs.push(dir);
  const runtime = new OpenSocietyRuntime(
    dir,
    createTownManifest({ profile: 'county-g2', count: 40, ...townV2LifeFeatures(1) }),
  );
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown>) => {
    runtime.beginTurn(actor);
    try {
      return runtime.invoke(actor, { name, arguments: args, requestId: `court-test-${++n}` });
    } finally {
      runtime.finishTurn(actor, { summary: 'court-test' });
    }
  };
  const adults = Object.keys(runtime.state.world.agents)
    .filter(
      (id) =>
        legalCapacityOf(runtime.state, id) === 'full' &&
        runtime.state.residents[id]?.deceased === undefined,
    )
    .sort();
  return { runtime, call, adults };
}

test('gen2 legacy court names refuse with appeal shapes and the cases this judge can rule', () => {
  const { runtime, call, adults } = town();
  try {
    const [filer, respondent, judge] = adults as [string, string, string];
    expect(runtime.appointByCounty('judge', judge).ok).toBe(true);
    const filed = call(filer, 'cases.file', {
      against: respondent,
      cite: ['court-guidance-fact'],
      claim: 'test claim',
    });
    expect(filed.ok, filed.error).toBe(true);
    const caseId = (filed.data as { case: string }).case;

    const read = call(judge, 'courts.read', { id: caseId });
    expect(read.ok, read.error).toBe(true);
    expect(read.data).toMatchObject({
      id: caseId,
      canRule: true,
      usage: expect.stringContaining('appeal 正确写法') as unknown,
    });
    expect((read.data as { appealWith?: string }).appealWith).toContain('"action":"rule"');

    const listed = call(judge, 'courts.cases', {});
    expect(listed.ok, listed.error).toBe(true);
    const listData = listed.data as {
      items: readonly { id: string; canRule: boolean }[];
      usage: string;
    };
    expect(listData.items).toContainEqual(expect.objectContaining({ id: caseId, canRule: true }));
    expect(listData.usage).toContain('appeal 正确写法');

    const legacy = call(judge, 'courts.rule', {
      id: caseId,
      expectedRevision: 1,
      remedy: 'dismiss',
    });
    expect(legacy.ok).toBe(false);
    expect(legacy.error).toBe('use-appeal-in-this-town');
    const legacyData = legacy.data as {
      next: string;
      usage: string;
      canRule: readonly { ref: string }[];
      remedyShapes: readonly string[];
    };
    expect(legacyData.next).toContain(caseId);
    expect(legacyData.next).toContain('appeal');
    expect(legacyData.usage).toContain('appeal 正确写法');
    expect(legacyData.canRule[0]?.ref).toBe(caseId);
    expect(legacyData.remedyShapes.join('\n')).toContain('transfer');

    const bad = call(judge, 'cases.rule', {
      ref: caseId,
      text: '理由',
      remedies: [{ kind: 'pay' }],
    });
    expect(bad.ok).toBe(false);
    expect(bad.error).toBe('remedy-1:kind');
    const badData = bad.data as {
      next: string;
      remedyShapes: readonly string[];
      canRule: readonly { ref: string }[];
    };
    expect(badData.next).toContain('remedies 写法不对');
    expect(badData.remedyShapes.join('\n')).toContain('judgment-obligation');
    expect(badData.canRule[0]?.ref).toBe(caseId);

    const wrongRef = call(filer, 'cases.file', { ref: 'A999', claim: '起诉' });
    expect(wrongRef.ok).toBe(false);
    expect(wrongRef.error).toBe('case:unknown-agreement');
    expect((wrongRef.data as { next: string }).next).toContain('fileOptions');
  } finally {
    runtime.close();
  }
});
