/**
 * `society-observation-v1`: what the observer's read side is allowed to hand to a viewer.
 *
 * This is a presentation contract, not a second world model. Everything in it is derived from the
 * neutral fact stream (`observation-facts-v1`), from the body's activity stages and from operations
 * metadata (wake and request records). It never holds a projection, never a decision and never a
 * "should". Two rules the shape itself enforces:
 *
 * - **Shown is a fact.** A person's place and activity stage come from committed facts and the
 *   body's own stages, never from a model's account of itself. Original words are quoted, tagged
 *   `resident-original-words`, and carry the fact id they belong to; they are never paraphrased
 *   into state.
 * - **Two sources, never one table.** World facts (facts, frames, places) and operations metadata
 *   (the `brains` layer) are separate branches of the document. A wake count is not a world fact;
 *   a trade is not a request.
 *
 * The document is a pure value: the same journal and the same frame interval produce the same
 * bytes. A live view and a replay frame are the same shape, so the front-end has one renderer.
 */
import { OBSERVATION_ACTIVITY_STAGES, OBSERVATION_FACTS_VERSION } from './observationFacts';
import type { ObservationActivityStage, ObservationParty } from './observationFacts';
import {
  OBSERVATION_FLOW_SECTORS,
  OBSERVATION_SECTORS,
  type ObservationFlowSector,
  type ObservationSector,
} from './sectors';
import {
  checked,
  expectArray,
  expectEnum,
  expectNumber,
  expectRecord,
  expectString,
  optionalNumber,
  optionalString,
} from './validation';

export const SOCIETY_OBSERVATION_VERSION = 'society-observation-v1' as const;
export type SocietyObservationVersion = typeof SOCIETY_OBSERVATION_VERSION;

/** Where the document came from; a fixture must never be mistaken for a live run. */
export const SOCIETY_OBSERVATION_EVIDENCE = [
  'scripted-fixture',
  'scripted-town',
  'live-town',
  'replay',
] as const;
export type SocietyObservationEvidence = (typeof SOCIETY_OBSERVATION_EVIDENCE)[number];

export type SocietyObservationMode = 'live' | 'replay';

/** Residents and the short-lived visitors of a later wave are never merged into one count. */
export const SOCIETY_RESIDENT_CATEGORIES = ['resident', 'visitor'] as const;
export type SocietyResidentCategory = (typeof SOCIETY_RESIDENT_CATEGORIES)[number];

/** The attribution a quote always carries, so a panel cannot present it as its own summary. */
export const SOCIETY_QUOTE_ATTRIBUTION = 'resident-original-words' as const;

export type SocietyObservationVersionInfo = {
  readonly contract: SocietyObservationVersion;
  /** Which fact contract fed this document. */
  readonly facts: typeof OBSERVATION_FACTS_VERSION;
  readonly schema: 1;
};

export type SocietyObservationMeta = {
  readonly townId: string;
  readonly seed: string;
  readonly manifestDigest: string;
  readonly definitionId?: string;
  readonly definitionDigest?: string;
  /** Only the policy versions the town actually recorded; absent means "not recorded". */
  readonly policyVersions: Readonly<Record<string, string>>;
  readonly evidence: SocietyObservationEvidence;
  readonly mode: SocietyObservationMode;
  /** Simulation clock of the last frame, in milliseconds. */
  readonly simulationTime: number;
  readonly revision: number;
  /** Replay keyframe spacing; absent for a single live frame. */
  readonly frameIntervalMs?: number;
  /**
   * What the replayed timeline contains: the total committed records, the simulated span and the
   * commits whose state was kept as a keyframe. It is metadata about the replay, never a second
   * projection.
   */
  readonly timeline?: {
    readonly commits: number;
    readonly from: number;
    readonly to: number;
    readonly keyframes: readonly { readonly commit: number; readonly at: number }[];
  };
  /** Operations metadata: who drove the residents, and on which model. */
  readonly generatedWith?: {
    readonly driver?: string;
    readonly model?: string;
  };
};

