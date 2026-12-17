/**
 * Generation-2 (`county-g2`) enabled-feature wiring gate.
 *
 * Every feature switch enabled in any `county-g2` band manifest (40, 150, 300) must either:
 *   1. Be backed by concrete, verified production wiring in `WIRED_GEN2_FEATURES` (a live runtime
 *      cadence, a generation-2 affordance menu line in `affordances/providers.ts`, a generation-2
 *      tool in `residentAgentToolsG2.ts`, or an active runtime/world/brief hook — NEVER a
 *      `scenario.ts` fixture or the `feature.invoke` command tree); OR
 *   2. Be explicitly registered in `KNOWN_GEN2_WIRING_GAPS` with its owning line and an automated
 *      `repairedChecks` signal so CI forces graduating it as soon as it is wired (or turned off).
 *
 * Any newly enabled `county-g2` switch that is neither wired nor registered fails CI. Any gap
 * whose feature is turned off or becomes wired fails CI until the table is updated.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  countyTownG2DefinitionFor,
  type CountyG2Size,
} from '@aivilization/content/countyTown2024G2';
import { enabledG2FeaturesOf } from './g2FeatureSelection';
import { enabledIndustryFeaturesOfDefinition } from './industryFeatureSelection';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { enabledW1FeaturesOfDefinition } from './w1FeatureSelection';
import { enabledW2aFeaturesOfDefinition } from './w2aFeatureSelection';
import { enabledW2bFeaturesOfDefinition } from './w2bFeatureSelection';
import { enabledW3FeaturesOfDefinition } from './w3FeatureSelection';
import { enabledW4FeaturesOfDefinition } from './w4FeatureSelection';

export type FeatureWave =
  | 'w1'
  | 'w2a'
  | 'w2b'
  | 'w3'
  | 'w4'
  | 'w5'
  | 'g2'
  | 'social-lab'
  | 'industry';
export type WiringKind = 'cadence' | 'g2-menu' | 'g2-tool' | 'runtime-hook';
export type GapOwnerLine = 'public-finance' | 'economy' | 'harness';

export type WiringEvidence = {
  readonly kind: WiringKind;
  /** Repo-relative path to a production file (fixtures and `feature.invoke` trees are forbidden). */
  readonly file: string;
  /** Pattern that must match in `file`, proving the mechanism is actually invoked/exposed there. */
  readonly pattern: RegExp;
  /** Human-readable description of what this call site wires. */
  readonly note: string;
};

export type WiredGen2Feature = {
  readonly feature: string;
  readonly wave: FeatureWave;
  readonly summary: string;
  readonly evidence: readonly WiringEvidence[];
};

export type RepairedSignal = {
  readonly file: string;
  readonly pattern: RegExp;
  readonly description: string;
};

export type KnownGen2WiringGap = {
  readonly feature: string;
  readonly wave: FeatureWave;
  readonly ownerLine: GapOwnerLine;
  readonly auditRef: string;
  readonly summary: string;
  /** If any signal matches production code, this gap has been wired and must be graduated! */
  readonly repairedChecks: readonly RepairedSignal[];
};

const COUNTY_G2_BANDS: readonly CountyG2Size[] = [40, 150, 300];

/** Paths that NEVER count as generation-2 production wiring (fixtures, tests, `feature.invoke` trees). */
const FORBIDDEN_EVIDENCE_PATH =
  /(?:scenario|fixture|goldenTown|\.test\.ts$|featureCommandTool\.ts$|featureOperations\.ts$|w2bFeatureOperations\.ts$|w3OperationCatalog\.ts$|w3PropertyOperations\.ts$|w3CityOperations\.ts$|Operations\.ts$|featureRegistry\.ts$|FeatureSelection\.ts$)/iu;

const ALLOWED_CADENCE_FILES = new Set([
  'apps/worker/src/openSociety/runtime.ts',
  'apps/worker/src/openSociety/w3Cadences.ts',
  'apps/worker/src/openSociety/property/cadences.ts',
  'apps/worker/src/openSociety/city/cadences.ts',
  'apps/worker/src/openSociety/institutions/cadences.ts',
  'apps/worker/src/openSociety/fiscal/cadences.ts',
  'apps/worker/src/openSociety/agreements/agreementCadence.ts',
  'apps/worker/src/openSociety/passersBy.ts',
  'apps/worker/src/openSociety/cadences/registry.ts',
]);

const ALLOWED_G2_MENU_FILES = new Set([
  'apps/worker/src/openSociety/affordances/providers.ts',
  'apps/worker/src/openSociety/affordances/industryFactoryProviders.ts',
  'apps/worker/src/openSociety/affordances/commonsProviders.ts',
  'apps/worker/src/openSociety/affordances/marketDayProviders.ts',
  'apps/worker/src/openSociety/affordances/townRulesProviders.ts',
  'apps/worker/src/openSociety/affordances/outworkProviders.ts',
  'apps/worker/src/openSociety/affordances/w3PropertyProviders.ts',
  'apps/worker/src/openSociety/affordances/w3InstitutionProviders.ts',
  'apps/worker/src/openSociety/affordances/w3CommerceProviders.ts',
  'apps/worker/src/openSociety/affordances/w3KnowledgeAndFranchiseProviders.ts',
  'apps/worker/src/openSociety/affordances/fiscalProviders.ts',
  'apps/worker/src/openSociety/affordances/demandCallProviders.ts',
  'apps/worker/src/openSociety/affordances/affordances.ts',
  'apps/worker/src/openSociety/affordances/affordanceTools.ts',
  'apps/worker/src/openSociety/affordances/servicesProviders.ts',
  'apps/worker/src/openSociety/affordances/leisureProviders.ts',
  'apps/worker/src/openSociety/affordances/onlineTradeProviders.ts',
  'apps/worker/src/openSociety/affordances/renqingProviders.ts',
]);

const ALLOWED_G2_TOOL_FILES = new Set(['apps/residents/src/residentAgentToolsG2.ts']);

const PROVIDERS_FILE = 'apps/worker/src/openSociety/affordances/providers.ts';
const COMMONS_PROVIDERS_FILE = 'apps/worker/src/openSociety/affordances/commonsProviders.ts';
const W3_COMMERCE_PROVIDERS_FILE = 'apps/worker/src/openSociety/affordances/w3CommerceProviders.ts';
const W3_KNOWLEDGE_PROVIDERS_FILE =
  'apps/worker/src/openSociety/affordances/w3KnowledgeAndFranchiseProviders.ts';
const RUNTIME_FILE = 'apps/worker/src/openSociety/runtime.ts';
const G2_TOOLS_FILE = 'apps/residents/src/residentAgentToolsG2.ts';
const DOSSIER_FILE = 'apps/residents/src/brainInput/dossier.ts';
const PROPERTY_CADENCES_FILE = 'apps/worker/src/openSociety/property/cadences.ts';

/**
 * Every `county-g2` enabled feature switch that is genuinely wired into generation-2 runtime
 * cadences, generation-2 menus/tools, or active runtime/world/brief hooks.
 */
