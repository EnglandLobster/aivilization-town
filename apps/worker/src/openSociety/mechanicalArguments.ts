import {
  controlVersion,
  personallyControls,
  type ResourcePrincipal,
} from '@aivilization/authority';
import { enterpriseController, enterpriseControlVersion } from '@aivilization/enterprise';
import { documentKey } from '@aivilization/information';
import { housingChoiceRevision, housingOccupancyRevision } from '@aivilization/society';
import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import type { OpenSocietyState } from './types';
import { ToolRefusal } from './arguments';
import { digest } from './jsonCommitments';

/**
 * Arguments the system fills when a resident leaves them out, because filling them involves no
 * choice: a fresh ID for a new record, and the current revision of a resource the caller acts on
 * as its own (where a revision only guards against the caller's own stale read). A call that gives
 * them is untouched. What, how much, where, with whom, at what price and for how long stay the
 * resident's to say; a revision that is consent to someone else's exact terms stays required (the
 * classification is in specs/RESIDENT_AGENT_HARNESS_ROUND.md).
 */
type Args = Readonly<Record<string, unknown>>;
/**
 * The current revision; false when the resource exists but is not the caller's own (the revision
 * stays theirs to give); undefined when it is missing or its feature is off, so the capability
 * reports that itself. A missing material resource reads as revision 0, so that the materials
 * domain names what is missing (as `stocks withdraw` always did).
 */
type Lookup = (
  s: OpenSocietyState,
  id: string,
  actorId: string,
  args: Args,
) => number | false | undefined;
type CurrentRevision = {
  /**
   * The argument naming the resource; while it is absent the capability chooses the resource.
   * Absent for what every resident has exactly one of (their housing standard, their residence).
   */
  readonly by?: string;
  /** What the caller must own for the revision to be left out, for the refusal. */
  readonly own: string;
  readonly lookup: Lookup;
};

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const has = <T>(record: Readonly<Record<string, T>> | undefined, id: string) =>
  record && Object.hasOwn(record, id) ? record[id] : undefined;
/** Controlled by the caller in person (not through a collective, enterprise or public grant). */
const mine = (controller: ResourcePrincipal | undefined, actorId: string) =>
  controller?.kind === 'resident' && controller.id === actorId;
const when = (yes: boolean | undefined, revision: number | undefined) =>
  revision === undefined ? undefined : yes ? revision : false;
const stockIsMine = (s: OpenSocietyState, id: string, actorId: string) => {
  const stock = has(s.world.materials?.stocks, id);
  return !!stock && personallyControls(stock, actorId);
};

