/**
 * Pins of the v0 town's content tables (town-definition refactor, step 0 guard rails).
 *
 * HOW TO UPDATE THESE PINS. A pin moves only when a table's bytes move. The refactor
 * (specs/TOWN_DEFINITION_REFACTOR.md) must leave every v0 value unchanged, so:
 * - A step may update a pin here only when it ADDS a field or a new export without changing any
 *   existing value, and its commit message must say which pin moved and why.
 * - A new value export needs a new pin (the completeness test below fails until it has one).
 * - An export that moves out of content to the package that owns it takes its pin along, with the
 *   same value, into that package's tests.
 * - Changing an existing value is not a refactor: it is a new town definition, never an edit of v0.
 * To see the new digest, run this file; the failing `toEqual` diff shows the actual values.
 */
import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import * as content from './index';

/**
 * sha256 of a canonical JSON form: object keys sorted by code unit, arrays in order. Anything
 * JSON would silently drop or alter (undefined, functions, non-finite numbers, Sets, Maps) throws,
 * so a pin can never pass by losing data.
 */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw Error(`non-finite number ${value}`);
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  throw Error(`not plain JSON data: ${typeof value}`);
}
const pin = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex');
/** A string export (a version or a name) is pinned as itself, so the pin reads as what it is. */
const pinOf = (value: unknown) => (typeof value === 'string' ? value : pin(value));

/**
 * Every value export of `@aivilization/content`, by export name: the goods and recipes, the job
 * ladder and occupations, the 7-place map, the district grid, every `aivilization*Defaults` table
 * and every `*_POLICY_VERSION` constant in scenarios.ts, the activity and city-app tables.
 * Tables are pinned by digest, strings by value.
 */
