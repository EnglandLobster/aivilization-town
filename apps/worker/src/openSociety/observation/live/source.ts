import { createHash } from 'node:crypto';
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

/**
 * The policy versions the town actually recorded. Only values that already carry a `version`
 * string are listed; an absent field means "not recorded" and is never filled with a current
 * default (a replay must not claim a policy the town never ran).
 */
export function observerPolicyVersions(
  manifest: OpenSocietyManifest,
): Readonly<Record<string, string>> {
  const versions = new Map<string, string>();
  const read = (key: string, value: unknown) => {
    if (record(value) && typeof value.version === 'string' && value.version !== '')
      versions.set(key, value.version);
  };
  for (const [key, value] of Object.entries(manifest)) {
    if (key === 'worldPolicies' || key === 'initialWorld' || key === 'residents') continue;
    read(key, value);
  }
  if (record(manifest.worldPolicies))
    for (const [key, value] of Object.entries(manifest.worldPolicies)) read(`world.${key}`, value);
  return Object.fromEntries([...versions.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

/** The reference the town recorded for its definition, `"<id>@<digest>"`, split when present. */
export function observerDefinition(manifest: OpenSocietyManifest): {
  readonly definitionId?: string;
  readonly definitionDigest?: string;
} {
  const reference = manifest.provenance?.townDefinition;
  if (typeof reference !== 'string') return {};
  const at = reference.lastIndexOf('@');
  if (at <= 0 || at === reference.length - 1) return {};
  return { definitionId: reference.slice(0, at), definitionDigest: reference.slice(at + 1) };
}

/** A stable digest of the manifest exactly as the journal was founded against. */
export function observerManifestDigest(manifest: OpenSocietyManifest): string {
  return createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
}