const ownStock: Lookup = (s, id, actorId) => {
  const stock = has(s.world.materials?.stocks, id);
  return stock ? when(personallyControls(stock, actorId), stock.revision) : 0;
};
const ownStockControl: Lookup = (s, id, actorId) => {
  const stock = has(s.world.materials?.stocks, id);
  return stock ? when(personallyControls(stock, actorId), stock.control.version) : 0;
};
/** A finite source is nobody's offer: its revision only tracks what is left. */
const source: Lookup = (s, id) => {
  const found = has(s.world.materials?.extraction?.sources, id);
  if (!found) throw new ToolRefusal('material-source-not-found');
  return found.revision;
};
/** A batch's terms are fixed when it is made; its revision only tracks progress and who works. */
const listedWork: Lookup = (s, id, actorId) => {
  const job = has(s.world.materials?.productions, id);
  return job ? when(job.workers.includes(actorId), job.revision) : 0;
};
const ownBatch: Lookup = (s, id, actorId) => {
  const job = has(s.world.materials?.productions, id);
  return job ? when(stockIsMine(s, job.stockId, actorId), job.revision) : 0;
};
const ownReservation: Lookup = (s, id, actorId) => {
  const r = has(s.world.materials?.reservations?.records, id);
  return r ? when(stockIsMine(s, r.stockId, actorId), r.revision) : 0;
};
const project = (s: OpenSocietyState, id: string) => has(s.world.premises?.projects, id);
const listedConstruction: Lookup = (s, id, actorId) => {
  const p = project(s, id);
  return when(p?.workers.includes(actorId), p?.revision);
};
const ownConstruction: Lookup = (s, id, actorId) => {
  const p = project(s, id);
  return when(mine(p?.controller, actorId), p?.revision);
};
const building = (s: OpenSocietyState, id: string) => has(s.world.premises?.buildings, id);
const ownBuilding: Lookup = (s, id, actorId) => {
  const b = building(s, id);
  return when(mine(b?.control.controller, actorId), b?.revision);
};
const ownBuildingControl: Lookup = (s, id, actorId) => {
  const b = building(s, id);
  return when(mine(b?.control.controller, actorId), b?.control.version);
};
const ownRegister: Lookup = (s, id, actorId) => {
  const r = has(s.sharedRecords?.registers, id);
  return r && when(personallyControls(r, actorId), r.revision);
};
const coordination = (s: OpenSocietyState) => s.coordination;
const ownProgram: Lookup = (s, id, actorId) => {
  const p = has(coordination(s)?.programs, id);
  return when(p?.ownerId === actorId, p?.revision);
};
const ownSchedule: Lookup = (s, id, actorId) => {
  const v = has(coordination(s)?.schedules, id);
  return when(v?.runnerId === actorId, v?.revision);
};
const ownMandate: Lookup = (s, id, actorId) => {
  const v = has(coordination(s)?.mandates, id);
  return when(v?.principalId === actorId, v?.revision);
};
/** resources offer/cancel/manage: a space, register, group or enterprise you control in person. */
const controlled = (s: OpenSocietyState, kind: unknown, id: string, actorId: string) => {
  if (kind === 'enterprise') {
    const e = has(s.world.enterprises, id);
    if (!e) return undefined;
    if (!mine(enterpriseController(e), actorId)) return false;
    const version = enterpriseControlVersion(e);
    return { revision: version, controlVersion: version };
  }
  const r =
    kind === 'space'
      ? has(s.information.spaces, id)
      : kind === 'register'
        ? has(s.sharedRecords?.registers, id)
        : kind === 'group' && s.communication?.groupControlPolicy
          ? has(s.communication.groups, id)
          : undefined;
  if (!r) return undefined;
  return personallyControls(r, actorId)
    ? { revision: r.revision, controlVersion: controlVersion(r) }
    : false;
};
const ownResource: Lookup = (s, id, actorId, args) => {
  const c = controlled(s, args.kind, id, actorId);
  return c ? c.revision : c;
};
const ownResourceControl: Lookup = (s, id, actorId, args) => {
  const c = controlled(s, args.kind, id, actorId);
  return c ? c.controlVersion : c;
};
const charter = (s: OpenSocietyState, id: string) => has(s.collectives?.charters, id);
const foundedCharter: Lookup = (s, id, actorId) => {
  const c = charter(s, id);
  return when(c?.founderId === actorId, c?.revision);
};
const memberCharter: Lookup = (s, id, actorId) => {
  const c = charter(s, id);
  return when(c?.members.includes(actorId), c?.revision);
};
const ownDocument: Lookup = (s, path, actorId, args) => {
  const d = has(s.information.documents, documentKey(str(args.spaceId), path));
  return when(d?.authorId === actorId, d?.revision);
};
const group = (s: OpenSocietyState, id: string) => has(s.communication?.groups, id);
const ownGroup: Lookup = (s, id, actorId) => {
  const g = group(s, id);
  return g && when(personallyControls(g, actorId), g.revision);
};
const memberGroup: Lookup = (s, id, actorId) => {
  const g = group(s, id);
  return when(g?.members.includes(actorId), g?.revision);
};
/** Withdrawing your own request, or an invitation of a group you control: the group's revision. */
const ownInvitation =
  (kind: 'invite' | 'request'): Lookup =>
  (s, id, actorId) => {
    const i = has(s.communication?.invitations, id);
    const g = i && group(s, i.groupId);
    const yours =
      kind === 'request'
        ? i?.kind === 'request' && i.residentId === actorId
        : i?.kind === 'invite' && !!g && personallyControls(g, actorId);
    return when(yours, g?.revision);
  };
const ownProposal: Lookup = (s, id, actorId) => {
  const p = has(s.collaboration?.proposals, id);
  return when(p?.authorId === actorId, p?.revision);
};
const ownOffer: Lookup = (s, id, actorId) => {
  const o = has(s.world.residentCommerce?.offers, id);
  return when(o?.sellerId === actorId, o?.revision);
};
const ownPaymentRequest: Lookup = (s, id, actorId) => {
  const r = has(s.world.residentCommerce?.requests, id);
  return when(r?.requesterId === actorId, r?.revision);
};
const ownPublicProposal: Lookup = (s, id, actorId) => {
  const p = has(s.world.publicGovernance?.authority.proposals, id);
  return when(p?.authorId === actorId, p?.revision);
};
const ownSession = <T extends { readonly actorId: string; readonly revision: number }>(
  sessions: Readonly<Record<string, T>> | undefined,
  id: string,
  actorId: string,
) => {
  const v = has(sessions, id);
  return when(v?.actorId === actorId, v?.revision);
};
const ownRest: Lookup = (s, id, actorId) => ownSession(s.world.residentRest?.sessions, id, actorId);
const ownStudy: Lookup = (s, id, actorId) =>
  ownSession(s.world.residentStudy?.process.sessions, id, actorId);