export const WIRED_GEN2_FEATURES: readonly WiredGen2Feature[] = [
  // ---- W1 ----
  {
    feature: 'land-tenure-v1',
    wave: 'w1',
    summary: 'Opening home titles, town land rent collection, and residence-permit move gating.',
    evidence: [
      {
        kind: 'cadence',
        file: RUNTIME_FILE,
        pattern: /this\.settlePublicRent\(\)/u,
        note: 'Collects town land rent on time advance',
      },
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /name:\s*'world\.choose_residence'/u,
        note: 'Housing provider exposes moving into titled/rented homes',
      },
    ],
  },
  {
    feature: 'enterprise-pnl-v1',
    wave: 'w1',
    summary: 'W1 definition transfer schedule executes enterprise transfers during time advance.',
    evidence: [
      {
        kind: 'cadence',
        file: RUNTIME_FILE,
        pattern: /this\.w1TransferEffects\(/u,
        note: 'Runtime settles definition transfer schedules on advanceTime',
      },
    ],
  },
  {
    feature: 'household-ledger-v1',
    wave: 'w1',
    summary: 'W1 definition transfer schedule executes household transfers during time advance.',
    evidence: [
      {
        kind: 'cadence',
        file: RUNTIME_FILE,
        pattern: /planDefinitionTransferEvents\(/u,
        note: 'Runtime settles definition household transfer schedules on advanceTime',
      },
    ],
  },
  {
    feature: 'online-trade-v1',
    wave: 'g2',
    summary:
      'Online shopping, online selling and parcel stations: menus in 网购/职场/此地 call world.online_trade; daily online sales settle through the runtime cadence.',
    evidence: [
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/onlineTradeProviders.ts',
        pattern: /name: 'world\.online_trade'/u,
        note: 'onlineTradeProviders exposes online buy/sell/orders, station setup and courier jobs',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/runtime.ts',
        pattern: /this\.settleOnlineSales\(\)/u,
        note: 'runtime settles outside online sales at their daily boundary',
      },
    ],
  },
  {
    feature: 'outside-port-v3',
    wave: 'w1',
    summary:
      'world.import/world.export and the 外地 menu settle through the port handler with landed prices, markup/discount, freight and daily depth.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/handlers/externalTrade.ts',
        pattern: /handleAgentTradePortCommand\(/u,
        note: 'externalTrade.ts routes gen2 world.import/world.export through outside-port-v3',
      },
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /outsidePortV3Affordances\(/u,
        note: 'providers.ts 外地 menu quotes port-v3 landed prices and remaining daily depth',
      },
    ],
  },

  // ---- W2a ----
  {
    feature: 'charter-kernel-v1',
    wave: 'w2a',
    summary:
      'Committed charter grant suspension enforced on enterprise management handlers and 组织 menus.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/handlers/enterprise.ts',
        pattern: /charterSuspendsActor\(/u,
        note: 'World enterprise management handlers enforce committed charter suspension',
      },
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /charterSuspendsActor\(/u,
        note: '组织 menu filters suspended enterprise management using the same charter check',
      },
    ],
  },
  {
    feature: 'scoped-visibility-v1',
    wave: 'w2b',
    summary: 'Public boards: residents post and read in the town square app (广场).',
    evidence: [
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /name: 'files\.create'/u,
        note: '广场 menu posts to a public board and reads its newest posts (files.index)',
      },
    ],
  },
  {
    feature: 'encounter-recall-v1',
    wave: 'w2b',
    summary: 'The people met lately (and where) are read into the gen2 dossier.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: DOSSIER_FILE,
        pattern: /encounterRecall/u,
        note: 'dossier.ts renders self.encounterRecall as 近来碰见过',
      },
    ],
  },
  {
    feature: 'life-course-v2',
    wave: 'w2a',
    summary:
      'Life-course age checkpoints, retirement pensions, birth completion, infant no-wake, and minor legal capacity.',
    evidence: [
      {
        kind: 'cadence',
        file: RUNTIME_FILE,
        pattern: /this\.settleLifeCourse\(\)/u,
        note: 'Runtime runs life-course age stage, retirement, and birth settlement',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/lifeCourseV2/legalCapacity.ts',
        pattern: /export function capacityRefusal\(/u,
        note: 'World-level legal capacity check gates minors and infants',
      },
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/affordances.ts',
        pattern: /capacityRefusal\(/u,
        note: 'Affordance menus filter restricted actions by legalCapacity',
      },
    ],
  },
  {
    feature: 'interrupt-filter-v1',
    wave: 'w2a',
    summary: 'Sleep-integrity interrupt filtering applied during attention/message delivery.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/interrupts/interruptDelivery.ts',
        pattern: /policy\.interrupts\.interruptFilter/u,
        note: 'Interrupt delivery consults the town interrupt filter policy',
      },
    ],
  },

  // ---- W2a ----
  {
    feature: 'built-stock-v1',
    wave: 'w2a',
    summary:
      'Building construction (`build.start`/`build.complete`) and move-in wired into gen2 组织 menus (`w3PropertyProviders.ts`).',
    evidence: [
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/w3PropertyProviders.ts',
        pattern: /feature\('build\.(?:start|complete)'/u,
        note: 'w3PropertyProviders exposes build.start and build.complete in gen2 组织 menu',
      },
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /w3LandAndBuildProvider/u,
        note: 'providers.ts mounts w3LandAndBuildProvider',
      },
    ],
  },
  {
    feature: 'town-rules-v1',
    wave: 'g2',
    summary:
      'Generic town rules: definition entries (kind, bounds, changeBy) + one `set-town-rule` public action through the ordinary proposal/office-act path; feature code reads current values.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/residentPublicGovernance.ts',
        pattern: /decideTownRuleAction\(/,
        note: 'residentPublicGovernance validates set-town-rule actions against the definition rules',
      },
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/townRulesProviders.ts',
        pattern: /set-town-rule/,
        note: 'townRulesProviders exposes generic town-rule changes in the 政务 menu',
      },
    ],
  },
  {
    feature: 'market-calendar-v1',
    wave: 'g2',
    summary:
      'Lunar calendar, market days, temporary stalls and festival demand: status/menu lines, stall fee into the treasury, outside buyers on market days and around festivals, observation crowd fields.',
    evidence: [
      {
        kind: 'cadence',
        file: 'apps/worker/src/openSociety/passersBy.ts',
        pattern: /marketCalendar/,
        note: 'passersByEffects serves market-day buyers and festival-window shoppers at scheduled town times',
      },
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/marketDayProviders.ts',
        pattern: /feature\('market\.stall'/,
        note: 'marketDayProviders exposes market.stall in the place menu on market days',
      },
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /marketDayProvider/,
        note: 'providers.ts mounts marketDayProvider',
      },
    ],
  },
  {
    feature: 'visitors-v1',
    wave: 'w2a',
    summary:
      'Seasonal visitors schedule feeds into meal-time passers-by runtime cadence (`passersBy.ts`).',
    evidence: [
      {
        kind: 'cadence',
        file: 'apps/worker/src/openSociety/passersBy.ts',
        pattern: /outsiderFlowVisits\(/u,
        note: 'passersByEffects serves staying visitors at scheduled meals through the unified outside flow',
      },
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/outsiderFlow.ts',
        pattern: /definition\?\.w2\?\.visitors/u,
        note: 'outsiderFlow folds w2.visitors into the scheduled outside visits',
      },
      {
        kind: 'cadence',
        file: RUNTIME_FILE,
        pattern: /passersByEffects\(/u,
        note: 'Runtime invokes passersByEffects on cadence boundaries',
      },
    ],
  },

  // ---- W2b ----
  {
    feature: 'public-statistics-v1',
    wave: 'w2b',
    summary: 'Monthly macro statistics published via live W3 city cadence.',
    evidence: [
      {
        kind: 'cadence',
        file: 'apps/worker/src/openSociety/city/cadences.ts',
        pattern: /publishStatistics\(/u,
        note: 'statistics-month-end publishes monthly macro statistics',
      },
    ],
  },
  {
    feature: 'hazard-physics-v1',
    wave: 'w2b',
    summary: 'Daily building fire hazard settled at midnight via live W3 block II cadence.',
    evidence: [
      {
        kind: 'cadence',
        file: PROPERTY_CADENCES_FILE,
        pattern: /settleBuildingHazardWindow\(/u,
        note: 'hazard-day-end settles daily building fire hazard',
      },
    ],
  },
  {
    feature: 'contact-book-v1',
    wave: 'w2b',
    summary: 'Face-to-face contact exchange in place menus; private messages check contact book.',
    evidence: [
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /feature\('contacts\.exchange'/u,
        note: 'Contacts provider offers face-to-face contact exchange',
      },
    ],
  },
  {
    feature: 'introductions-v1',
    wave: 'w2b',
    summary: 'Mutual introductions proposed and accepted via place menus.',
    evidence: [
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /feature\('introduction\.propose'/u,
        note: 'Contacts provider offers proposing introductions',
      },
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /feature\('introduction\.accept'/u,
        note: 'Contacts provider offers accepting introductions',
      },
    ],
  },
  {
    feature: 'place-notices-v1',
    wave: 'w2b',
    summary: 'Posting notices with contact info and taking contacts from notices in place menus.',
    evidence: [
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /feature\('notice\.post'/u,
        note: 'Notices provider offers posting place notices',
      },
    ],
  },

  // ---- W3 ----
  {
    feature: 'live-cadences-v1',
    wave: 'w3',
    summary: 'Live cadence scheduler dispatches W3/W2b periodic settlements on every time advance.',
    evidence: [
      {
        kind: 'cadence',
        file: RUNTIME_FILE,
        pattern: /advanceW3Cadences\(/u,
        note: 'OpenSocietyRuntime.advanceTime invokes advanceW3Cadences',
      },
    ],
  },
  {
    feature: 'property-transfer-v1',
    wave: 'w3',
    summary: 'Home sales exposed in gen2 housing menu via two-party sale agreements.',
    evidence: [
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /feature\('property\.sell'/u,
        note: 'Housing provider offers selling owned homes',
      },
    ],
  },
  {
    feature: 'functional-districts-v1',
    wave: 'w3',
    summary:
      'Monthly district series (rent, turnover, commute, migrant labor) published on cadence.',
    evidence: [
      {
        kind: 'cadence',
        file: 'apps/worker/src/openSociety/city/cadences.ts',
        pattern: /planDistrictSeriesPublication\(/u,
        note: 'district-series-month-end publishes district series',
      },
    ],
  },
  {
    feature: 'cross-district-transit-v1',
    wave: 'w3',
    summary: 'Cross-district bus departures settled on cadence and ridden by the body `go` tool.',
    evidence: [
      {
        kind: 'cadence',
        file: 'apps/worker/src/openSociety/city/cadences.ts',
        pattern: /planCrossDistrictDeparture\(/u,
        note: 'transit-departure settles booked cross-district bus rides',
      },
      {
        kind: 'g2-tool',
        file: G2_TOOLS_FILE,
        pattern: /name:\s*'go'/u,
        note: 'Gen2 `go` tool routes body travel across transit lines',
      },
    ],
  },
  {
    feature: 'migrant-labor-v1',
    wave: 'w3',
    summary: 'Migrant work application, employment, and wage payment exposed in gen2 menus.',
    evidence: [
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /feature\('migrant\./u,
        note: 'migrantWork provider exposes migrant employment handles',
      },
    ],
  },

  {
    feature: 'court-custody-v1',
    wave: 'w3',
    summary:
      'Court custody and stepped-down judicial auction lots (`auction.buy`) wired into gen2 市集 menu (`w3InstitutionProviders.ts`).',
    evidence: [
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/w3InstitutionProviders.ts',
        pattern: /feature\('auction\.buy'/u,
        note: 'w3InstitutionProviders exposes auction.buy in gen2 市集 menu',
      },
    ],
  },
  {
    feature: 'insolvency-procedure-v2',
    wave: 'w3',
    summary:
      'Insolvency filing, review, plan voting, liquidation, and distribution (`insolvency.*`) wired into gen2 政务 menu.',
    evidence: [
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/w3InstitutionProviders.ts',
        pattern: /feature\('insolvency\.file'/u,
        note: 'w3InstitutionProviders exposes insolvency.* handles in gen2 政务 menu',
      },
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /w3InstitutionProviders/u,
        note: 'providers.ts mounts W3 institution providers',
      },
    ],
  },
  {
    feature: 'transferable-claims-v1',
    wave: 'w3',
    summary: 'Registered claim assignment (`claim.assign`) wired into gen2 银行 menu.',
    evidence: [
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/w3InstitutionProviders.ts',
        pattern: /feature\('claim\.assign'/u,
        note: 'w3InstitutionProviders exposes claim.assign in gen2 银行 menu',
      },
    ],
  },
  {
    feature: 'constitution-grammar-v1',
    wave: 'w3',
    summary:
      'Constitutional measure voting and decision (`constitution.vote`/`constitution.decide`) wired into gen2 政务 menu.',
    evidence: [
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/w3InstitutionProviders.ts',
        pattern: /feature\('constitution\.(?:vote|decide)'/u,
        note: 'w3InstitutionProviders exposes constitution.vote and constitution.decide in gen2 政务 menu',
      },
    ],
  },
  {
    feature: 'public-debt-v1',
    wave: 'w3',
    summary:
      'Public debt proposal, issuance, outside placement, and bond subscription (`debt.*`) wired into gen2 政务 and 银行 menus.',
    evidence: [
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/w3InstitutionProviders.ts',
        pattern: /feature\('debt\.(?:propose|issue|subscribe|place-outside)'/u,
        note: 'w3InstitutionProviders exposes debt.* handles in gen2 政务 and 银行 menus',
      },
    ],
  },
  {
    feature: 'development-permit-v1',
    wave: 'w3',
    summary:
      'Public land grants (`land.grant`) and development permits (`permit.apply`/`permit.decide`) wired into gen2 政务 menu.',
    evidence: [
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/w3PropertyProviders.ts',
        pattern: /feature\('permit\.(?:apply|decide)'/u,
        note: 'w3PropertyProviders exposes permit.apply and permit.decide',
      },
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/w3PropertyProviders.ts',
        pattern: /feature\('land\.grant'/u,
        note: 'w3PropertyProviders exposes land.grant in gen2 政务 menu',
      },
    ],
  },
  {
    feature: 'naturalization-v1',
    wave: 'w3',
    summary:
      'Migrant naturalization (`naturalization.claim`) exposed in migrant light-session contract and runtime.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'apps/residents/src/migrantSessions.ts',
        pattern: /'naturalization\.claim'/u,
        note: 'Migrant session tool surface allows naturalization.claim when eligible',
      },
      {
        kind: 'runtime-hook',
        file: RUNTIME_FILE,
        pattern: /naturalization-v1/u,
        note: 'Runtime migrant session handler exposes naturalization eligibility',
      },
    ],
  },

  // ---- Generation 2 ----
  {
    feature: 'agreements-v1',
    wave: 'g2',
    summary: 'Two-party agreements, obligations, due settlement, and court appeals.',
    evidence: [
      {
        kind: 'cadence',
        file: RUNTIME_FILE,
        pattern: /this\.settleAgreements\(\)/u,
        note: 'Runtime settles due agreement obligations at their due instants',
      },
      {
        kind: 'g2-tool',
        file: G2_TOOLS_FILE,
        pattern: /name:\s*'propose'/u,
        note: 'Gen2 `propose`/`respond`/`appeal` tools',
      },
    ],
  },
  {
    feature: 'recurring-payments-v1',
    wave: 'g2',
    summary:
      'Periodic agreement leg (pay-every): each period becomes an ordinary obligation; Bank menu lists every periodic payment on the resident.',
    evidence: [
      {
        kind: 'cadence',
        file: 'apps/worker/src/openSociety/agreements/agreementCadence.ts',
        pattern: /recurringObligationsToCreate/u,
        note: 'Runtime creates each due period obligation and settles/defaults it in the agreements cadence',
      },
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /周期付款（约定/u,
        note: 'Bank app lists the resident own periodic payments as facts',
      },
    ],
  },
  {
    feature: 'affordance-menu-v1',
    wave: 'g2',
    summary: 'Place and city-app action handle menus (`look` / `do`).',
    evidence: [
      {
        kind: 'g2-tool',
        file: G2_TOOLS_FILE,
        pattern: /name:\s*'look'/u,
        note: 'Gen2 `look` and `do` tools route to affordances',
      },
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /export const GEN2_AFFORDANCE_PROVIDERS/u,
        note: 'Gen2 affordance providers table',
      },
    ],
  },
  {
    feature: 'habit-v2',
    wave: 'g2',
    summary: 'Daily body routines (`habit` tool) fired and executed on time advance.',
    evidence: [
      {
        kind: 'g2-tool',
        file: G2_TOOLS_FILE,
        pattern: /name:\s*'habit'/u,
        note: 'Gen2 `habit` tool sets/manages daily routines',
      },
      {
        kind: 'cadence',
        file: RUNTIME_FILE,
        pattern: /this\.fireDueRoutines\(\)/u,
        note: 'Runtime fires due routines and executes body legs',
      },
    ],
  },
  {
    feature: 'habit-v3',
    wave: 'g2',
    summary:
      'Supplier-scoped buy habits with immediate handback when a counter is sold out, over the written price, short of stock or the account is short.',
    evidence: [
      {
        kind: 'g2-tool',
        file: G2_TOOLS_FILE,
        pattern: /supplier:\s*s\(/u,
        note: 'Gen2 `habit` tool accepts a supplier for a buy habit and a revision to change it',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/routines/habitHandback.ts',
        pattern: /export function handBackHabit/u,
        note: 'Habit exceptions commit an immediate wake and the facts back to the resident',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/routines/routineScheduler.ts',
        pattern: /handbackOnException\(/u,
        note: 'Due buy habits hand back on skipped or refused occurrences',
      },
    ],
  },
  {
    feature: 'human-units-v1',
    wave: 'g2',
    summary: 'Human-readable 元 amounts and 第 N 天 HH:MM times across menus and tools.',
    evidence: [
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/affordances.ts',
        pattern: /readCents\(/u,
        note: 'Handle resolution parses human 元 amounts',
      },
    ],
  },
  {
    feature: 'overhearing-v1',
    wave: 'g2',
    summary: 'Face-to-face speech overheard by other awake people at the same place.',
    evidence: [
      {
        kind: 'g2-tool',
        file: G2_TOOLS_FILE,
        pattern: /name:\s*'say'/u,
        note: 'Gen2 `say` tool routes face-to-face speech with overhearing',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/nearby/nearbyTools.ts',
        pattern: /overhear/iu,
        note: 'Nearby speech delivers overhearing to awake bystanders',
      },
    ],
  },
  {
    feature: 'stakes-feed-v1',
    wave: 'g2',
    summary: 'Settled money and stakes feed rendered into resident context and dossier.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/context.ts',
        pattern: /settledMoneyLines\(/u,
        note: 'Context assembles settled money and stakes feed lines',
      },
    ],
  },
  {
    feature: 'opening-circumstances-v1',
    wave: 'g2',
    summary: 'Fishbowl opening obligations and circumstances founded into agreements-v1.',
    evidence: [
      {
        kind: 'cadence',
        file: RUNTIME_FILE,
        pattern: /this\.settleAgreements\(\)/u,
        note: 'Opening circumstance obligations settle through agreements-v1 cadence',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/gen2/stakes.ts',
        pattern: /stakesFor\(/u,
        note: 'Stakes ledger surfaces opening obligations in resident context',
      },
    ],
  },
  {
    feature: 'stakes-v1',
    wave: 'g2',
    summary: 'Per-resident stakes ledger folded from obligations, tenancies, and relationships.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/context.ts',
        pattern: /stakesFor\(/u,
        note: 'Context computes resident stakes view',
      },
    ],
  },
  {
    feature: 'resident-mood-v3',
    wave: 'g2',
    summary: 'Mood v3 social inputs computed from stakes and company on every time advance.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/gen2/moodSocial.ts',
        pattern: /socialNeedView\(/u,
        note: 'Computes mood v3 social inputs for time advance',
      },
      {
        kind: 'cadence',
        file: RUNTIME_FILE,
        pattern: /moodSocialByAgent/u,
        note: 'Runtime feeds mood v3 social inputs into advanceTime',
      },
    ],
  },
  {
    feature: 'wake-window-v1',
    wave: 'g2',
    summary: 'Lookahead wake-window scheduler enabled on county-g2 manifests.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/roundSchedule.ts',
        pattern: /policy\.wakeWindow/u,
        note: 'Round scheduler reads policy.wakeWindow',
      },
    ],
  },
  {
    feature: 'childhood-v1',
    wave: 'g2',
    summary:
      'Guardian household feeding cadence (`wardCare.ts`), child light-mind wake budget, and working-age/light-work labor rules.',
    evidence: [
      {
        kind: 'cadence',
        file: RUNTIME_FILE,
        pattern: /careForWard\(/u,
        note: 'Runtime runs guardian ward-care routine on advanceTime boundaries',
      },
      {
        kind: 'cadence',
        file: RUNTIME_FILE,
        pattern: /this\.settleWardSupport\(\)/u,
        note: 'Runtime settles each day’s keep of the children (抚养费) at a local food counter',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/household/wardCare.ts',
        pattern: /export function careForWard/u,
        note: 'wardCare.ts implements guardian feeding through ordinary world commands',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/lifeCourseV2/legalCapacity.ts',
        pattern: /light-work-only/u,
        note: 'legalCapacity enforces minimum working age and light-work restrictions',
      },
    ],
  },

  {
    feature: 'life-course-aging-v2',
    wave: 'g2',
    summary:
      "Daily age mortality follows China's life table (`lifeCourseV2/policy.ts`), settled by the life-course aging cadence.",
    evidence: [
      {
        kind: 'cadence',
        file: RUNTIME_FILE,
        pattern: /this\.settleAging\(\)/u,
        note: 'Runtime settles the daily age hazard and health decline',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/lifeCourseV2/policy.ts',
        pattern: /LIFE_TABLE_AGING_POLICY/u,
        note: 'The gen2.aging clause selects the life-table policy',
      },
    ],
  },
  {
    feature: 'resident-memory-v2',
    wave: 'g2',
    summary:
      'Resident memory v2: scenario dossier, append-only remember/recall and sleep consolidation replace the notebook path.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: DOSSIER_FILE,
        pattern: /RESIDENT_DOSSIER_VERSION_V2/u,
        note: 'dossier.ts renders the scenario dossier for resident-memory-v2 towns',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/context.ts',
        pattern: /resident-memory-v2/u,
        note: 'context.ts marks resident-memory-v2 towns for the dossier driver',
      },
      {
        kind: 'g2-tool',
        file: G2_TOOLS_FILE,
        pattern: /G2_RESIDENT_TOOLS_V2/u,
        note: 'residentAgentToolsG2.ts exposes remember/recall in place of note for v2 towns',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/residents/src/brainInput/dossierPrompt.ts',
        pattern: /RESIDENT_DOSSIER_PROMPT_VERSION_G2_V2/u,
        note: 'dossierPrompt.ts serves the v2 gen2 and child shared prefixes',
      },
    ],
  },
  {
    feature: 'resident-perception-v1',
    wave: 'g2',
    summary:
      'Bounded natural perception projection: own body, weather, who and what is here, own messages, appointments, household and stakes enter context and the dossier before inquiry.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/perception/residentPerception.ts',
        pattern: /export function residentPerceptionContext/u,
        note: 'residentPerception.ts derives the permission-safe perception projection from committed facts',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/context.ts',
        pattern: /residentPerceptionContext\(/u,
        note: 'context.ts injects the perception slice only when the town enabled resident-perception-v1',
      },
      {
        kind: 'runtime-hook',
        file: DOSSIER_FILE,
        pattern: /【此刻感知】/u,
        note: 'dossier.ts renders the natural perception section for resident-perception-v1 towns',
      },
    ],
  },
  {
    feature: 'life-scheduler-v1',
    wave: 'g2',
    summary:
      'Life-like scheduler: major events interrupt awake residents promptly, ordinary events merge into regular wake windows, sleep is protected, and free wakes state objective facts.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/interrupts/interruptDelivery.ts',
        pattern: /lifeSchedulerEnabled\(/u,
        note: 'interruptDelivery.ts applies life-scheduler-v1 delivery, merging and sleep protection',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/interrupts/lifeScheduler.ts',
        pattern: /export function isMajorLifeSignal/u,
        note: 'lifeScheduler.ts classifies major/ordinary/emergency signals purely',
      },
      {
        kind: 'runtime-hook',
        file: DOSSIER_FILE,
        pattern: /isLifeScheduler\(/u,
        note: 'dossier.ts renders objective free-time wake wording when life-scheduler-v1 is on',
      },
    ],
  },
  {
    feature: 'resident-temperament-v1',
    wave: 'g2',
    summary:
      'Founding temperament: seed-derived natural-language tendencies injected beside objective identity; no scores and no behavior formula.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/identity/temperament.ts',
        pattern: /export function foundingTemperament/u,
        note: 'temperament.ts derives gentle natural-language tendencies deterministically from seed + resident id',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/context.ts',
        pattern: /foundingTemperament\(/u,
        note: 'context.ts injects the temperament slice only when the town enabled resident-temperament-v1',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/residents/src/residentAgentBrief.ts',
        pattern: /resident-temperament-v1/u,
        note: 'residentAgentBrief.ts renders the gentle tendencies separately from committed identity facts',
      },
    ],
  },
  {
    feature: 'resident-intentions-v1',
    wave: 'g2',
    summary:
      'Multi-horizon intentions in the resident memory log, recalled only by person/place/opportunity/time cues; conflicts, shelving, failure and abandoning are allowed.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/context.ts',
        pattern: /resident-intentions-v1/u,
        note: 'context.ts marks resident-intentions-v1 towns for the memory session and dossier',
      },
      {
        kind: 'g2-tool',
        file: G2_TOOLS_FILE,
        pattern: /G2_RESIDENT_TOOLS_V2_INTENTIONS/u,
        note: 'residentAgentToolsG2.ts extends remember with optional intention fields without adding a tool',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/residents/src/memory/intentions.ts',
        pattern: /export function applyIntentionCall/u,
        note: 'intentions.ts keeps the four-horizon state machine and cue matching pure',
      },
      {
        kind: 'runtime-hook',
        file: DOSSIER_FILE,
        pattern: /sceneIntentionLines/u,
        note: 'dossier.ts renders only cued intentions for resident-intentions-v1 towns',
      },
    ],
  },
  {
    feature: 'town-voice-v1',
    wave: 'g2',
    summary:
      '镇上的民意：镇长和法官由各户一户一票选出、任满再投；联名到全镇三分之一就全户表决换人或撤回决定；代码只查硬条件、数票；空缺由县里临时指定。选举、公投、罢免三项合成这一项登记。',
    evidence: [
      {
        kind: 'cadence',
        file: RUNTIME_FILE,
        pattern: /this\.settleAppointments\(\)/u,
        note: 'Runtime fills an empty seat with the county’s acting holder on time advance',
      },
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /name:\s*'governance\.elect'/u,
        note: 'Government provider offers standing and one ballot per household in the term’s last stretch',
      },
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /propose-overturn/u,
        note: 'Government provider offers petitions to remove an official or take back a decision',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/stakes/residentStakes.ts',
        pattern: /proposalProgress\(/u,
        note: 'A household is asked to vote only in the ballot window or once a petition has its share',
      },
    ],
  },

  {
    feature: 'renqing-customs-v1',
    wave: 'g2',
    summary:
      '人情往来与红白喜事：办酒（结婚/满月/升学/乔迁/做寿/丧事）、请帖与去不去、随礼与人情账、婚嫁约定、门路与感谢费；服务订单办酒席。',
    evidence: [
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/renqingProviders.ts',
        pattern: /renqingProvider/u,
        note: 'renqingProviders.ts 广场菜单挂出办酒、请帖、订餐馆/请厨师、婚嫁约定、还人情、门路感谢费',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/renqing/renqingViews.ts',
        pattern: /eligibleOccasions/u,
        note: 'renqingViews.ts 从已提交事实派生可办酒的人生场合与双方人情账',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/state.ts',
        pattern: /foldActivityWorldEvents/u,
        note: 'state.ts 把已提交世界事件折成人生场合并应用活动事实，重放一致',
      },
    ],
  },

  // ---- Social Lab ----
  {
    feature: 'social-need-v1',
    wave: 'social-lab',
    summary: 'Company body state folded from face-to-face speech into mood v3, context, and brief.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/gen2/moodSocial.ts',
        pattern: /socialNeedView\(/u,
        note: 'Mood v3 reads socialNeedView',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/residents/src/residentAgentBrief.ts',
        pattern: /social-need-v1/u,
        note: 'Resident brief renders company state line',
      },
    ],
  },

  // ---- W3 commerce & mobility (Batch 3) ----
  {
    feature: 'partnership-v1',
    wave: 'w2a',
    summary:
      'Partnership formation, profit distribution, and dissolution with per-enterprise charter kernels and bilateral consent in 组织 App.',
    evidence: [
      {
        kind: 'g2-menu',
        file: W3_COMMERCE_PROVIDERS_FILE,
        pattern: /feature\('partnership\.(?:form|distribute|dissolve)'/u,
        note: '组织 App exposes partnership.form, partnership.distribute and partnership.dissolve handles',
      },
      {
        kind: 'runtime-hook',
        file: RUNTIME_FILE,
        pattern: /isPartnershipFeatureOperation\(/u,
        note: 'runtime.ts dispatches partnership operations with per-enterprise charter kernels and consent gating',
      },
    ],
  },
  {
    feature: 'bundles-v1',
    wave: 'w2b',
    summary:
      'Bundles and prepaid use-cards (publish, buy, redeem, seller refund) in 组织/市集 Apps plus daily PrepaidCardExpired cadence.',
    evidence: [
      {
        kind: 'g2-menu',
        file: W3_COMMERCE_PROVIDERS_FILE,
        pattern: /feature\('(?:bundle|card)\.(?:publish|buy|redeem|refund)'/u,
        note: '组织 and 市集 Apps expose bundle and prepaid-card handles',
      },
      {
        kind: 'cadence',
        file: PROPERTY_CADENCES_FILE,
        pattern: /prepaidCardExpiryFacts\(/u,
        note: 'advanceBlockIICadences automatically expires overdue prepaid cards via expirePrepaidCard',
      },
    ],
  },
  {
    feature: 'private-carriage-v1',
    wave: 'w3',
    summary:
      'Generation-2 freight relocation goes through the unified service-order relocate effect using the private-carriage vehicles, routes and fuel; generation-1 towns keep the independent carriage quote/deliver menus.',
    evidence: [
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/servicesProviders.ts',
        pattern: /托运 \$\{commodity\}/u,
        note: '市集 App books a service-order relocate with the carrier vehicle and fuel',
      },
    ],
  },
  {
    feature: 'gathering-v1',
    wave: 'g2',
    summary:
      'Free social activities and small-stake card tables at places, with linked paying records, cancellation, deterministic results and town rule setters.',
    evidence: [
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/leisureProviders.ts',
        pattern: /feature\('activity\.(?:open|join|play)'/u,
        note: 'leisureProviders.ts exposes activity.open/join/leave/play in 此地 and 广场 menus',
      },
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/townRulesProviders.ts',
        pattern: /leisure\.stakes/u,
        note: 'townRulesProviders exposes the town rule controls including leisure.stakes',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/runtime.ts',
        pattern: /runLeisureFeatureOperation\(/u,
        note: 'Runtime dispatches gathering-v1 feature operations including link/cancel/read',
      },
    ],
  },
  // ---- W3 knowledge, patents, custom venues & franchise (Batch 4) ----
  {
    feature: 'knowledge-transfer-v1',
    wave: 'w2b',
    summary:
      'Generation-2 knowledge transfer runs as service-orders-v1 knowledge-access (copy or class); generation-1 towns keep the direct knowledge.teach/license path.',
    evidence: [
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/servicesProviders.ts',
        pattern: /讲授产品工艺/u,
        note: '组织 App exposes the teacher service-order class handle over held product definitions',
      },
    ],
  },
  {
    feature: 'patents-v1',
    wave: 'w3',
    summary:
      'Patents file, license, expire on cadence, and detect unlicensed runs via infringingRuns to file court suits.',
    evidence: [
      {
        kind: 'g2-menu',
        file: W3_KNOWLEDGE_PROVIDERS_FILE,
        pattern: /infringingRuns\(/u,
        note: '组织 App exposes patent.file, patent.license and live infringingRuns court-suit handles',
      },
      {
        kind: 'cadence',
        file: PROPERTY_CADENCES_FILE,
        pattern: /patentExpiryFacts\(/u,
        note: 'advanceBlockIICadences moves expired patents into the public domain',
      },
    ],
  },

  // ---- Commons (P1-7) ----
  {
    feature: 'regenerating-stock-v1',
    wave: 'w2b',
    summary:
      'Public woodlot and fishpond mapped to town places with midnight regeneration cadence (`handleNaturalStockSettleCommand`) and gen2 `此地` survey/harvest handles (`commonsProviders.ts`).',
    evidence: [
      {
        kind: 'cadence',
        file: PROPERTY_CADENCES_FILE,
        pattern: /handleNaturalStockSettleCommand\(/u,
        note: 'property/cadences.ts runs daily natural stock regeneration at each midnight',
      },
      {
        kind: 'g2-menu',
        file: COMMONS_PROVIDERS_FILE,
        pattern: /feature\('commons\.(?:harvest|survey)'/u,
        note: 'commonsProviders.ts exposes commons.survey and commons.harvest in 此地 menu',
      },
      {
        kind: 'g2-menu',
        file: PROVIDERS_FILE,
        pattern: /commonsProvider/u,
        note: 'providers.ts mounts commonsProvider',
      },
    ],
  },
  {
    feature: 'metered-access-v1',
    wave: 'w2b',
    summary:
      'Town-enacted commons rules (open vs metered quota/fee/deposit in 政务) and on-site licence purchase (`commons.license` in 此地) with balanced treasury fee and custody deposit.',
    evidence: [
      {
        kind: 'g2-menu',
        file: COMMONS_PROVIDERS_FILE,
        pattern: /feature\('commons\.license'/u,
        note: 'commonsProviders.ts exposes commons.license in 此地 menu',
      },
      {
        kind: 'g2-menu',
        file: COMMONS_PROVIDERS_FILE,
        pattern: /kind:\s*'set-commons-rules'/u,
        note: 'commonsProviders.ts exposes set-commons-rules via governance.act in 政务 menu for sitting mayor',
      },
    ],
  },

  // ---- Public-finance line (graduated from KNOWN_GEN2_WIRING_GAPS) ----
  {
    feature: 'sector-tax-v1',
    wave: 'w1',
    summary:
      'Monthly sector tax (`chargeSectorTax`) settled on enterprise sales into treasury, with mayor/town `set-sector-tax` in 政务 App.',
    evidence: [
      {
        kind: 'cadence',
        file: 'apps/worker/src/openSociety/fiscal/cadences.ts',
        pattern: /chargeSectorTax\(/u,
        note: 'advanceFiscalCadences assesses monthly enterprise sales against sectorTaxScheduleOf',
      },
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/fiscalProviders.ts',
        pattern: /kind:\s*'set-sector-tax'/u,
        note: '政务 App exposes mayor set-sector-tax lever',
      },
    ],
  },
  {
    feature: 'sector-tax-v2',
    wave: 'w2a',
    summary:
      'Monthly sector subsidies (`planSectorSubsidy`) paid from named public budget accounts (e.g. agriculture) governed via 政务 App.',
    evidence: [
      {
        kind: 'cadence',
        file: 'apps/worker/src/openSociety/fiscal/cadences.ts',
        pattern: /planSectorSubsidy\(/u,
        note: 'advanceFiscalCadences settles monthly negative-rate sector subsidies from public budget accounts',
      },
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/fiscalProviders.ts',
        pattern: /kind:\s*'set-budget'/u,
        note: '政务 App exposes mayor set-budget lever to fund subsidy budget accounts',
      },
    ],
  },
  {
    feature: 'utility-network-v1',
    wave: 'w2a',
    summary:
      'Monthly utility metering, period settlement, treasury billing (unpaid -> utility obligation), capacity rationing blocking production, and gen2 menus (`utility.connect`, `utility.expand`).',
    evidence: [
      {
        kind: 'cadence',
        file: 'apps/worker/src/openSociety/fiscal/cadences.ts',
        pattern: /planUtilityPeriodInWorld\(/u,
        note: 'advanceFiscalCadences records meter readings, settles periods, bills treasury and opens utility obligations on shortfall',
      },
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/fiscalProviders.ts',
        pattern: /utility\.(?:connect|expand)/u,
        note: 'fiscalProviders exposes utility.connect in 此地/组织 and utility.expand in 政务',
      },
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/residentLabor.ts',
        pattern: /enterpriseUtilityLimit\(/u,
        note: 'firm production enforces networkAvailableAt rationing/outage limits',
      },
    ],
  },
  {
    feature: 'waste-stock-v1',
    wave: 'w2a',
    summary:
      'Eating and firm production emit `WasteGenerated`; `waste.collect` in 此地 App supports both public sanitation workers and paid private collection.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/fiscal/environmentalByproducts.ts',
        pattern: /WasteGenerated/u,
        note: 'environmentalByproducts emits WasteGenerated on AgentEat and firm production',
      },
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/fiscalProviders.ts',
        pattern: /feature\('waste\.collect'/u,
        note: '此地 menu exposes waste.collect wherever waste piles up',
      },
    ],
  },
  {
    feature: 'environment-field-v1',
    wave: 'w2a',
    summary:
      'Firm production records pollution sources; daily settlement updates waste-pile/pollution fields and applies health dose-response exposure (`EnvironmentExposureRecorded`).',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/fiscal/environmentalByproducts.ts',
        pattern: /EnvironmentFieldSourceRecorded/u,
        note: 'environmentalByproducts records pollution sources on firm production',
      },
      {
        kind: 'cadence',
        file: 'apps/worker/src/openSociety/fiscal/cadences.ts',
        pattern: /environmentExposureFact\(/u,
        note: 'advanceFiscalCadences settles daily fields and applies EnvironmentExposureRecorded health damage',
      },
    ],
  },
  {
    feature: 'field-diffusion-v1',
    wave: 'w3',
    summary:
      'Daily field diffusion runs over live pollution and waste-pile sources emitted by production and consumption.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/fiscal/environmentalByproducts.ts',
        pattern: /EnvironmentFieldSourceRecorded/u,
        note: 'production emits live pollution field sources fed into daily field diffusion',
      },
      {
        kind: 'cadence',
        file: 'apps/worker/src/openSociety/fiscal/cadences.ts',
        pattern: /EnvironmentFieldSettled/u,
        note: 'daily environment field settlement and exposure run on live sources',
      },
    ],
  },
  {
    feature: 'loss-facts-v1',
    wave: 'w2b',
    summary:
      'Daily hazard cadence settles building fires and work injuries (`settleWorkInjuryWindow`), emitting `LossRecorded` facts for claims.',
    evidence: [
      {
        kind: 'cadence',
        file: PROPERTY_CADENCES_FILE,
        pattern: /settleWorkInjuryWindow\(/u,
        note: 'advanceBlockIICadences runs settleWorkInjuryWindow and emits workInjuryLossFact/fireLossFact LossRecorded',
      },
    ],
  },
  {
    feature: 'outside-insurance-v1',
    wave: 'w2b',
    summary:
      'Personal work-injury insurance, property fire insurance, and loss-fact claims (`insurance.buy`, `insurance.claim`) exposed in 银行 App.',
    evidence: [
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/fiscalProviders.ts',
        pattern: /feature\('insurance\.(?:buy|claim)'/u,
        note: '银行 App exposes insurance.buy (personal work-injury & property fire) and insurance.claim',
      },
    ],
  },
  // ---- Industry S1/S2: use-space, transformation laws and product registry ----
  {
    feature: 'use-space-v1',
    wave: 'industry',
    summary:
      'Frozen attribute-space-v2 profiles drive eating, final consumption, daily needs, recipe inputs, construction requirements, trial suggestions and the trial evaluator.',
    evidence: [
      {
        kind: 'g2-menu',
        file: W3_KNOWLEDGE_PROVIDERS_FILE,
        pattern: /suggestTrials\(/u,
        note: '组织 App lists "try one of these now" suggestions from the actor inventory, tools, sites and demands',
      },
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/handlers/industry.ts',
        pattern: /evaluateTransformation\(/u,
        note: 'Transformation trials match batch profiles against requirements and evaluate the frozen use-space',
      },
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/handlers/physiology.ts',
        pattern: /useSpace/u,
        note: 'handleAgentEatCommand derives satiety from the nutrition coordinate',
      },
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/handlers/consumption.ts',
        pattern: /useSpaceConsumptionRule\(/u,
        note: 'handleAgentConsumeCommand derives final-consumption rule from utility/durability',
      },
      {
        kind: 'runtime-hook',
        file: 'apps/worker/src/openSociety/gen2/moodSocial.ts',
        pattern: /useSpaceRequirementMatches\(/u,
        note: 'unmetNeedsOf matches in-use goods by use requirements',
      },
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/firmProduction.ts',
        pattern: /allocateRequirementsFromInventory\(/u,
        note: 'firm recipe inputs are resolved through requirement matching',
      },
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/handlers/permits.ts',
        pattern: /resolveConstructionMaterials\(/u,
        note: 'construction materials are resolved through requirement matching',
      },
    ],
  },
  {
    feature: 'transformation-laws-v1',
    wave: 'industry',
    summary:
      'Real transformation trials (consume inputs, occupy work time, deterministic failure/success) in 组织 App.',
    evidence: [
      {
        kind: 'g2-menu',
        file: W3_KNOWLEDGE_PROVIDERS_FILE,
        pattern: /feature\('industry\.trial'/u,
        note: '组织 App starts a menu suggestion by naming the trial product',
      },
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/handlers/industry.ts',
        pattern: /handleTransformationTrial\(/u,
        note: 'World handler evaluates the seven-family law and commits real consumption/work facts',
      },
    ],
  },
  {
    feature: 'product-registry-v1',
    wave: 'industry',
    summary:
      'Content-addressed product definitions register from successful trials and support labels, patents and teaching.',
    evidence: [
      {
        kind: 'g2-menu',
        file: W3_KNOWLEDGE_PROVIDERS_FILE,
        pattern: /feature\('industry\.register'/u,
        note: '组织 App registers successful trials as versioned product definitions',
      },
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/handlers/industry.ts',
        pattern: /handleProductDefinitionRegistration\(/u,
        note: 'World handler audits and registers content-addressed definitions',
      },
    ],
  },
  {
    feature: 'service-orders-v1',
    wave: 'industry',
    summary:
      'One ServiceOrder envelope with four effect kinds: repair/build with title to customer, goods relocation with fuel escrow, exclusive time-limited use rights, and knowledge copies/classes with teacher and venue time.',
    evidence: [
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/servicesProviders.ts',
        pattern: /feature\('service\.(?:offer|order|start|complete|use)'/u,
        note: 'Generation-2 menus publish offers, propose/accept orders, start/complete effects and use rights',
      },
      {
        kind: 'cadence',
        file: RUNTIME_FILE,
        pattern: /this\.settleServices\(\)/u,
        note: 'Runtime advances to and settles service right/window boundaries',
      },
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/serviceApplier.ts',
        pattern: /applyServiceEvent/u,
        note: 'World applier records orders/rights/shipments and moves goods/fuel on committed facts',
      },
    ],
  },
  {
    feature: 'factory-lines-v1',
    wave: 'industry',
    summary:
      'Gen2 firms adopt held product definitions or seed recipes on multiple production lines; work runs unified batch sessions with tools, capacity lanes and enterprise stock.',
    evidence: [
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/industryFactoryProviders.ts',
        pattern: /industry\.line/u,
        note: '组织 App adopts/switches firm production lines and the workplace menu lists adopted definition lines',
      },
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/residentLabor.ts',
        pattern: /planFactoryStart\(/u,
        note: 'AgentWork starts a factory batch session through the unified process evaluator',
      },
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/industryFactory.ts',
        pattern: /handleFactoryLineOperation\(/u,
        note: 'Production-line add/switch/remove decisions are checked in the world handler',
      },
    ],
  },
  {
    feature: 'demand-calls-v1',
    wave: 'industry',
    summary:
      'Non-addressed structured demand calls and offers: objectively routed stakes notices, 市集 publish/quote/accept menu, and acceptance generating an ordinary agreements-v1 agreement with batch-profile checking.',
    evidence: [
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/demandCallProviders.ts',
        pattern: /feature\('demand\.(?:publish|offer|accept)'/u,
        note: '市集 App publishes demand calls, quotes matching stock and accepts offers',
      },
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/handlers/demandCalls.ts',
        pattern: /handleDemandOfferAccept\(/u,
        note: 'World handler applies the pure commerce decisions to committed demand call facts',
      },
      {
        kind: 'cadence',
        file: RUNTIME_FILE,
        pattern: /this\.settleDemandCalls\(\)/u,
        note: 'Runtime expires open demand calls at their deadline boundary',
      },
    ],
  },
  {
    feature: 'production-process-v2',
    wave: 'w1',
    summary:
      'Gen2 firm work uses the process-v2 recipe catalog, batch inputs/outputs, byproducts and perishable shelf-life instead of the simplified firm-production formula.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/industryFactory.ts',
        pattern: /projection\.materials\?\.processV2/u,
        note: 'factory planning reads the town process-v2 recipe catalog and active sessions',
      },
      {
        kind: 'g2-menu',
        file: 'apps/worker/src/openSociety/affordances/providers.ts',
        pattern: /factoryLineWorkAffordances\(/u,
        note: 'workplace menu exposes real firm batch production handles',
      },
    ],
  },
  {
    feature: 'premises-capacity-v2',
    wave: 'w1',
    summary:
      'Factory batch sessions reserve a time-slot lane through the premises-capacity-v2 ledger and reject overlapping worker, station or tool occupancy.',
    evidence: [
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/industryFactory.ts',
        pattern: /bookCapacity\(/u,
        note: 'factory batch planning books a capacity lane on the committed occupancy calendar',
      },
      {
        kind: 'runtime-hook',
        file: 'packages/world/src/industryFactoryApplier.ts',
        pattern: /validateCalendar\(/u,
        note: 'replay validates worker, station and tool exclusivity on the shared calendar',
      },
    ],
  },
];

/**
 * Honest registry of switches currently enabled in `county-g2` manifests that are NOT yet wired
 * into generation-2 runtime cadences or menus/tools. Owned by other tracks (public-finance,
 * economy, harness). When any track wires a switch or turns it off in `county-g2`, CI fails until
 * its row is removed here (and moved to `WIRED_GEN2_FEATURES` if still enabled).
 */
export const KNOWN_GEN2_WIRING_GAPS: readonly KnownGen2WiringGap[] = [
  // ---- Economy line ----
  {
    feature: 'skill-tiers-v1',
    wave: 'w1',
    ownerLine: 'economy',
    auditRef: 'P1-2',
    summary:
      '`handleProcessPracticeCommand` has zero production callers; gen2 work never builds W1 skill tiers.',
    repairedChecks: [
      {
        file: RUNTIME_FILE,
        pattern: /handleProcessPracticeCommand\(/u,
        description: 'runtime.ts invokes handleProcessPracticeCommand',
      },
    ],
  },
  {
    feature: 'attribute-space-v1',
    wave: 'w2a',
    ownerLine: 'economy',
    auditRef: 'P1-6',
    summary: 'Quality attribute batches and consumption experience have zero production callers.',
    repairedChecks: [
      {
        file: RUNTIME_FILE,
        pattern: /handleAttributeBatchProducedCommand\(/u,
        description: 'runtime.ts produces attribute batches',
      },
      {
        file: 'packages/world/src/handlers/physiology.ts',
        pattern: /attributeBodyConsequences\(/u,
        description: 'physiology.ts applies attributeBodyConsequences',
      },
    ],
  },
  {
    feature: 'definition-audit-v3',
    wave: 'w2a',
    ownerLine: 'economy',
    auditRef: 'P1-6',
    summary:
      '`auditAttributeSpaceV3` is only called in tests/calibration, not by the founding gate (`definitionAuditGate.ts`).',
    repairedChecks: [
      {
        file: 'apps/residents/src/definitionAuditGate.ts',
        pattern: /auditAttributeSpaceV3\(/u,
        description: 'definitionAuditGate.ts runs auditAttributeSpaceV3 at founding',
      },
    ],
  },
  {
    feature: 'presence-service-v2',
    wave: 'w2a',
    ownerLine: 'economy',
    auditRef: 'P1-9',
    summary:
      'Presence service reservations (`presence.*`) are only in `feature.invoke`, not in gen2 menus.',
    repairedChecks: [
      {
        file: PROVIDERS_FILE,
        pattern: /presence\.(?:book|reserve|check-in|complete)/u,
        description: 'providers.ts exposes presence.* handles',
      },
    ],
  },
  // ---- Harness line ----
  {
    feature: 'attestations-v1',
    wave: 'w2b',
    ownerLine: 'harness',
    auditRef: 'P1-8',
    summary:
      'Public attestations (`attestation.*`) are only in `feature.invoke`, not in gen2 menus/tools.',
    repairedChecks: [
      {
        file: PROVIDERS_FILE,
        pattern: /attestation\.(?:issue|record|post)/u,
        description: 'providers.ts exposes attestation.* handles',
      },
    ],
  },
  {
    feature: 'society-report-v1',
    wave: 'w2b',
    ownerLine: 'harness',
    auditRef: 'gate-discovered',
    summary:
      'Monthly observer report (`buildSocietyReport` in `@aivilization/observability`) has zero production callers.',
    repairedChecks: [
      {
        file: 'apps/residents/src/report.ts',
        pattern: /buildSocietyReport\(/u,
        description: 'apps/residents/src/report.ts calls buildSocietyReport',
      },
      {
        file: 'apps/residents/src/adminObservation.ts',
        pattern: /buildSocietyReport\(/u,
        description: 'apps/residents/src/adminObservation.ts calls buildSocietyReport',
      },
    ],
  },
];

/**
 * Mechanisms deliberately off in a generation-2 town by the owner's ROI rule (2026-12-13: a detail
 * that changes no meaningful decision of a resident, nor the town's social or economic course, is
 * not built). Each must stay off in every county-g2 band; turning one on needs it wired first.
 */
export const DEFERRED_BY_ROI_GEN2_FEATURES: readonly {
  readonly feature: string;
  readonly auditRef: string;
  readonly summary: string;
}[] = [
  {
    feature: 'appointments-v1',
    auditRef: 'P1-1',
    summary: '按 ROI 暂不做：约见（typed appointments）；当面说话和约定已够约人见面。',
  },
  {
    feature: 'subscriptions-v1',
    auditRef: 'P1-8',
    summary: '按 ROI 暂不做：付费专栏订阅。',
  },
  {
    feature: 'resident-follow-v1',
    auditRef: 'P1-8',
    summary: '按 ROI 暂不做：关注某人的公开动态（公共频道已能读到）。',
  },
  {
    feature: 'resident-groups',
    auditRef: 'P1-8',
    summary:
      '按 ROI 暂不做：群聊。communication-v2 没有单独的群聊开关（私信同一策略），二代菜单不给入口。',
  },
  {
    feature: 'skill-tiers-v2',
    auditRef: 'P1-2',
    summary:
      '按 ROI 暂不做：技能等级、学徒、考证。二代镇的技能只有熟练度一档（gen2.proficiency，work-proficiency-v1：干活记练习时数，熟练度影响产量和没谈过的工钱）。',
  },
  {
    feature: 'craft-mastery-v1',
    auditRef: 'P1-2',
    summary: '按 ROI 暂不做：手艺精通等级；熟练度只保留一种（work-proficiency-v1）。',
  },
  {
    feature: 'custom-venue-v1',
    auditRef: 'line4-leisure',
    summary:
      '按 ROI 暂不做：二代由通用按时收费场地服务（service-orders-v1 的 standing-consent-v1 + 按小时定价 + 台位容量）承担棋牌室/茶馆/理发等场地；旧 V2b 镇与档案保留 custom-venue-v1。',
  },
  {
    feature: 'franchise-v1',
    auditRef: 'line4-leisure',
    summary:
      '随 custom-venue-v1 退出二代：加盟招牌要挂在自营场所、提成按场所预约营收算，二代没有 custom-venue 门店；旧 V3 定义与档案保留业态模板、加盟协议、挂牌撤牌与提成。',
  },
];

/**
 * Industry contracts not yet wired into county-g2, kept OFF in every band until their wiring step
 * lands with concrete production evidence. Turning one on in a band fails this gate (and this list
 * must be updated in the same step that wires it).
 */
export const PLANNED_OFF_GEN2_FEATURES: readonly {
  readonly feature: string;
  readonly wave: FeatureWave;
  readonly summary: string;
}[] = [];

/**
 * Mechanisms that run in a generation-2 town in a coarser form by the owner's ROI rule
 * (2026-12-14): the switch is on in every county-g2 band and the detailed model stays behind it.
 */
export const COARSENED_BY_ROI_GEN2: readonly {
  readonly feature: string;
  readonly auditRef: string;
  readonly summary: string;
  readonly isCoarse: (definition: ReturnType<typeof countyTownG2DefinitionFor>) => boolean;
}[] = [
  {
    feature: 'childhood-v1.dependentBodies',
    auditRef: 'dependents-coarse',
    summary:
      '按 ROI 粗化：无心智的孩子不逐项模拟饱腹、精力、健康，也不因此夭折（gen2.childhood.dependentBodies = not-simulated）；他们照常长大、到脑档年龄醒来。有心智的居民的身体照常。夭折概率按 ROI 不做；抚养费照常（gen2.childhood.support，ward-support-v1：每天监护人在本地柜台买口粮，付不起记欠款）。',
    isCoarse: (definition) => definition.gen2?.childhood?.dependentBodies === 'not-simulated',
  },
];

export type EnabledCountyG2Feature = {
  readonly feature: string;
  readonly wave: FeatureWave;
  readonly bands: readonly CountyG2Size[];
};

/** Extract every feature switch enabled across all `county-g2` bands (40, 150, 300). */
export function enabledFeaturesOfCountyG2(): readonly EnabledCountyG2Feature[] {
  const found = new Map<string, { wave: FeatureWave; bands: CountyG2Size[] }>();
  const record = (feature: string, wave: FeatureWave, band: CountyG2Size) => {
    const existing = found.get(feature);
    if (existing === undefined) found.set(feature, { wave, bands: [band] });
    else if (!existing.bands.includes(band)) existing.bands.push(band);
  };
  for (const count of COUNTY_G2_BANDS) {
    if (count === 300) {
      // N=300 uses the same feature selection pipeline from its definition (county-home-1's static
      // capacity 40 currently overflows at 41 residents in createTownManifest).
      const definition = countyTownG2DefinitionFor(300);
      for (const key of enabledW1FeaturesOfDefinition(definition)) record(key, 'w1', count);
      for (const key of enabledW2aFeaturesOfDefinition(definition)) record(key, 'w2a', count);
      for (const key of enabledW2bFeaturesOfDefinition(definition)) record(key, 'w2b', count);
      for (const key of enabledW3FeaturesOfDefinition(definition)) record(key, 'w3', count);
      for (const key of enabledW4FeaturesOfDefinition(definition)) record(key, 'w4', count);
      for (const key of enabledG2FeaturesOf(definition)) record(key, 'g2', count);
      for (const key of enabledIndustryFeaturesOfDefinition(definition))
        record(key, 'industry', count);
      record('social-need-v1', 'social-lab', count);
      if (definition.gen2?.governance !== undefined) record('town-voice-v1', 'g2', count);
      continue;
    }
    const manifest = createTownManifest({
      profile: 'county-g2',
      count,
      ...townV2LifeFeatures(1),
      vitality: true,
      appointments: true,
      socialNeed: true,
    });
    for (const key of manifest.enabledW1Features ?? []) record(key, 'w1', count);
    for (const key of manifest.enabledW2aFeatures ?? []) record(key, 'w2a', count);
    for (const key of manifest.enabledW2bFeatures ?? []) record(key, 'w2b', count);
    for (const key of manifest.enabledW3Features ?? []) record(key, 'w3', count);
    for (const key of manifest.enabledW4Features ?? []) record(key, 'w4', count);
    for (const key of manifest.enabledW5Features ?? []) record(key, 'w5', count);
    for (const key of manifest.enabledG2Features ?? []) record(key, 'g2', count);
    for (const key of manifest.enabledIndustryFeatures ?? []) record(key, 'industry', count);
    if (manifest.townDefinition?.gen2?.governance !== undefined)
      record('town-voice-v1', 'g2', count);
    if (manifest.policy.appointments !== undefined) record('appointments-v1', 'social-lab', count);
    if (manifest.policy.socialNeed !== undefined) record('social-need-v1', 'social-lab', count);
    if (manifest.policy.tieredHistory !== undefined)
      record('tiered-history-v1', 'social-lab', count);
  }
  return [...found.entries()].map(([feature, info]) => ({
    feature,
    wave: info.wave,
    bands: info.bands,
  }));
}

export type Gen2FeatureWiringAuditReport = {
  readonly enabled: readonly EnabledCountyG2Feature[];
  readonly wired: readonly WiredGen2Feature[];
  readonly gaps: readonly KnownGen2WiringGap[];
  /** Enabled in county-g2 manifest, but in neither WIRED_GEN2_FEATURES nor KNOWN_GEN2_WIRING_GAPS. */
  readonly unregistered: readonly EnabledCountyG2Feature[];
  /** Present in both WIRED_GEN2_FEATURES and KNOWN_GEN2_WIRING_GAPS. */
  readonly overlap: readonly string[];
  /** Listed in WIRED_GEN2_FEATURES, but no longer enabled in any county-g2 band. */
  readonly staleWired: readonly string[];
  /** Wiring evidence that points to a forbidden/missing file or fails pattern check. */
  readonly invalidEvidence: readonly string[];
  /** Listed in KNOWN_GEN2_WIRING_GAPS, but no longer enabled in any county-g2 band (remove from table!). */
  readonly staleGaps: readonly string[];
  /** Listed in KNOWN_GEN2_WIRING_GAPS, but a repairedCheck now matches production code (graduate to WIRED!). */
  readonly repairedGaps: readonly string[];
  /** Deferred by ROI, yet enabled in a county-g2 band (turn it off, or wire it and move it). */
  readonly deferredButEnabled: readonly string[];
  /** Registered Industry S0 features that are supposed to stay off in every county-g2 band. */
  readonly plannedOffButEnabled: readonly string[];
};

function readCached(
  cache: Map<string, string | null>,
  repoRoot: string,
  rel: string,
): string | null {
  if (cache.has(rel)) return cache.get(rel)!;
  const full = resolve(repoRoot, rel);
  const content = existsSync(full) ? readFileSync(full, 'utf8') : null;
  cache.set(rel, content);
  return content;
}

/**
 * Audit every enabled `county-g2` switch against `WIRED_GEN2_FEATURES` and `KNOWN_GEN2_WIRING_GAPS`.
 */
export function auditGen2FeatureWiring(repoRoot: string): Gen2FeatureWiringAuditReport {
  const enabled = enabledFeaturesOfCountyG2();
  const enabledSet = new Set(enabled.map((e) => e.feature));
  const wiredMap = new Map(WIRED_GEN2_FEATURES.map((entry) => [entry.feature, entry]));
  const gapMap = new Map(KNOWN_GEN2_WIRING_GAPS.map((entry) => [entry.feature, entry]));
  const files = new Map<string, string | null>();

  const overlap = [...wiredMap.keys()].filter((key) => gapMap.has(key));
  const unregistered = enabled.filter(
    (entry) => !wiredMap.has(entry.feature) && !gapMap.has(entry.feature),
  );
  const staleWired = [...wiredMap.keys()].filter((key) => !enabledSet.has(key));
  const staleGaps = [...gapMap.keys()].filter((key) => !enabledSet.has(key));

  const invalidEvidence: string[] = [];
  for (const entry of WIRED_GEN2_FEATURES) {
    if (entry.evidence.length === 0) {
      invalidEvidence.push(`${entry.feature}: must declare at least one production evidence site`);
      continue;
    }
    for (const ev of entry.evidence) {
      if (FORBIDDEN_EVIDENCE_PATH.test(ev.file)) {
        invalidEvidence.push(`${entry.feature}: forbidden evidence path ${ev.file}`);
        continue;
      }
      if (ev.kind === 'cadence' && !ALLOWED_CADENCE_FILES.has(ev.file)) {
        invalidEvidence.push(
          `${entry.feature}: cadence evidence must live in a cadence file (${ev.file})`,
        );
        continue;
      }
      if (ev.kind === 'g2-menu' && !ALLOWED_G2_MENU_FILES.has(ev.file)) {
        invalidEvidence.push(
          `${entry.feature}: g2-menu evidence must live in affordances/ (${ev.file})`,
        );
        continue;
      }
      if (ev.kind === 'g2-tool' && !ALLOWED_G2_TOOL_FILES.has(ev.file)) {
        invalidEvidence.push(
          `${entry.feature}: g2-tool evidence must live in residentAgentToolsG2.ts (${ev.file})`,
        );
        continue;
      }
      const source = readCached(files, repoRoot, ev.file);
      if (source === null) {
        invalidEvidence.push(`${entry.feature}: missing file ${ev.file}`);
      } else if (!ev.pattern.test(source)) {
        invalidEvidence.push(
          `${entry.feature}: pattern ${String(ev.pattern)} not found in ${ev.file}`,
        );
      }
    }
  }

  const repairedGaps: string[] = [];
  for (const gap of KNOWN_GEN2_WIRING_GAPS) {
    for (const check of gap.repairedChecks) {
      const source = readCached(files, repoRoot, check.file);
      if (source !== null && check.pattern.test(source)) {
        repairedGaps.push(`${gap.feature}: ${check.description} (${check.file})`);
      }
    }
  }

  // Following is a manifest policy, not a wave key: read it from the bands' manifests.
  const followOn = COUNTY_G2_BANDS.filter((count) => count !== 300).some(
    (count) =>
      createTownManifest({ profile: 'county-g2', count, ...townV2LifeFeatures(1) }).policy
        .follow !== undefined,
  );
  const deferredButEnabled = DEFERRED_BY_ROI_GEN2_FEATURES.map((d) => d.feature).filter(
    (feature) => enabledSet.has(feature) || (feature === 'resident-follow-v1' && followOn),
  );
  const plannedOffButEnabled = PLANNED_OFF_GEN2_FEATURES.map((entry) => entry.feature).filter(
    (feature) => enabledSet.has(feature),
  );
  return {
    deferredButEnabled,
    plannedOffButEnabled,
    enabled,
    wired: WIRED_GEN2_FEATURES,
    gaps: KNOWN_GEN2_WIRING_GAPS,
    unregistered,
    overlap,
    staleWired,
    invalidEvidence,
    staleGaps,
    repairedGaps,
  };
}
