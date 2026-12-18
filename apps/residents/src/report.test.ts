import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { writeResidentReportJson } from './report';

test('streamed report JSON matches JSON.stringify for nested, escaped and omitted values', () => {
  const directory = mkdtempSync(join(tmpdir(), 'report-json-'));
  try {
    const path = join(directory, 'report.json');
    const value = {
      schema: 'x',
      count: 2,
      ok: true,
      missing: undefined,
      list: [1, undefined, null, '中文"\\\n', Number.NaN, { empty: {}, nested: [[], [1, 2]] }],
      when: new Date(0),
      omit: () => 'never',
      object: { keep: 1, drop: undefined, also: 'yes' },
    };
    writeResidentReportJson(path, value);
    const text = readFileSync(path, 'utf8');
    expect(text).toBe(JSON.stringify(value, null, 2));
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(value)));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('streamed report JSON crosses write chunks without a giant string and stays parseable', () => {
  const directory = mkdtempSync(join(tmpdir(), 'report-json-chunks-'));
  try {
    const path = join(directory, 'report.json');
    const entries = Array.from({ length: 20_000 }, (_, index) => ({
      id: `entry-${index}`,
      text: 'x'.repeat(80),
    }));
    writeResidentReportJson(path, { entries });
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
      entries: Array<{ id: string; text: string }>;
    };
    expect(parsed.entries).toHaveLength(20_000);
    expect(parsed.entries[0]).toEqual({ id: 'entry-0', text: 'x'.repeat(80) });
    expect(parsed.entries[19_999]?.id).toBe('entry-19999');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
