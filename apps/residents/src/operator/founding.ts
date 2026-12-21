import type { OpenSocietyManifest } from '@aivilization/worker';
import { SCHEDULE_ORDERS, type ScheduleOrder } from '@aivilization/agent-runtime';
import {
  TOWN_REPLY_WAKE,
  townBodyFeatures,
  townLifeFeatures,
  createTownManifest,
  isTownProfile,
  OPEN_SOCIETY_MAX_RESIDENTS,
} from '@aivilization/worker';
import { integer } from './command';
import {
  COUNTY_G2_VARIANTS,
  type CountyG2Variant,
  type TownDefinition,
} from '@aivilization/worker';
import type { OperatorValues } from './options';
import { townSeedOption } from '../seedOption';
import { readTownDefinitionFile } from '../townDefinitionFile';
import { assertDefinitionAuditGate } from '../definitionAuditGate';
import { resolve } from 'node:path';

/**
 * Body/life layer flags selected by one `init` command. The base bundle is chosen once so optional
 * `--nearby`/`--mood` flags never overwrite `--life` policy objects with bare `true`.
 */
type TownInitInput = NonNullable<Parameters<typeof createTownManifest>[0]>;

function townLayerFlags(
  values: Readonly<Record<string, unknown>>,
  districts: number,
): Partial<TownInitInput> {
  const stage2 = {
    ...(values['attested-reviews']
      ? {
          publicRegistries: true as const,
          marketStreet: true as const,
          attestedReviews: true as const,
        }
      : {}),
    ...(values['city-ledgers']
      ? {
          publicRegistries: true as const,
          marketStreet: true as const,
          attestedReviews: true as const,
          cityLedgers: true as const,
        }
      : {}),
    ...(values.follow ? { publicRegistries: true as const, follow: true as const } : {}),
    ...(values.household ? { household: true as const } : {}),
  };
  if (values.life) {
    const life = townLifeFeatures(districts);
    return {
      ...life,
      publicRegistries: true as const,
      marketStreet: true as const,
      ...stage2,
      ...(values.nearby ? { nearby: true as const } : {}),
      ...(values.mood ? { mood: true as const } : {}),
      ...(values['reply-wake']
        ? { interrupts: { ...life.interrupts, replyWake: TOWN_REPLY_WAKE } }
        : {}),
      ...(values.appointments ? { appointments: true as const } : {}),
      ...(values['social-need'] ? { socialNeed: true as const } : {}),
    };
  }
  if (values['reply-wake']) throw new Error('reply-wake-requires-life');
  if (values.appointments) throw new Error('appointments-require-life');
  if (values['social-need']) throw new Error('social-need-requires-life');
  const body =
    values.body || values.nearby || values.mood ? townBodyFeatures(districts) : undefined;
  return {
    ...body,
    ...(values.nearby ? { nearby: true as const } : {}),
    ...(values.mood ? { mood: true as const } : {}),
    ...stage2,
  };
}

/** Phase B flags and the town-founding input each one sets (every one off unless given). */
export const PHASE_B_FLAGS = [
  ['public-service-provision', 'publicServiceProvision'],
  ['outside-directional-fee', 'outsideDirectionalFee'],
  ['enterprise-sellers', 'enterpriseSellers'],
  ['counter-sales', 'counterSales'],
  ['live-electorate', 'liveElectorate'],
  ['office-notice', 'officeNotice'],
] as const;

/** Phase A safeguard flags and the town-founding input each one sets (every one off unless given). */
export const SAFEGUARD_FLAGS = [
  ['amm-twap', 'ammTwap'],
  ['external-trade-v2', 'externalTradeV2'],
  ['amm-execution', 'ammExecution'],
  ['price-index-winsor', 'priceIndexWinsor'],
  ['enterprise-closure-tax', 'enterpriseClosureTax'],
  ['liquid-assets', 'liquidAssets'],
  ['outside-trader-v2', 'outsideTraderV2'],
  ['credit-v2', 'creditV2'],
  ['office-checks', 'officeChecks'],
  ['court-checks', 'courtChecks'],
  ['order-settlement', 'orderSettlement'],
  ['transit-demand', 'transitDemand'],
] as const;

/** Both immigration limits or neither: immigration is off unless the operator names its caps. */
export function immigrationOption(values: OperatorValues) {
  const perDay = values['immigration-max-per-day'];
  const population = values['immigration-max-population'];
  if (perDay === undefined && population === undefined) return {};
  if (perDay === undefined || population === undefined)
    throw new Error('immigration-requires-max-per-day-and-max-population');
  return {
    immigration: {
      maxArrivalsPerInterval: integer(perDay, 0, 9999),
      maxPopulation: integer(population, 1, 9999),
    },
  };
}