const TABLES: Record<string, string> = {
  // commodities.ts: goods and recipes
  commodities: 'bbef75f861db86a9221416b3aa6474b7fb2e245b046a9269add10674c8984943',
  productionRecipes: 'c62b79bf50a5a22314e19fef838151d1ee0266e5e0cab1c73b032b46a9f30c83',
  // step 4: the goods' effects (satiety, price category, consumption, marketed) added; no value changed
  V0_GOODS: '2e9e82e3ad36fde32efa61b3115a2de7a0664bee79f947b11c758d2e9d06fb11',
  // jobs.ts: the 6-tier job ladder and occupations
  jobTiers: '1aafd72b85b487ef75a1ab19db534451ab218a9a29bcb290e25aeb5dbeb969db',
  occupations: 'be7b98cc3cc7b7cc9da304f2ac92805b049f313e97c8d6c522cd3d80c7a630d1',
  // step 2: the frozen v0 occupation catalog built from the two tables above (new export)
  V0_OCCUPATIONS: 'be94a706435942c69feaad26004213257d4af9af78132aa2a065fbcf01c7fb4b',
  // step 5: the frozen v0 town definition composed from the tables here (new export)
  TOWN_DEFINITION_V0: 'cd037eadc2254d3dcca157e931df3af438f443974e2abcd8672090d635a09478',
  // locations.ts and townDistricts.ts: the 7-place map and the district grid
  townLocations: '94a3adcb7fcbeca2994e283c7b267491884ab21107c00f6f5500b95a69777c0f',
  TOWN_DISTRICTS_POLICY: '37c9fa73ace17133fbd00a88258918f0d3cca21ac3dffe61c24d5b1b96e798ef',
  // scenarios.ts: every aivilization*Defaults table (28) and the other scenario tables
  aivilizationCollectiveActionPolicyDefaults:
    '9f40e9c3eaaf4952933e9156da2a67515386c3d79537bd2514e571349866cd35',
  aivilizationCreditPolicyDefaults:
    '55b78e012787a9a227fdc4a8089825d772d8a09faf97917f18edd04e0104f501',
  aivilizationEducationPolicyDefaults:
    '850c8d1b75c56461b3b97296cc48e098b1e4c348df56a98c823b7fbb9ff4303d',
  aivilizationEducationSystemPolicyDefaults:
    '5480d285051a529f0228339390f73e6de33b52c7a919bd8ac24812da838b415c',
  aivilizationExternalTradePolicyDefaults:
    'f4251c71cb7452d13403e7708a8073b76c76b4a8c7abe85d17c1ca2b73ad4623',
  aivilizationHealthcarePolicyDefaults:
    'e9bc551c957249d09439ee84bbdf15504cbcef45b2553726c85988dd06a064c8',
  aivilizationHousingConstructionPolicyDefaults:
    '1cd4df00f6f1c5dd2fa2a28ad6ed506158fad7a8a03581e9ae6413a9ec2d20b2',
  aivilizationJobApplicationPolicyDefaults:
    'a7bdaf358b4e617cbe53daee885a6f1cc59e5b02ae03d18bf315190ef775ed99',
  aivilizationLifestylePolicyDefaults:
    '4ac8a9ff88fd8b59b17eeef88c5aeb7d666bd3443f340728ae447cadc5928ec9',
  aivilizationOutMigrationPolicyDefaults:
    'a0321e38c562555312870ae49e334dedba0a64cab3d9c1868bc4b45e9264a68a',
  aivilizationProductionPolicyDefaults:
    '0735f38179bec64d2b37f4f23e40b4a002cdb4745300372565e8d24944cb2434',
  aivilizationRenewableResourcePolicyDefaults:
    '96b959d739f909dbff3470ae7e57d8c7f3c02d41dda7a02eac812dc494d16691',
  aivilizationResidentialAssignmentPolicyDefaults:
    '46e8ba6aa50d6aa5ce686004d85c362c33b2682034dff17b230a8368b240d980',
  aivilizationScenarioDefaults: 'dda22d082f1162086ce3c8e507b98387b3f4d33208c497cf774513f45c003740',
  aivilizationSocialMattersPolicyDefaults:
    '4613af39609b4e3491b71d9b30a20a0237b2281f56d8aee860c8544f1c2d48d1',
  aivilizationSurvivalTimePolicyDefaults:
    '4cfad36e0d39abc73dacb60e01147239a1463f93add24dd41f6d23f5f3e1cb71',
  aivilizationTaxPolicyDefaults: '91000aebb2dc90dec7ca777c100a057f3ea55fc354d5da8c0e7e8e90770a573b',
  aivilizationTownBulletinPolicyDefaults:
    '04d9e242c54d808f2f1bad336307805aa65c0961b6c13a78ab0c2d716e8a7b54',
  aivilizationTownCalendarPolicyDefaults:
    'f1674bc4b5c1ed1692f67bbb96dd4778556fa59ae7750e17ae23fa722378a023',
  aivilizationTownConditionsPolicyDefaults:
    'c5b6fc6b6a645f2d62fc16ebd68058d407b42e0fc51f0a84e43db88d3668be1f',
  aivilizationTownConflictPolicyDefaults:
    '1d66c1786d93d0df7dd7806b74f380e3ed79e202d98654a3375c15f18c19d2a5',
  aivilizationTownDiscoursePolicyDefaults:
    '0ccd6c34628e81e1e1ece9e6ea8ab433211d3df57b8899c4f37c91e86cf2db84',
  aivilizationTownGovernancePolicyDefaults:
    '9fd5acb457bada9ea98f57e47c2aa95c8af51eb08376d67790593c3dc93afc09',
  aivilizationTownLifecyclePolicyDefaults:
    'b782ae1dab842180c0825b5b1f5224038f69a4823395e518c2fde44e20b1d531',
  aivilizationTownServiceQualityPolicyDefaults:
    '1d389a62c41954ed1b6fa4231c3ea5129e1dfb1516bda962de0e4ebbfcb2b077',
  aivilizationTownWeatherPolicyDefaults:
    '17f8738480a509dc40e6a2d79d716f182dc273600d998ebc2a44ed67f9c0adf2',
  aivilizationTownWellbeingPolicyDefaults:
    '8b91e6b5900a1a48227772db70dc51ebfc9541efcc3b20ffc341fd540932ecff',
  aivilizationWagePolicyDefaults:
    'ab046842c6e64173d70bdc65232c2a7df53601b2473c70bf0fa80eb8abd38392',
  aivilizationResidentialPhysiologyCaps:
    '0e25588c01cfdef0b5e9c3288650b5776c8cb8653f659c18ed043a618d0f5276',
  aivilizationAblationScenarioPreset:
    'f8c8f26e45913a8be5a38713cd695f956d77bb283574faee42e9cb566001e7f6',
  // scenarios.ts: every *_POLICY_VERSION constant
  COLLECTIVE_ACTION_POLICY_VERSION: 'collective-action-v1',
  CREDIT_POLICY_VERSION: 'credit-v1',
  EDUCATION_SYSTEM_POLICY_VERSION: 'education-system-v4',
  EXTERNAL_TRADE_POLICY_VERSION: 'external-trade-v1',
  LAND_VALUE_POLICY_VERSION: 'land-value-v1',
  LIFESTYLE_POLICY_VERSION: 'lifestyle-v1',
  RESIDENTIAL_ASSIGNMENT_POLICY_VERSION: 'residential-assignment-v1',
  RESIDENTIAL_UPKEEP_POLICY_VERSION: 'residential-upkeep-v2',
  SOCIAL_MATTERS_POLICY_VERSION: 'social-matters-v1',
  TAX_POLICY_VERSION: 'tax-regime-v2',
  TOWN_BULLETIN_POLICY_VERSION: 'town-bulletin-v1',
  TOWN_CALENDAR_POLICY_VERSION: 'town-calendar-v1',
  TOWN_CONDITIONS_POLICY_VERSION: 'town-conditions-v1',
  TOWN_CONFLICT_POLICY_VERSION: 'town-conflict-v2',
  TOWN_CONSTRUCTION_POLICY_VERSION: 'town-construction-v1',
  TOWN_DISCOURSE_POLICY_VERSION: 'town-discourse-v1',
  TOWN_GOVERNANCE_POLICY_VERSION: 'town-governance-v1',
  TOWN_LIFECYCLE_POLICY_VERSION: 'town-lifecycle-v2',
  TOWN_MIGRATION_POLICY_VERSION: 'town-migration-v3',
  TOWN_SERVICE_QUALITY_POLICY_VERSION: 'town-service-quality-v1',
  TOWN_WEATHER_POLICY_VERSION: 'town-weather-v2',
  TOWN_WELLBEING_POLICY_VERSION: 'town-wellbeing-v2',
  // activities.ts, cityApps.ts, residentInitialization.ts
  activities: '88ce08d7750092bc4c8b5a280df32cd64767225ee329bfef4c57d8d6dd7e5e73',
  CITY_APPS: 'ad77a960fd197fe5d7b6ff2075615ca2b1950f00dc20642bf55a2d95cddc0c09',
  CITY_APPS_VERSION: 'city-apps-v1',
  CITY_DIRECTORY_SPACE: 'city-directory',
  CITY_SERVICES_AUTHOR: 'city-services',
  RESIDENT_INITIALIZATION_VERSION: 'resident-initialization-v2',
};