const ownLabor: Lookup = (s, id, actorId) => {
  const publicWork = ownSession(s.world.publicLabor?.process.sessions, id, actorId);
  return publicWork !== undefined
    ? publicWork
    : ownSession(s.world.residentLabor?.process.sessions, id, actorId);
};
const ownWageClaim: Lookup = (s, id, actorId) => {
  for (const e of Object.values(s.world.enterprises)) {
    const revision = ownSession(e.earnedPayroll?.claims, id, actorId);
    if (revision !== undefined) return revision;
  }
  return undefined;
};

const entry = (by: string | undefined, own: string, lookup: Lookup): CurrentRevision => ({
  ...(by === undefined ? {} : { by }),
  own,
  lookup,
});
const stock = (by: string) => entry(by, 'stock', ownStock);
const stockHandover = {
  expectedRevision: stock('id'),
  expectedControlVersion: entry('id', 'stock', ownStockControl),
};
const buildingHandover = {
  expectedRevision: entry('id', 'building', ownBuilding),
  expectedControlVersion: entry('id', 'building', ownBuildingControl),
};
const resource = {
  expectedRevision: entry('id', 'resource', ownResource),
  expectedControlVersion: entry('id', 'resource', ownResourceControl),
};
const revision = (by: string, own: string, lookup: Lookup) => ({
  expectedRevision: entry(by, own, lookup),
});
/**
 * Category (a) of the revision classification: the caller acts on a resource they control (or
 * on their own participation, session or claim) and the revision only guards against their own
 * stale read; left out, it is the current one. Every revision not listed here stays required.
 */
const CURRENT_REVISIONS: Readonly<Record<string, Readonly<Record<string, CurrentRevision>>>> = {
  'housing.lower': {
    expectedRevision: entry(undefined, 'housing standard', (s, _id, actorId) =>
      s.world.housingChoice ? housingChoiceRevision(s.world.housingChoice, actorId) : undefined,
    ),
  },
  'housing.leave': {
    expectedRevision: entry(undefined, 'registered residence', (s, _id, actorId) =>
      s.world.housingOccupancy
        ? housingOccupancyRevision(s.world.housingOccupancy, actorId)
        : undefined,
    ),
  },
  'production.gather': {
    expectedRevision: stock('stockId'),
    sourceRevision: entry('sourceId', 'source', source),
  },
  'production.create': { expectedRevision: stock('stockId') },
  'production.start': revision('id', 'work on a batch you are listed on', listedWork),
  'production.leave': revision('id', 'work on a batch you are listed on', listedWork),
  'production.cancel': revision('id', 'stock', ownBatch),
  'stocks.deposit': { expectedRevision: stock('id') },
  'stocks.configure': { expectedRevision: stock('id') },
  'stocks.settle': { expectedRevision: stock('id') },
  'stocks.close': { expectedRevision: stock('id') },
  'stocks.offer': stockHandover,
  'stocks.cancel-offer': stockHandover,
  'construction.start': revision(
    'id',
    'work on construction you are listed on',
    listedConstruction,
  ),
  'construction.leave': revision(
    'id',
    'work on construction you are listed on',
    listedConstruction,
  ),
  'construction.cancel': revision('id', 'construction', ownConstruction),
  'construction.finish': revision('id', 'construction', ownConstruction),
  'premises.configure': revision('id', 'building', ownBuilding),
  'premises.close': revision('id', 'building', ownBuilding),
  'premises.reopen': revision('id', 'building', ownBuilding),
  'premises.offer': buildingHandover,
  'premises.cancel-offer': buildingHandover,
  'materials.reserve': { expectedStockRevision: stock('stockId') },
  'materials.withdraw': revision('id', 'stock', ownReservation),
  'registers.configure': revision('id', 'register', ownRegister),
  'registers.nominate': revision('id', 'register', ownRegister),
  'programs.revise': revision('id', 'program', ownProgram),
  'programs.disable': revision('id', 'program', ownProgram),
  'programs.cancel': revision('id', 'schedule', ownSchedule),
  'mandates.revoke': revision('id', 'mandate', ownMandate),
  'resources.offer': resource,
  'resources.cancel': resource,
  'resources.manage': resource,
  'collectives.withdraw': revision('id', 'pending charter', foundedCharter),
  'collectives.leave': revision('id', 'membership', memberCharter),
  'files.update': revision('path', 'document', ownDocument),
  'files.delete': revision('path', 'document', ownDocument),
  'groups.withdraw-request': revision('id', 'request', ownInvitation('request')),
  'groups.withdraw-invitation': revision('id', 'group', ownInvitation('invite')),
  'groups.transfer': revision('groupId', 'group', ownGroup),
  'groups.close': revision('groupId', 'group', ownGroup),
  'groups.leave': revision('groupId', 'membership', memberGroup),
  'proposals.revise': revision('id', 'proposal', ownProposal),
  'proposals.withdraw': revision('id', 'proposal', ownProposal),
  'offers.withdraw': revision('id', 'offer', ownOffer),
  'offers.reprice': revision('id', 'offer', ownOffer),
  'payments.cancel': revision('id', 'payment request', ownPaymentRequest),
  'governance.withdraw': revision('id', 'proposal', ownPublicProposal),
  'world.stop_rest': revision('id', 'rest', ownRest),
  'world.stop_study': revision('id', 'study session', ownStudy),
  'world.stop_work': revision('id', 'work session', ownLabor),
  'world.claim_wage': revision('id', 'wage claim', ownWageClaim),
};