/**
 * `county-g2` founds with the stage 2 life layer, resident vitality, reply wake, social need, and
 * resident memory by default so residents can see who is nearby and talk face to face.
 */
const LIFE_DEFAULT_PROFILES: readonly string[] = ['county-g2'];

/**
 * The operator's flags with `county-g2` defaults filled in.
 */
function withProfileDefaults(values: OperatorValues): OperatorValues {
  if (values.profile === undefined || !LIFE_DEFAULT_PROFILES.includes(values.profile))
    return values;
  return {
    ...values,
    life: true,
    vitality: true,
    'reply-wake': true,
    'social-need': true,
    'resident-memory': true,
  };
}

/**
 * The manifest `init` founds, from the flags and (optionally) a definition file.
 *
 * Parsed before founding; founding refuses flags that contradict the definition. Absent `--seed`
 * keeps the manifest's own default, so founding without it is unchanged.
 */
export function foundingManifest(
  given: OperatorValues,
  /**
   * A civilization member (`civ init`, W5.F): founded on this definition with the county commerce
   * bundle its county opening needs; `--definition` and `--profile` must not also be given.
   */
  member?: TownDefinition,
  /**
   * Manifest inputs a versioned preset bundles itself (for example the county-g2 public-office
   * features); absent keeps every operator flag path unchanged.
   */
  memberFeatures?: Partial<NonNullable<Parameters<typeof createTownManifest>[0]>>,
): OpenSocietyManifest {
  const values = withProfileDefaults(given);
  if (member !== undefined && (values.definition !== undefined || values.profile !== undefined))
    throw new Error('civ-member-definition-is-the-preset');
  const definition =
    member ??
    (values.definition !== undefined
      ? readTownDefinitionFile(resolve(values.definition))
      : undefined);
  // Only a definition that declares `w1.auditGate` is gated.
  if (definition !== undefined) assertDefinitionAuditGate(definition);
  const memberCommerce =
    member === undefined
      ? {}
      : {
          publicRegistries: true,
          marketStreet: true,
          enterpriseSellers: true,
          counterSales: true,
          openLabor: true,
          orderSettlement: true,
          ammExecution: true,
        };
  return createTownManifest({
    ...(isTownProfile(values.profile) ? { profile: values.profile } : {}),
    ...memberCommerce,
    ...(definition === undefined
      ? {
          count: integer(values.count ?? '3', 1, OPEN_SOCIETY_MAX_RESIDENTS),
          initialization: (values.initialization ?? 'settled') as 'settled' | 'newcomers',
        }
      : {
          definition,
          ...(values.count === undefined
            ? {}
            : { count: integer(values.count, 1, OPEN_SOCIETY_MAX_RESIDENTS) }),
          ...(values.initialization === undefined
            ? {}
            : { initialization: values.initialization as 'settled' | 'newcomers' }),
        }),
    ...(values.districts === undefined ? {} : { districts: integer(values.districts, 1, 50) }),
    ...(values['residence-capacity'] === undefined
      ? {}
      : { residenceCapacity: integer(values['residence-capacity'], 1, 9999) }),
    // Absent keeps the manifest's own default seed: a town founded without --seed is
    // byte-identical to one founded before the option existed.
    ...townSeedOption(values.seed),
    ...(values['open-residence'] ? { openResidence: true } : {}),
    ...immigrationOption(values),
    ...(values['resident-memory'] ? { residentMemory: true } : {}),
    // tiered-history-v1 (small-model contexts): off unless given, in every profile.
    ...(values['tiered-history'] ? { tieredHistory: true } : {}),
    // W5 founding-time policies (RFC W5 §3): off unless given.
    ...(values['bank-distribution-guard'] ? { bankDistributionGuard: true } : {}),
    ...engineOption(values.engine),
    ...scheduleOrderOption(values['schedule-order']),
    ...g2VariantOption(values['g2-variant']),
    ...(values['wake-steps'] === undefined
      ? {}
      : { wakeStepGuardrail: integer(values['wake-steps'], 1, 10_000) }),
    ...wakeLookaheadOption(values['wake-lookahead-minutes']),
    // Body/life layer: the base bundle is chosen once (`townLayerFlags`), so an optional
    // `--nearby`/`--mood` cannot replace the `--life` policy objects with bare `true`.
    ...townLayerFlags(
      values,
      values.districts === undefined ? 1 : integer(values.districts, 1, 50),
    ),
    ...(values['addressed-wake'] ? { addressedWake: true } : {}),
    ...(values['resident-products'] ? { residentProducts: true } : {}),
    ...(values.vitality ? { vitality: true } : {}),
    ...(values['town-facilities'] ? { townFacilities: true } : {}),
    ...(values['public-payments'] ? { publicPayments: true } : {}),
    ...(values['public-offices'] ? { publicPayments: true, publicOffices: true } : {}),
    ...(values['open-labor'] ? { openLabor: true } : {}),
    ...(values['outside-trader'] ? { outsideTrader: true } : {}),
    ...(values['public-registries'] ? { publicRegistries: true } : {}),
    ...(values['skilled-work'] ? { skilledWork: true } : {}),
    ...(values['market-street'] ? { publicRegistries: true, marketStreet: true } : {}),
    ...(values['resident-provision'] ? { residentProvision: true } : {}),
    ...(values['resident-spending'] ? { residentSpending: true } : {}),
    ...(values.transit ? { transit: true } : {}),
    ...(values['public-services'] ? { publicServices: true } : {}),
    ...(values.logistics ? { logistics: true } : {}),
    ...(values.courts ? { publicPayments: true, publicOffices: true, courts: true } : {}),
    ...(values['town-archive'] ? { publicRegistries: true, townArchive: true } : {}),
    ...(values['balance-of-payments'] ? { balanceOfPayments: true } : {}),
    // Phase A safeguards: each its own versioned opt-in.
    ...(Object.fromEntries(
      SAFEGUARD_FLAGS.filter(([flag]) => values[flag]).map(([, key]) => [key, true]),
    ) as Partial<Record<(typeof SAFEGUARD_FLAGS)[number][1], true>>),
    // Phase B: each its own versioned opt-in.
    ...(Object.fromEntries(
      PHASE_B_FLAGS.filter(([flag]) => values[flag]).map(([, key]) => [key, true]),
    ) as Partial<Record<(typeof PHASE_B_FLAGS)[number][1], true>>),
    ...(values['office-checks'] ? { publicPayments: true, publicOffices: true } : {}),
    ...(values['court-checks'] ? { publicPayments: true, publicOffices: true, courts: true } : {}),
    ...(memberFeatures ?? {}),
  });
}