export type SocietyOverview = {
  readonly population: { readonly residents: number; readonly visitors: number };
  readonly enterprises: {
    readonly open: number;
    readonly founded: number;
    readonly closed: number;
    readonly bankrupt: number;
  };
  readonly moneySupply: number;
  readonly currency: string;
  readonly trades: { readonly total: number; readonly insideTown: number };
  readonly speech: { readonly inPerson: number; readonly directMessages: number };
};

/** One person on the map at one moment. */
export type SocietyPersonFrame = {
  readonly residentId: string;
  readonly displayName?: string;
  readonly category: SocietyResidentCategory;
  readonly locationId: string;
  readonly activity: {
    readonly stage: ObservationActivityStage;
    readonly since: number;
    readonly detail?: string;
  };
  /** Only from the body's recorded physiology; omitted when the town records none. */
  readonly physiology?: {
    readonly energy: number;
    readonly satiety: number;
    readonly health: number;
  };
  readonly mood?: { readonly mood: number; readonly stress: number };
};

export type SocietyPlaceFrame = {
  readonly locationId: string;
  readonly present: number;
  readonly arrivals: number;
};

/** One keyframe of the timeline: everybody's place and stage, and each place's foot traffic. */
export type SocietyObservationFrame = {
  readonly at: number;
  readonly commit: number;
  readonly people: readonly SocietyPersonFrame[];
  readonly places: readonly SocietyPlaceFrame[];
};

export type SocietyFootTrafficPoint = {
  readonly at: number;
  readonly arrivals: number;
  readonly present: number;
};

export type SocietyPlaceObservation = {
  readonly locationId: string;
  readonly displayName?: string;
  readonly kind: string;
  readonly mapPosition?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly present: number;
  readonly traffic: readonly SocietyFootTrafficPoint[];
  /** A residence is not a public place: its arrivals stay out of the footfall concentration. */
  readonly residential: boolean;
};

export type SocietySectorBalance = {
  readonly sector: ObservationFlowSector;
  readonly balance: number;
  readonly inflow: number;
  readonly outflow: number;
};

/** A flow between two of the five sectors; `residual` is named, never hidden inside a neighbour. */
export type SocietyMoneyFlow = {
  readonly from: ObservationFlowSector | 'residual';
  readonly to: ObservationFlowSector | 'residual';
  readonly amount: number;
  readonly count: number;
};

/**
 * The five-sector money map. `residual` names domestic accounts the five sectors do not cover
 * (public-service custodians, collectives, estates); a nonzero residual is reported as its own
 * finding, not folded away. `conservation` states the accounting the observer checked.
 */
export type SocietyMoneyFlowMatrix = {
  readonly currency: string;
  readonly window: { readonly from: number; readonly to: number };
  readonly sectors: readonly SocietySectorBalance[];
  readonly flows: readonly SocietyMoneyFlow[];
  readonly monetaryAuthority: {
    readonly injections: number;
    readonly withdrawals: number;
    readonly net: number;
  };
  readonly residual: {
    readonly amount: number;
    readonly accounts: readonly {
      readonly sector: ObservationSector;
      readonly accountId: string;
      readonly balance: number;
    }[];
  };
  readonly conservation: {
    readonly moneySupply: number;
    readonly circulatingAccounts: number;
    readonly boundaryNet: number;
    readonly monetaryAuthorityNet: number;
    readonly reconciled: boolean;
  };
};

/**
 * The brain layer: what the town spent to think, from operations metadata only. Wake reasons and
 * request counts are reported per simulated resident-day; a rate with no resident-days is `null`,
 * never 0. Numbers that were extrapolated rather than measured are marked `extrapolated`.
 */
export type SocietyBrainLayer = {
  /**
   * False when no operations-metadata ACL was injected: the zeroes describe "not read", not a
   * measured zero. Absent on documents produced by a wired layer.
   */
  readonly available?: boolean;
  readonly window: { readonly from: number; readonly to: number };
  readonly residentDays: number;
  readonly wakes: {
    readonly total: number;
    readonly byReason: readonly { readonly reason: string; readonly count: number }[];
    readonly perResidentDay: number | null;
  };
  readonly requests: {
    readonly total: number;
    readonly perResidentDay: number | null;
    readonly rejected: number;
    readonly rejectionReasons: readonly {
      readonly reason: string;
      readonly count: number;
    }[];
  };
  readonly byCategory: readonly {
    readonly category: SocietyResidentCategory;
    readonly residentDays: number;
    readonly wakes: number;
    readonly requests: number;
  }[];
  readonly tokens?: {
    readonly prompt?: number;
    readonly completion?: number;
    readonly cacheHit?: number;
  };
  readonly extrapolated?: boolean;
};