/**
 * The catalog side of CURRENT_REVISIONS: each listed revision a schema still requires becomes
 * optional and says what leaving it out means. The one table drives both, so they cannot differ.
 */
export function withOptionalRevisions<T extends OpenToolDefinition>(tools: readonly T[]): T[] {
  return tools.map((tool) => {
    const entries = CURRENT_REVISIONS[tool.name] ?? {};
    const optional = Object.keys(entries).filter((a) => tool.inputSchema.required.includes(a));
    if (!optional.length) return tool;
    const properties = { ...tool.inputSchema.properties };
    for (const argument of optional)
      properties[argument] = {
        ...properties[argument]!,
        description: `Revision you read; left out: as it now stands, for your own ${entries[argument]!.own}`,
      };
    return {
      ...tool,
      inputSchema: {
        ...tool.inputSchema,
        properties,
        required: tool.inputSchema.required.filter((r) => !optional.includes(r)),
      },
    };
  });
}

/** Capabilities that make a new record, and the prefix of the ID made when the caller leaves it out. */
const FRESH_IDS: Readonly<Record<string, string>> = {
  'production.gather': 'gather',
  'production.create': 'batch',
  'stocks.create': 'stock',
  'offers.publish': 'offer',
  'orders.create': 'order',
  'payments.request': 'payment',
  'deposits.lock': 'deposit',
  'schedule.remind': 'reminder',
};
/** Stable for the request, so a retried call makes the same ID. */
export function freshId(prefix: string, actorId: string, requestId: string) {
  return `${prefix}-${digest([actorId, requestId]).slice(0, 12)}`;
}

/** Fill the current revisions a call left out, against `s` (the state the call acts on). */
export function withCurrentRevisions(
  s: OpenSocietyState,
  actorId: string,
  name: string,
  args: Args,
): { readonly args: Args; readonly filled: Readonly<Record<string, number>> } {
  const filled: Record<string, number> = {};
  for (const [argument, entry] of Object.entries(CURRENT_REVISIONS[name] ?? {})) {
    if (args[argument] !== undefined || (entry.by !== undefined && args[entry.by] === undefined))
      continue;
    const revision = entry.lookup(
      s,
      entry.by === undefined ? '' : str(args[entry.by]),
      actorId,
      args,
    );
    if (revision === undefined) continue;
    if (revision === false)
      throw new ToolRefusal(
        `${argument}-required: it may be left out only for your own ${entry.own}; read it and give its revision`,
      );
    filled[argument] = revision;
  }
  return Object.keys(filled).length ? { args: { ...args, ...filled }, filled } : { args, filled };
}

/** Every mechanical argument of a call: a fresh ID, then current revisions. */
export function withMechanicalArguments(
  s: OpenSocietyState,
  actorId: string,
  name: string,
  args: Args,
  requestId: string,
): { readonly args: Args; readonly filled: Readonly<Record<string, unknown>> } {
  const prefix = FRESH_IDS[name];
  const id =
    prefix !== undefined && args.id === undefined ? freshId(prefix, actorId, requestId) : '';
  const revisions = withCurrentRevisions(s, actorId, name, id ? { ...args, id } : args);
  const filled = { ...(id ? { id } : {}), ...revisions.filled };
  return { args: revisions.args, filled };
}

/** The result names what the system filled in, so the resident can refer to it later. */
export function withFilled(data: unknown, filled: Readonly<Record<string, unknown>>): unknown {
  if (!Object.keys(filled).length) return data;
  if (data !== null && typeof data === 'object' && !Array.isArray(data)) {
    const own = (data as { filled?: unknown }).filled;
    return {
      ...data,
      filled: { ...filled, ...(own !== null && typeof own === 'object' ? own : {}) },
    };
  }
  return { result: data, filled };
}
