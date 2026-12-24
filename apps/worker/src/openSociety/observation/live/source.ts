import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OpenSocietyManifest } from '../../types';

const DAY_MS = 86_400_000;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Reads only `manifest.json`. The observer never opens `OpenSocietyJournal`, so it takes no writer
 * lock and cannot create, rotate, seal or snapshot anything in the town directory.
 */
export function readObserverManifest(root: string): OpenSocietyManifest {
  const value: unknown = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
  if (!record(value)) throw new Error('observer-manifest-not-an-object');
  return value as OpenSocietyManifest;
}

/** The town's own unit when its definition records one; v0 records none, so the document says `unit`. */
export function observerCurrency(manifest: OpenSocietyManifest): string {
  const currency = manifest.townDefinition?.currencyUnit;
  return typeof currency === 'string' && currency.trim() !== '' ? currency : 'unit';
}

/** The calendar length the town records, or the historical 24 hours. */
export function observerDayLengthMs(manifest: OpenSocietyManifest): number {
  const calendar = record(manifest.worldPolicies) ? manifest.worldPolicies['calendar'] : undefined;
  if (record(calendar) && typeof calendar.dayLengthMs === 'number') {
    const value = calendar.dayLengthMs;
    if (Number.isSafeInteger(value) && value > 0) return value;
  }
  return DAY_MS;
}