export type SocietyTimelineEntry = {
  readonly at: number;
  readonly until?: number;
  readonly kind: 'activity' | 'fact';
  readonly label: string;
  readonly factId?: string;
  readonly locationId?: string;
};

export type SocietyLedgerLine = {
  readonly at: number;
  readonly direction: 'in' | 'out';
  readonly amount: number;
  readonly currency: string;
  readonly counterparty: ObservationParty;
  readonly description?: string;
  readonly factId?: string;
};

export type SocietyRelationshipKind =
  | 'partner'
  | 'kin'
  | 'employer'
  | 'employee'
  | 'customer'
  | 'counterparty'
  | 'message'
  | 'review'
  | 'follow'
  | 'other';
export const SOCIETY_RELATIONSHIP_KINDS = [
  'partner',
  'kin',
  'employer',
  'employee',
  'customer',
  'counterparty',
  'message',
  'review',
  'follow',
  'other',
] as const;

export type SocietyRelationship = {
  readonly otherId: string;
  readonly kind: SocietyRelationshipKind;
  readonly count: number;
  readonly factIds: readonly string[];
};

export type SocietyQuote = {
  readonly at: number;
  readonly authorId: string;
  readonly channel: 'in-person' | 'direct-message' | 'public-post' | 'review';
  /** The resident's own text, exactly as recorded. */
  readonly text: string;
  readonly factId: string;
  readonly attribution: typeof SOCIETY_QUOTE_ATTRIBUTION;
};

/** One resident, one day: what they did, what moved, who they dealt with, what they said. */
export type SocietyResidentCard = {
  readonly residentId: string;
  readonly displayName?: string;
  readonly category: SocietyResidentCategory;
  readonly day: {
    readonly from: number;
    readonly to: number;
    readonly timeline: readonly SocietyTimelineEntry[];
    readonly ledger: readonly SocietyLedgerLine[];
    readonly relationships: readonly SocietyRelationship[];
    readonly quotes: readonly SocietyQuote[];
  };
};

export type SocietyObservationDocument = {
  readonly version: SocietyObservationVersionInfo;
  readonly meta: SocietyObservationMeta;
  readonly overview: SocietyOverview;
  readonly frames: readonly SocietyObservationFrame[];
  readonly places: readonly SocietyPlaceObservation[];
  readonly moneyFlow: SocietyMoneyFlowMatrix;
  readonly brains: SocietyBrainLayer;
  readonly residents: readonly SocietyResidentCard[];
};

type Record_ = Record<string, unknown>;

function windowOf(record: Record_, path: string) {
  const window = expectRecord(record.window, `${path}.window`);
  return rangeOf(window, `${path}.window`);
}

function rangeOf(record: Record_, path: string) {
  const from = expectNumber(record, 'from', path, { minimum: 0 });
  const to = expectNumber(record, 'to', path, { minimum: 0 });
  if (to < from) throw new Error(`invalid-contract:${path}:expected-to-at-or-after-from`);
  return { from, to };
}

function version(value: unknown): SocietyObservationVersionInfo {
  const record = expectRecord(value, 'society-observation.version');
  const contract = expectString(record, 'contract', 'society-observation.version');
  if (contract !== SOCIETY_OBSERVATION_VERSION)
    throw new Error(
      `invalid-contract:society-observation.version.contract:expected-${SOCIETY_OBSERVATION_VERSION}`,
    );
  const facts = expectString(record, 'facts', 'society-observation.version');
  if (facts !== OBSERVATION_FACTS_VERSION)
    throw new Error(
      `invalid-contract:society-observation.version.facts:expected-${OBSERVATION_FACTS_VERSION}`,
    );
  expectNumber(record, 'schema', 'society-observation.version', { integer: true, minimum: 1 });
  return checked<SocietyObservationVersionInfo>(record);
}

