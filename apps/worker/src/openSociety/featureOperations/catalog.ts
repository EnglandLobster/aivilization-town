/**
 * The W5 operation catalog (W5 Wave 0, RFC W5 §6 S9): 13 frozen names, every one reached only
 * through `feature.invoke` / `town feature` (zero new static tools), listed per the town's manifest.
 *
 * A leaf module (types and data only), so the shared entry (`featureCommandTool.ts`) lists the W5
 * operations without importing any block's handlers. Block Ⅲ has no operation. The names and their
 * keys are frozen by `w5Seams.test.ts`; a block may refine a description or payload line only.
 */
import type { FeatureOperation } from '../featureCommandTool';
import type { W5FeatureKey } from '../featureRegistry';
import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';

/** Block Ⅰ's seven names. */
export const TRADE_OPERATION_KEYS = {
  'trade.routes': 'inter-town-trade-v1',
  'trade.board': 'inter-town-trade-v1',
  'trade.offer': 'inter-town-trade-v1',
  'trade.withdraw': 'inter-town-trade-v1',
  'trade.accept': 'inter-town-trade-v1',
  'trade.ship': 'inter-town-trade-v1',
  'trade.contracts': 'inter-town-trade-v1',
} as const satisfies Readonly<Record<string, W5FeatureKey>>;
export type TradeOperationName = keyof typeof TRADE_OPERATION_KEYS;

/** Landed-price inter-town trade for the generation-2 multi-town preset. */
export const TRADE_V2_OPERATION_KEYS = {
  'trade.v2.routes': 'inter-town-trade-v2',
  'trade.v2.board': 'inter-town-trade-v2',
  'trade.v2.offer': 'inter-town-trade-v2',
  'trade.v2.withdraw': 'inter-town-trade-v2',
  'trade.v2.buy': 'inter-town-trade-v2',
  'trade.v2.orders': 'inter-town-trade-v2',
} as const satisfies Readonly<Record<string, W5FeatureKey>>;
export type TradeV2OperationName = keyof typeof TRADE_V2_OPERATION_KEYS;

/** Block Ⅱ's six names. */
export const MIGRATION_OPERATION_KEYS = {
  'civ.towns': 'inter-town-migration-v1',
  'civ.gazette': 'town-gazette-v1',
  'migrate.plan': 'inter-town-migration-v1',
  'migrate.depart': 'inter-town-migration-v1',
  'migrate.return': 'inter-town-migration-v1',
  'migrate.status': 'inter-town-migration-v1',
} as const satisfies Readonly<Record<string, W5FeatureKey>>;
export type MigrationOperationName = keyof typeof MIGRATION_OPERATION_KEYS;

export type InterTownOperationName =
  | TradeOperationName
  | TradeV2OperationName
  | MigrationOperationName;