/**
 * Generator outputs a v0 founding reads, at the arguments founding uses (one district; three
 * districts, the shape `--districts 3` and transit use). The founding goldens in the worker cover
 * them end to end; these catch a change at its source.
 */
const DERIVED: Record<string, string> = {
  townDistrict1: 'b2d1603b665a06a2c6152e5201a368514316068882802123896edc73addb92e8',
  townDistrict2: '6ddf52dbde82bbd582c4bea7fbe26d7cc5705bbcd903fce521db0c7a987424b3',
  locations1: '94a3adcb7fcbeca2994e283c7b267491884ab21107c00f6f5500b95a69777c0f',
  locations3: 'b8b07c32041312642f50adc8fcdf34c106bdfae2b54ea51d99ae985806c26f60',
  locations3Capacity12: 'f1f2c78541808e6b1674f4752384daf1bcda3986ccec28d4a5b2d116eeaaad78',
  transitStops3: '494f7e5319fdeb14a16b04cae5be39eb33953b017337d63850d599303a6ef190',
  allocateSettled2: '41decdb631382d8c5461679407ba1dd6535dd8c87e50d1eacecf81249a6532da',
  allocateNewcomers90: '2347b30102b3f95e3625d6c88c8bfb949f2c65fcc0f1f20e29f4422167a8c89e',
  marketPoolSeeds: '1692d1c0aff1c772e195596f50eae319650fa5a96c9acfb7d9eddcfa12ae1220',
};

describe('v0 content tables are byte-stable', () => {
  const exported = Object.fromEntries(
    Object.entries(content).filter(([, value]) => typeof value !== 'function'),
  );

  test('every value export has a pin', () => {
    expect(Object.keys(exported).sort()).toEqual(Object.keys(TABLES).sort());
  });

  test('table digests', () => {
    expect(
      Object.fromEntries(
        Object.keys(exported)
          .sort()
          .map((k) => [k, pinOf(exported[k])]),
      ),
    ).toEqual(TABLES);
  });

  test('founding generator outputs', () => {
    expect({
      townDistrict1: pin(content.townDistrict(1)),
      townDistrict2: pin(content.townDistrict(2)),
      locations1: pin(content.createTownDistrictLocations(1)),
      locations3: pin(content.createTownDistrictLocations(3)),
      locations3Capacity12: pin(content.createTownDistrictLocations(3, 12)),
      transitStops3: pin(content.townTransitStops(3)),
      allocateSettled2: pin(content.allocateTownDistrictResidents(2, 'settled')),
      allocateNewcomers90: pin(content.allocateTownDistrictResidents(90, 'newcomers')),
      marketPoolSeeds: pin(
        content.createCommodityMarketPoolSeeds({ commodityReserve: 100, currencyReserve: 1_000 }),
      ),
    }).toEqual(DERIVED);
  });
});