function meta(value: unknown): SocietyObservationMeta {
  const path = 'society-observation.meta';
  const record = expectRecord(value, path);
  expectString(record, 'townId', path, { nonEmpty: true });
  expectString(record, 'seed', path, { nonEmpty: true });
  expectString(record, 'manifestDigest', path, { nonEmpty: true });
  optionalString(record, 'definitionId', path, { nonEmpty: true });
  optionalString(record, 'definitionDigest', path, { nonEmpty: true });
  const policyVersions = expectRecord(record.policyVersions, `${path}.policyVersions`);
  for (const [name, policy] of Object.entries(policyVersions))
    if (typeof policy !== 'string')
      throw new Error(`invalid-contract:${path}.policyVersions.${name}:expected-string`);
  expectEnum(record, 'evidence', path, SOCIETY_OBSERVATION_EVIDENCE);
  expectEnum(record, 'mode', path, ['live', 'replay'] as const);
  expectNumber(record, 'simulationTime', path, { integer: true, minimum: 0 });
  expectNumber(record, 'revision', path, { integer: true, minimum: 0 });
  optionalNumber(record, 'frameIntervalMs', path, { integer: true, minimum: 1 });
  if (record.timeline !== undefined) {
    const timeline = expectRecord(record.timeline, `${path}.timeline`);
    expectNumber(timeline, 'commits', `${path}.timeline`, { integer: true, minimum: 0 });
    rangeOf(timeline, `${path}.timeline`);
    expectArray(timeline, 'keyframes', `${path}.timeline`, (entry, entryPath) => {
      const keyframe = expectRecord(entry, entryPath);
      expectNumber(keyframe, 'commit', entryPath, { integer: true, minimum: 0 });
      expectNumber(keyframe, 'at', entryPath, { integer: true, minimum: 0 });
      return keyframe;
    });
  }
  if (record.generatedWith !== undefined) {
    const generatedWith = expectRecord(record.generatedWith, `${path}.generatedWith`);
    optionalString(generatedWith, 'driver', `${path}.generatedWith`);
    optionalString(generatedWith, 'model', `${path}.generatedWith`);
  }
  return checked<SocietyObservationMeta>(record);
}

function overview(value: unknown): SocietyOverview {
  const path = 'society-observation.overview';
  const record = expectRecord(value, path);
  const population = expectRecord(record.population, `${path}.population`);
  expectNumber(population, 'residents', `${path}.population`, { integer: true, minimum: 0 });
  expectNumber(population, 'visitors', `${path}.population`, { integer: true, minimum: 0 });
  const enterprises = expectRecord(record.enterprises, `${path}.enterprises`);
  for (const key of ['open', 'founded', 'closed', 'bankrupt'] as const)
    expectNumber(enterprises, key, `${path}.enterprises`, { integer: true, minimum: 0 });
  expectNumber(record, 'moneySupply', path);
  expectString(record, 'currency', path, { nonEmpty: true });
  const trades = expectRecord(record.trades, `${path}.trades`);
  expectNumber(trades, 'total', `${path}.trades`, { integer: true, minimum: 0 });
  expectNumber(trades, 'insideTown', `${path}.trades`, { integer: true, minimum: 0 });
  const speech = expectRecord(record.speech, `${path}.speech`);
  expectNumber(speech, 'inPerson', `${path}.speech`, { integer: true, minimum: 0 });
  expectNumber(speech, 'directMessages', `${path}.speech`, { integer: true, minimum: 0 });
  return checked<SocietyOverview>(record);
}