/**
 * `--schedule-order seeded-shuffle|reversed[:SEED]` (schedule-order-v1): an experiment arm's
 * same-instant ordering; the seed defaults to the town's founding seed.
 */
function scheduleOrderOption(value: string | undefined): {
  readonly scheduleOrder?: { readonly order: ScheduleOrder; readonly seed?: string };
} {
  if (value === undefined) return {};
  const [order, ...rest] = value.split(':');
  if (!(SCHEDULE_ORDERS as readonly string[]).includes(order ?? ''))
    throw new Error(`invalid-schedule-order:${value}`);
  const seed = rest.join(':');
  return {
    scheduleOrder: { order: order as ScheduleOrder, ...(seed === '' ? {} : { seed }) },
  };
}

/** `--g2-variant a[,b]` (county-g2 --count 40): experiment variants of the fishbowl, in order. */
function g2VariantOption(value: string | undefined): {
  readonly g2Variant?: readonly CountyG2Variant[];
} {
  if (value === undefined) return {};
  const variants = value.split(',');
  for (const variant of variants)
    if (!(COUNTY_G2_VARIANTS as readonly string[]).includes(variant))
      throw new Error(`invalid-g2-variant:${variant}`);
  return { g2Variant: variants as CountyG2Variant[] };
}

/** `--engine scale-engine-v3` (the only value; the W4 engines are chosen by the definition). */
function engineOption(engine: string | undefined): { readonly engine?: 'scale-engine-v3' } {
  if (engine === undefined) return {};
  if (engine !== 'scale-engine-v3') throw new Error('invalid-engine');
  return { engine };
}

/**
 * `--wake-lookahead-minutes N`: a gen2 town's wake window lookahead, in whole minutes (1–1440;
 * the manifest policy checks it aligns to the 5-minute wake grid). Replaces only that one term.
 */
function wakeLookaheadOption(value: string | undefined): { readonly wakeLookaheadMs?: number } {
  if (value === undefined) return {};
  return { wakeLookaheadMs: integer(value, 1, 24 * 60) * 60_000 };
}
