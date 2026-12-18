import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { enumerateNecessaryItems } from './enumerator.mjs';
import { auditFixtureRequest, mergeAuditReports } from './requestAuditor.mjs';

export function fixtureNames(fixture) {
  if (fixture.names && typeof fixture.names === 'object') return fixture.names;
  if (Array.isArray(fixture.residents)) {
    return Object.fromEntries(
      fixture.residents.map((resident) => [resident.id, resident.displayName]),
    );
  }
  return {};
}

export function auditFixture(fixture, { exampleLimit = 5 } = {}) {
  const wake = {
    ...(fixture.wake ?? {}),
    turnId: fixture.wake?.turnId ?? fixture.id,
  };
  const enumerated = enumerateNecessaryItems({
    records: fixture.committedRecords ?? fixture.records ?? [],
    wake,
    names: fixtureNames(fixture),
    initialState: fixture.initialState ?? {},
    previousWakeAt: fixture.previousWakeAt,
    handAnnotations: fixture.handAnnotations ?? {},
  });
  fixture._enumerated = enumerated;
  const report = auditFixtureRequest(fixture);
  delete fixture._enumerated;

  const mismatches = [];
  const byId = new Map(report.items.map((item) => [item.id, item]));
  const expectedItems = fixture.expected?.items ?? {};
  for (const [id, expectedStatus] of Object.entries(expectedItems)) {
    const actual = byId.get(id);
    if (!actual) {
      mismatches.push({ id, expected: expectedStatus, actual: 'missing-item' });
    } else if (actual.status !== expectedStatus) {
      mismatches.push({
        id,
        expected: expectedStatus,
        actual: actual.status,
        reason: actual.reason,
      });
    }
  }
  for (const id of fixture.expected?.absentItemIds ?? []) {
    if (byId.has(id)) mismatches.push({ id, expected: 'absent', actual: byId.get(id).status });
  }
  const expectedLeaks = fixture.expected?.leaks ?? 0;
  if (report.leaks.length !== expectedLeaks) {
    mismatches.push({
      id: 'forbidden-leaks',
      expected: expectedLeaks,
      actual: report.leaks.length,
      leaked: report.leaks,
    });
  }
  if (!report.retryConsistent) {
    mismatches.push({ id: 'retry-consistency', expected: 'consistent', actual: 'inconsistent' });
  }
  const ok = mismatches.length === 0;

  // Aggregate only the primary request so a same-wake retry cannot inflate denominators.
  const primary = {
    requestId: report.requestId,
    actorId: report.actorId,
    at: report.at,
    summary: report.summary,
    items: report.items,
    leaks: report.leaks,
  };
  return {
    id: fixture.id ?? 'fixture',
    title: fixture.title ?? fixture.id ?? 'fixture',
    scenario: fixture.scenario ?? fixture.id,
    ok,
    mismatches,
    report,
    primary,
    enumerated,
  };
}

export function loadFixtureFile(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function listFixtureFiles(dir) {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => join(dir, name));
}

export function auditFixturesDir(dir, options = {}) {
  const files = listFixtureFiles(dir);
  const fixtures = files.map((file) => {
    const fixture = loadFixtureFile(file);
    const result = auditFixture(fixture, options);
    return {
      ...result,
      file,
    };
  });
  const failed = fixtures.filter((fixture) => !fixture.ok);
  const aggregate = mergeAuditReports(
    fixtures.map((fixture) => fixture.primary),
    { exampleLimit: options.exampleLimit ?? 5 },
  );
  return {
    ok: failed.length === 0,
    directory: dir,
    fixtureCount: fixtures.length,
    failed: failed.map((fixture) => ({
      id: fixture.id,
      file: fixture.file,
      mismatches: fixture.mismatches,
    })),
    fixtures: fixtures.map((fixture) => ({
      id: fixture.id,
      title: fixture.title,
      scenario: fixture.scenario,
      file: fixture.file,
      ok: fixture.ok,
      mismatches: fixture.mismatches,
      retryCount: fixture.report.retryCount,
      retryConsistent: fixture.report.retryConsistent,
      summary: fixture.primary.summary,
      itemStatuses: fixture.primary.items.map((item) => ({
        id: item.id,
        kind: item.kind,
        status: item.status,
        reason: item.reason,
      })),
      leaks: fixture.primary.leaks,
      notes: fixture.notes ?? [],
    })),
    aggregate,
  };
}

export function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