function person(value: unknown, path: string): SocietyPersonFrame {
  const record = expectRecord(value, path);
  expectString(record, 'residentId', path, { nonEmpty: true });
  optionalString(record, 'displayName', path);
  expectEnum(record, 'category', path, SOCIETY_RESIDENT_CATEGORIES);
  expectString(record, 'locationId', path, { nonEmpty: true });
  const activity = expectRecord(record.activity, `${path}.activity`);
  expectEnum(activity, 'stage', `${path}.activity`, OBSERVATION_ACTIVITY_STAGES);
  expectNumber(activity, 'since', `${path}.activity`, { integer: true, minimum: 0 });
  optionalString(activity, 'detail', `${path}.activity`);
  if (record.physiology !== undefined) {
    const physiology = expectRecord(record.physiology, `${path}.physiology`);
    for (const key of ['energy', 'satiety', 'health'] as const)
      expectNumber(physiology, key, `${path}.physiology`);
  }
  if (record.mood !== undefined) {
    const mood = expectRecord(record.mood, `${path}.mood`);
    expectNumber(mood, 'mood', `${path}.mood`);
    expectNumber(mood, 'stress', `${path}.mood`);
  }
  return checked<SocietyPersonFrame>(record);
}

function placeFrame(value: unknown, path: string): SocietyPlaceFrame {
  const record = expectRecord(value, path);
  expectString(record, 'locationId', path, { nonEmpty: true });
  expectNumber(record, 'present', path, { integer: true, minimum: 0 });
  expectNumber(record, 'arrivals', path, { integer: true, minimum: 0 });
  return checked<SocietyPlaceFrame>(record);
}

function frame(value: unknown, path: string): SocietyObservationFrame {
  const record = expectRecord(value, path);
  expectNumber(record, 'at', path, { integer: true, minimum: 0 });
  expectNumber(record, 'commit', path, { integer: true, minimum: 0 });
  expectArray(record, 'people', path, person);
  expectArray(record, 'places', path, placeFrame);
  return checked<SocietyObservationFrame>(record);
}

function place(value: unknown, path: string): SocietyPlaceObservation {
  const record = expectRecord(value, path);
  expectString(record, 'locationId', path, { nonEmpty: true });
  optionalString(record, 'displayName', path);
  expectString(record, 'kind', path, { nonEmpty: true });
  if (record.mapPosition !== undefined) {
    const position = expectRecord(record.mapPosition, `${path}.mapPosition`);
    for (const key of ['x', 'y', 'width', 'height'] as const)
      expectNumber(position, key, `${path}.mapPosition`, { minimum: 0 });
  }
  expectNumber(record, 'present', path, { integer: true, minimum: 0 });
  expectArray(record, 'traffic', path, (entry, entryPath) => {
    const point = expectRecord(entry, entryPath);
    expectNumber(point, 'at', entryPath, { integer: true, minimum: 0 });
    expectNumber(point, 'arrivals', entryPath, { integer: true, minimum: 0 });
    expectNumber(point, 'present', entryPath, { integer: true, minimum: 0 });
    return point;
  });
  if (typeof record.residential !== 'boolean')
    throw new Error(`invalid-contract:${path}.residential:expected-boolean`);
  return checked<SocietyPlaceObservation>(record);
}

function moneyFlow(value: unknown): SocietyMoneyFlowMatrix {
  const path = 'society-observation.moneyFlow';
  const record = expectRecord(value, path);
  expectString(record, 'currency', path, { nonEmpty: true });
  windowOf(record, path);
  expectArray(record, 'sectors', path, (entry, entryPath) => {
    const sector = expectRecord(entry, entryPath);
    expectEnum(sector, 'sector', entryPath, OBSERVATION_FLOW_SECTORS);
    for (const key of ['balance', 'inflow', 'outflow'] as const)
      expectNumber(sector, key, entryPath);
    return sector;
  });
  expectArray(record, 'flows', path, (entry, entryPath) => {
    const flow = expectRecord(entry, entryPath);
    for (const key of ['from', 'to'] as const)
      expectEnum(flow, key, entryPath, [...OBSERVATION_FLOW_SECTORS, 'residual'] as const);
    expectNumber(flow, 'amount', entryPath, { minimum: 0 });
    expectNumber(flow, 'count', entryPath, { integer: true, minimum: 0 });
    return flow;
  });
  const authority = expectRecord(record.monetaryAuthority, `${path}.monetaryAuthority`);
  for (const key of ['injections', 'withdrawals', 'net'] as const)
    expectNumber(authority, key, `${path}.monetaryAuthority`);
  const residual = expectRecord(record.residual, `${path}.residual`);
  expectNumber(residual, 'amount', `${path}.residual`);
  expectArray(residual, 'accounts', `${path}.residual`, (entry, entryPath) => {
    const account = expectRecord(entry, entryPath);
    expectEnum(account, 'sector', entryPath, OBSERVATION_SECTORS);
    expectString(account, 'accountId', entryPath, { nonEmpty: true });
    expectNumber(account, 'balance', entryPath);
    return account;
  });
  const conservation = expectRecord(record.conservation, `${path}.conservation`);
  for (const key of [
    'moneySupply',
    'circulatingAccounts',
    'boundaryNet',
    'monetaryAuthorityNet',
  ] as const)
    expectNumber(conservation, key, `${path}.conservation`);
  if (typeof conservation.reconciled !== 'boolean')
    throw new Error(`invalid-contract:${path}.conservation.reconciled:expected-boolean`);
  return checked<SocietyMoneyFlowMatrix>(record);
}

