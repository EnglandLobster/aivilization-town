import { createHash } from 'node:crypto';
import type { OpenToolDefinition } from '@aivilization/agent-runtime';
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
    'ec97879dd7e69dba1e2cea1f68646004bffed241c9bf7979b7d3385d20ee2d8e',
  // resident-harness-v2: `city.mine` (town mine), every role a resident holds.
  'open-capabilities-v93+open-capabilities-v94':
    'fbee0aa840cac7b364a720f3833a5a4ecea7764ef1eb4b42d7f79fdfc3dbab67',
  // overhearing-v1: `nearby.speak` takes `whisper`.
  'open-capabilities-v95+open-capabilities-v96':
    'c29c4dc549707cb62f332d7aede078545864a3bab392e7e65929872dac5c3b76',
  // gen2 track ③ consolidation: `schedule.plan` and its cancel removed (habits replace plans).
  'open-capabilities-v97+open-capabilities-v98':
    '5e43a96fb3499778b3ea332a6b10b3b042c499cfe47c5d929ec0b118a41ae9ba',
  // loop audit, economy: `offers.reprice`, `orders.buy-now` for a firm, `world.work` makes a
  // firm recipe, a founded firm's place and trade, `world.leave_public_job`, `world.pay_dividend`.
  'open-capabilities-v99+open-capabilities-v100':
    'e69d91e78faa2b1c45bc1ecf793f1b7d90ef2af613d5fca3200a544f10fc7619',
  // economy follow-up: `world.set_production_line` (the firm's line).
  'open-capabilities-v101+open-capabilities-v102':
    'f38e569853e3bea4b34eb31c3ba3f05bc3d9c6c77f1bc3b9a7c01c4f9f4fc585',
  // outwork-v1: `world.outwork` (depart for outside migrant work, remit home, return early).
  'open-capabilities-v103+open-capabilities-v104':
    '2d20f0068b0b721ccf99e5897883adff4587046669f01f4ab0cc526589032748',
};

/**
 * A schema node without its annotations: `description` is wording, so it is dropped where it
 * annotates a schema. Under `properties` the keys are argument names (a capability may take an
 * argument called `description`), so they are kept and each value is read as a schema again.
 */
const schemaShape = (schema: unknown): unknown => {
  if (Array.isArray(schema)) return schema.map(schemaShape);
  if (schema === null || typeof schema !== 'object') return schema;
  return Object.fromEntries(
    Object.entries(schema as Readonly<Record<string, unknown>>)
      .filter(([key]) => key !== 'description')
      .map(([key, inner]) => [
        key,
        key === 'properties' && inner !== null && typeof inner === 'object'
          ? Object.fromEntries(
              Object.entries(inner as Readonly<Record<string, unknown>>).map(([name, property]) => [
                name,
                schemaShape(property),
              ]),
            )
          : schemaShape(inner),
      ]),
  );
};

const surfaceDigest = (tools: readonly OpenToolDefinition[]): string =>
  createHash('sha256')
    .update(
      JSON.stringify(
        tools.map((tool) => ({
          name: tool.name,
          mutates: tool.mutates,
          inputSchema: schemaShape(tool.inputSchema),
        })),
      ),
    )
    .digest('hex');

test('the capability surface is pinned to the catalog version', () => {
  const version = `${OPEN_CAPABILITY_CATALOG_VERSION}+${OPEN_CAPABILITY_CATALOG_VERSION_BALANCE_OF_PAYMENTS}`;
  expect({ version, sha256: surfaceDigest(OPEN_SOCIETY_TOOLS) }).toEqual({
    version,
    sha256: PINNED[version],
  });
});

test('an argument named description is part of the surface; wording is not', () => {
  const gather = OPEN_SOCIETY_TOOLS.find((tool) => tool.name === 'production.gather');
  const argument = gather?.inputSchema.properties['description'];
  expect(argument).toMatchObject({ type: 'string', maxLength: 2000 });
  const replace = (changed: OpenToolDefinition) =>
    OPEN_SOCIETY_TOOLS.map((tool) => (tool === gather ? changed : tool));
  const withProperties = (properties: OpenToolDefinition['inputSchema']['properties']) =>
    replace({ ...gather!, inputSchema: { ...gather!.inputSchema, properties } });
  const base = surfaceDigest(OPEN_SOCIETY_TOOLS);
  expect(
    surfaceDigest(
      withProperties({
        ...gather!.inputSchema.properties,
        description: { ...argument!, maxLength: 1 },
      }),
    ),
  ).not.toBe(base);
  const withoutArgument = Object.fromEntries(
    Object.entries(gather!.inputSchema.properties).filter(([name]) => name !== 'description'),
  );
  expect(surfaceDigest(withProperties(withoutArgument))).not.toBe(base);
  expect(
    surfaceDigest(replace({ ...gather!, description: `${gather!.description} (reworded)` })),
  ).toBe(base);
  expect(
    surfaceDigest(
      withProperties({
        ...gather!.inputSchema.properties,
        description: { ...argument!, description: 'Reworded annotation' },
      }),
    ),
  ).toBe(base);
});