/** One line per operation: what it does, then its payload as a resident writes it. */
const HELP: Readonly<Record<InterTownOperationName, readonly [string, string]>> = {
  'trade.routes': [
    'Read the trunk lines from this town: distance, freight departures, daily capacity, freight per kg·km and message latency.',
    '{}',
  ],
  'trade.board': [
    'Read the offers that have reached this town from neighbouring towns, newest first.',
    '{"limit"?: integer}',
  ],
  'trade.offer': [
    'Post a sale to neighbouring towns: commodity, quantity, unit price in cents and how long after acceptance you will ship.',
    '{"commodity": text, "quantity": number, "unitPriceCents": integer, "shipWithinHours": integer, "toTowns"?: [text]}',
  ],
  'trade.withdraw': ['Withdraw one of your offers.', '{"offerId": text}'],
  'trade.accept': [
    'Accept an offer on the board: the price leaves your cash for civilization escrow until the goods arrive.',
    '{"offerId": text}',
  ],
  'trade.ship': [
    'Dispatch an accepted contract from this town’s freight station; freight is paid to the trunk carrier.',
    '{"contractId": text}',
  ],
  'trade.contracts': [
    'Read your inter-town contracts with their status, escrow and deadlines.',
    '{"status"?: text}',
  ],
  'trade.v2.routes': [
    'Read the inter-town lines: distance, daily capacity, freight per kg·km and message latency.',
    '{}',
  ],
  'trade.v2.board': [
    'Read neighbouring towns’ offers with their landed prices (goods + freight) and daily route capacity, newest first.',
    '{"limit"?: integer}',
  ],
  'trade.v2.offer': [
    'Offer goods to neighbouring towns: commodity, quantity and unit price in yuan (the seller’s own or an enterprise they control).',
    '{"commodity": text, "quantity": number, "unitPrice": number, "asEnterpriseId"?: text, "expiresInHours"?: number, "toTowns"?: [text]}',
  ],
  'trade.v2.withdraw': ['Withdraw one of your inter-town offers.', '{"offerId": text}'],
  'trade.v2.buy': [
    'Take a whole neighbour offer at its landed price (goods to escrow, freight to the carrier); personal or enterprise.',
    '{"offerId": text, "asEnterpriseId"?: text}',
  ],
  'trade.v2.orders': [
    'Read your inter-town orders and their status, escrow and deadlines.',
    '{"status"?: text}',
  ],
  'civ.towns': [
    'Read the member towns, the passenger lines and fares from here, and the latest gazette received from each.',
    '{}',
  ],
  'civ.gazette': [
    'Read a neighbouring town’s gazette as it arrived here (one day late).',
    '{"townId": text, "day"?: integer}',
  ],
  'migrate.plan': [
    'Preview a move: fare, departures, the destination’s last gazette and what you may carry.',
    '{"toTown": text, "mode": "settle"|"sojourn"}',
  ],
  'migrate.depart': [
    'Leave from this town’s passenger station with the cash you name; property, deposits and debts stay here.',
    '{"toTown": text, "mode": "settle"|"sojourn", "cashCents": integer}',
  ],
  'migrate.return': ['Return to your home town while sojourning.', '{"cashCents": integer}'],
  'migrate.status': ['Read your journey and where you are registered.', '{}'],
};

export const TRADE_OPERATION_NAMES = Object.keys(TRADE_OPERATION_KEYS) as TradeOperationName[];
export const TRADE_V2_OPERATION_NAMES = Object.keys(
  TRADE_V2_OPERATION_KEYS,
) as TradeV2OperationName[];
export const MIGRATION_OPERATION_NAMES = Object.keys(
  MIGRATION_OPERATION_KEYS,
) as MigrationOperationName[];
/** Block Ⅰ's names, the v2 landed-price trade names, then block Ⅱ's names. */
export const INTER_TOWN_OPERATION_NAMES: readonly InterTownOperationName[] = [
  ...TRADE_OPERATION_NAMES,
  ...TRADE_V2_OPERATION_NAMES,
  ...MIGRATION_OPERATION_NAMES,
];

/** The key that enables a W5 operation, or `undefined` for a name no block owns. */
export function interTownOperationFeature(name: string): W5FeatureKey | undefined {
  return (
    (TRADE_OPERATION_KEYS as Readonly<Record<string, W5FeatureKey>>)[name] ??
    (TRADE_V2_OPERATION_KEYS as Readonly<Record<string, W5FeatureKey>>)[name] ??
    (MIGRATION_OPERATION_KEYS as Readonly<Record<string, W5FeatureKey>>)[name]
  );
}

/** Every W5 operation as a shared-entry row, appended after the W4 rows. */
export const INTER_TOWN_FEATURE_OPERATIONS: readonly FeatureOperation[] =
  INTER_TOWN_OPERATION_NAMES.map((name) => {
    const [description, payload] = HELP[name];
    return { name, feature: interTownOperationFeature(name)!, description, payload };
  });

/** One registry row (`registry.ts`): the enabling key and the domain's runner. */
export type RegisteredFeatureOperation = {
  readonly key: W5FeatureKey;
  readonly run: (context: FeatureOperationContext) => FeatureOperationOutcome;
};

/** The Wave 0 stand-in every domain file starts from: a named refusal, nothing read or written. */
export function notWiredOperation(name: string): RegisteredFeatureOperation['run'] {
  return () => ({ kind: 'refused', reason: `feature-operation-not-wired:${name}` });
}
