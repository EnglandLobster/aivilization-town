/**
 * The W5 operation catalog (W5 Wave 0, RFC W5 §6 S9): 13 frozen names, every one reached only
 * through `feature.invoke` / `town feature` (zero new static tools), listed per the town's manifest.
 *
 * A leaf module (types and data only), so the shared entry (`featureCommandTool.ts`) lists the W5
 * operations without importing any block's handlers. Block Ⅲ has no operation. The names and their
 * keys are frozen by `w5Seams.test.ts`; a block may refine a description or payload line only.
 */
import type { FeatureOperation } from '../featureCommandTool';
import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';

/** Block Ⅰ's seven names. */
export const TRADE_OPERATION_KEYS = {} as const satisfies Readonly<Record<string, string>>;
export type TradeOperationName = keyof typeof TRADE_OPERATION_KEYS;

/** Landed-price inter-town trade for the generation-2 multi-town preset. */
export const TRADE_V2_OPERATION_KEYS = {
  'trade.v2.offer': 'inter-town-trade-v2',
  'trade.v2.buy': 'inter-town-trade-v2',
  'trade.v2.withdraw': 'inter-town-trade-v2',
} as const satisfies Readonly<Record<string, string>>;
export type TradeV2OperationName = keyof typeof TRADE_V2_OPERATION_KEYS;

/** Block Ⅱ's six names. */
export const MIGRATION_OPERATION_KEYS = {
  'migrate.depart': 'inter-town-migration-v1',
  'migrate.return': 'inter-town-migration-v1',
  'affair.pay': 'inter-town-migration-v1',
} as const satisfies Readonly<Record<string, string>>;
export type MigrationOperationName = keyof typeof MIGRATION_OPERATION_KEYS;

export type InterTownOperationName =
  | TradeOperationName
  | TradeV2OperationName
  | MigrationOperationName;

/** One line per operation: what it does, then its payload as a resident writes it. */
const HELP: Readonly<Record<InterTownOperationName, readonly [string, string]>> = {
  'trade.v2.offer': [
    'Offer goods to neighbouring towns: commodity, quantity and unit price in yuan (the seller’s own or an enterprise they control).',
    '{"commodity": text, "quantity": number, "unitPrice": number, "asEnterpriseId"?: text, "expiresInHours"?: number, "toTowns"?: [text]}',
  ],
  'trade.v2.buy': [
    'Buy from a neighbour’s offer at its landed price (goods to escrow, freight to the carrier); all that is left unless a quantity is given; personal or enterprise.',
    '{"offerId": text, "quantity"?: number, "asEnterpriseId"?: text}',
  ],
  'trade.v2.withdraw': ['Take back what is left of an offer to other towns.', '{"offerId": text}'],
  'migrate.depart': [
    'Leave from this town’s passenger station with the cash you name; whoever settles takes all they have, and what they owe here stands.',
    '{"toTown": text, "mode": "settle"|"sojourn", "cashCents": integer, "withChildren"?: boolean}',
  ],
  'affair.pay': ['Send the money for a debt of yours in another town.', '{"affairId": text}'],
  'migrate.return': ['Return to your home town while sojourning.', '{"cashCents": integer}'],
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
export function interTownOperationFeature(name: string): string | undefined {
  return (
    (TRADE_OPERATION_KEYS as Readonly<Record<string, string>>)[name] ??
    (TRADE_V2_OPERATION_KEYS as Readonly<Record<string, string>>)[name] ??
    (MIGRATION_OPERATION_KEYS as Readonly<Record<string, string>>)[name]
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
  readonly key: string;
  readonly run: (context: FeatureOperationContext) => FeatureOperationOutcome;
};