function brains(value: unknown): SocietyBrainLayer {
  const path = 'society-observation.brains';
  const record = expectRecord(value, path);
  if (record.available !== undefined && typeof record.available !== 'boolean')
    throw new Error(`invalid-contract:${path}.available:expected-boolean`);
  windowOf(record, path);
  expectNumber(record, 'residentDays', path, { minimum: 0 });
  const wakes = expectRecord(record.wakes, `${path}.wakes`);
  expectNumber(wakes, 'total', `${path}.wakes`, { integer: true, minimum: 0 });
  expectArray(wakes, 'byReason', `${path}.wakes`, (entry, entryPath) => {
    const reason = expectRecord(entry, entryPath);
    expectString(reason, 'reason', entryPath, { nonEmpty: true });
    expectNumber(reason, 'count', entryPath, { integer: true, minimum: 0 });
    return reason;
  });
  if (wakes.perResidentDay !== null)
    expectNumber(wakes, 'perResidentDay', `${path}.wakes`, { minimum: 0 });
  const requests = expectRecord(record.requests, `${path}.requests`);
  expectNumber(requests, 'total', `${path}.requests`, { integer: true, minimum: 0 });
  expectNumber(requests, 'rejected', `${path}.requests`, { integer: true, minimum: 0 });
  if (requests.perResidentDay !== null)
    expectNumber(requests, 'perResidentDay', `${path}.requests`, { minimum: 0 });
  expectArray(requests, 'rejectionReasons', `${path}.requests`, (entry, entryPath) => {
    const reason = expectRecord(entry, entryPath);
    expectString(reason, 'reason', entryPath, { nonEmpty: true });
    expectNumber(reason, 'count', entryPath, { integer: true, minimum: 0 });
    return reason;
  });
  expectArray(record, 'byCategory', path, (entry, entryPath) => {
    const category = expectRecord(entry, entryPath);
    expectEnum(category, 'category', entryPath, SOCIETY_RESIDENT_CATEGORIES);
    for (const key of ['residentDays', 'wakes', 'requests'] as const)
      expectNumber(category, key, entryPath, { minimum: 0 });
    return category;
  });
  if (record.tokens !== undefined) {
    const tokens = expectRecord(record.tokens, `${path}.tokens`);
    for (const key of ['prompt', 'completion', 'cacheHit'] as const)
      optionalNumber(tokens, key, `${path}.tokens`, { minimum: 0 });
  }
  if (record.extrapolated !== undefined && typeof record.extrapolated !== 'boolean')
    throw new Error(`invalid-contract:${path}.extrapolated:expected-boolean`);
  return checked<SocietyBrainLayer>(record);
}

