/**
 * The operations between towns, every one reached only through `feature.invoke`, listed per the
 * town's manifest. A leaf module (types and data only), so the shared entry (`featureCommandTool.ts`)
 * lists them without importing any handler.
 */
import type { FeatureOperation } from '../featureCommandTool';
import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';

/** Buying at the counters of the towns next door. */
export const TRADE_OPERATION_KEYS = {
  'counter.order': 'inter-town-trade-v2',
} as const satisfies Readonly<Record<string, string>>;
export type TradeOperationName = keyof typeof TRADE_OPERATION_KEYS;

/** Going to another town, moving there, and paying there what was left open. */
export const MIGRATION_OPERATION_KEYS = {
  'bus.ride': 'inter-town-migration-v1',
  'migrate.depart': 'inter-town-migration-v1',
  'affair.pay': 'inter-town-migration-v1',
  'affair.answer': 'inter-town-migration-v1',
} as const satisfies Readonly<Record<string, string>>;
export type MigrationOperationName = keyof typeof MIGRATION_OPERATION_KEYS;

export type InterTownOperationName = TradeOperationName | MigrationOperationName;

/** One line per operation: what it does, then its payload as a resident writes it. */
const HELP: Readonly<Record<InterTownOperationName, readonly [string, string]>> = {
  'counter.order': [
    'Order goods from a counter in another town: the price goes with the order, the freight to the carrier; what the counter cannot serve is refunded.',
    '{"counterId": text, "quantity": integer, "asEnterpriseId"?: text}',
  ],
  'bus.ride': [
    'Get on the bus to another town, or home from one, at the passenger station; without cashCents all your cash goes with you.',
    '{"toTown": text, "cashCents"?: integer}',
  ],
  'migrate.depart': [
    'Move to another town for good from the passenger station, with all you have; what you owe here stands.',
    '{"toTown": text, "withChildren"?: boolean}',
  ],
  'affair.answer': [
    'Answer an offer, or what was promised, in another town; what is to be paid at once goes along.',
    '{"townId": text, "affairId": text, "answer": text, "dueAt"?: time}',
  ],
  'affair.pay': ['Send the money for a debt of yours in another town.', '{"affairId": text}'],
};

export const TRADE_OPERATION_NAMES = Object.keys(TRADE_OPERATION_KEYS) as TradeOperationName[];
export const MIGRATION_OPERATION_NAMES = Object.keys(
  MIGRATION_OPERATION_KEYS,
) as MigrationOperationName[];
/** Every operation between towns. */
export const INTER_TOWN_OPERATION_NAMES: readonly InterTownOperationName[] = [
  ...TRADE_OPERATION_NAMES,
  ...MIGRATION_OPERATION_NAMES,
];

/** The key that enables a W5 operation, or `undefined` for a name no block owns. */
export function interTownOperationFeature(name: string): string | undefined {
  return (
    (TRADE_OPERATION_KEYS as Readonly<Record<string, string>>)[name] ??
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
