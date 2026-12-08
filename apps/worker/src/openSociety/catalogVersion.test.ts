import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import {
  OPEN_CAPABILITY_CATALOG_VERSION,
  OPEN_CAPABILITY_CATALOG_VERSION_BALANCE_OF_PAYMENTS,
  OPEN_SOCIETY_TOOLS,
} from './catalog';

/**
 * A town records the catalog version it was founded with, so the capability surface (every
 * capability's name, whether it mutates, and its argument structure) is pinned to that version.
 * Adding, removing or reshaping a capability without a version bump fails here: bump
 * `OPEN_CAPABILITY_CATALOG_VERSION` (and the balance-of-payments variant) and pin the new digest.
 * Description wording is not part of the surface.
 */
const PINNED: Record<string, string> = {
  'open-capabilities-v91+open-capabilities-v92':
    'daa82ee4e9f26cd5c95c63add20953cf928f04fd32aed8b39029d4aceb3c41d2',
};

const withoutDescriptions = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(withoutDescriptions)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([key]) => key !== 'description')
            .map(([key, inner]) => [key, withoutDescriptions(inner)]),
        )
      : value;

test('the capability surface is pinned to the catalog version', () => {
  const surface = OPEN_SOCIETY_TOOLS.map((tool) => ({
    name: tool.name,
    mutates: tool.mutates,
    inputSchema: withoutDescriptions(tool.inputSchema),
  }));
  const version = `${OPEN_CAPABILITY_CATALOG_VERSION}+${OPEN_CAPABILITY_CATALOG_VERSION_BALANCE_OF_PAYMENTS}`;
  expect({
    version,
    sha256: createHash('sha256').update(JSON.stringify(surface)).digest('hex'),
  }).toEqual({ version, sha256: PINNED[version] });
});