function card(value: unknown, path: string): SocietyResidentCard {
  const record = expectRecord(value, path);
  expectString(record, 'residentId', path, { nonEmpty: true });
  optionalString(record, 'displayName', path);
  expectEnum(record, 'category', path, SOCIETY_RESIDENT_CATEGORIES);
  const day = expectRecord(record.day, `${path}.day`);
  rangeOf(day, `${path}.day`);
  expectArray(day, 'timeline', `${path}.day`, (entry, entryPath) => {
    const item = expectRecord(entry, entryPath);
    expectNumber(item, 'at', entryPath, { integer: true, minimum: 0 });
    optionalNumber(item, 'until', entryPath, { integer: true, minimum: 0 });
    expectEnum(item, 'kind', entryPath, ['activity', 'fact'] as const);
    expectString(item, 'label', entryPath, { nonEmpty: true });
    optionalString(item, 'factId', entryPath, { nonEmpty: true });
    optionalString(item, 'locationId', entryPath, { nonEmpty: true });
    return item;
  });
  expectArray(day, 'ledger', `${path}.day`, (entry, entryPath) => {
    const line = expectRecord(entry, entryPath);
    expectNumber(line, 'at', entryPath, { integer: true, minimum: 0 });
    expectEnum(line, 'direction', entryPath, ['in', 'out'] as const);
    expectNumber(line, 'amount', entryPath, { minimum: 0 });
    expectString(line, 'currency', entryPath, { nonEmpty: true });
    const party = expectRecord(line.counterparty, `${entryPath}.counterparty`);
    expectEnum(party, 'sector', `${entryPath}.counterparty`, OBSERVATION_SECTORS);
    optionalString(party, 'id', `${entryPath}.counterparty`, { nonEmpty: true });
    optionalString(line, 'description', entryPath);
    optionalString(line, 'factId', entryPath, { nonEmpty: true });
    return line;
  });
  expectArray(day, 'relationships', `${path}.day`, (entry, entryPath) => {
    const relationship = expectRecord(entry, entryPath);
    expectString(relationship, 'otherId', entryPath, { nonEmpty: true });
    expectEnum(relationship, 'kind', entryPath, SOCIETY_RELATIONSHIP_KINDS);
    expectNumber(relationship, 'count', entryPath, { integer: true, minimum: 0 });
    const factIds = relationship.factIds;
    if (!Array.isArray(factIds))
      throw new Error(`invalid-contract:${entryPath}.factIds:expected-array`);
    for (const [index, factId] of factIds.entries())
      if (typeof factId !== 'string')
        throw new Error(`invalid-contract:${entryPath}.factIds[${index}]:expected-string`);
    return relationship;
  });
  expectArray(day, 'quotes', `${path}.day`, (entry, entryPath) => {
    const quote = expectRecord(entry, entryPath);
    expectNumber(quote, 'at', entryPath, { integer: true, minimum: 0 });
    expectString(quote, 'authorId', entryPath, { nonEmpty: true });
    expectEnum(quote, 'channel', entryPath, [
      'in-person',
      'direct-message',
      'public-post',
      'review',
    ] as const);
    expectString(quote, 'text', entryPath);
    expectString(quote, 'factId', entryPath, { nonEmpty: true });
    const attribution = expectString(quote, 'attribution', entryPath);
    if (attribution !== SOCIETY_QUOTE_ATTRIBUTION)
      throw new Error(
        `invalid-contract:${entryPath}.attribution:expected-${SOCIETY_QUOTE_ATTRIBUTION}`,
      );
    return quote;
  });
  return checked<SocietyResidentCard>(record);
}

/**
 * Structural validation for an observation document. Throws `invalid-contract:<path>:<what>` on
 * the first problem; unknown properties are accepted.
 */
export function parseSocietyObservationDocument(value: unknown): SocietyObservationDocument {
  const record = expectRecord(value, 'society-observation');
  version(record.version);
  meta(record.meta);
  overview(record.overview);
  expectArray(record, 'frames', 'society-observation', frame);
  expectArray(record, 'places', 'society-observation', place);
  moneyFlow(record.moneyFlow);
  brains(record.brains);
  const residents = expectArray(record, 'residents', 'society-observation', card);
  const seen = new Set<string>();
  for (const [index, resident] of residents.entries()) {
    if (seen.has(resident.residentId))
      throw new Error(
        `invalid-contract:society-observation.residents[${index}]:duplicate-resident:${resident.residentId}`,
      );
    seen.add(resident.residentId);
  }
  return checked<SocietyObservationDocument>(record);
}

/** True when the value is a valid document; never throws. */
export function isSocietyObservationDocument(value: unknown): value is SocietyObservationDocument {
  try {
    parseSocietyObservationDocument(value);
    return true;
  } catch {
    return false;
  }
}
