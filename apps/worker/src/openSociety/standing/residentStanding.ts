/**
 * `resident-standing-v1`: who a resident is right now, projected mechanically from committed facts
 * (the resident-harness-v2 invariant: what a resident needs to be themselves is never only behind
 * a pointer such as `resourcePrincipalsWith`, nor only in a diff).
 *
 * The W4 metro soak showed why: both commercial-bank presidents opened their first conversation
 * with `"job": null` and `resourcePrincipalsWith: "principals_list"` in a 50,391-character message,
 * never learnt they ran a bank and went to apply for an ordinary public job. Here the roles a
 * resident holds (a public seat, a district office, a bank's officer seat, a charter grant, an
 * enterprise they own) are named with what they govern and the `town` group that is their entry,
 * read from the same facts the handlers check. Nothing is scored, summarized or advised: the
 * resident adapter turns this into a fixed identity brief and a full status header on every wake.
 *
 * It is the caller's own context only; another resident never reads it.
 */
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { asAgentId } from '@aivilization/sim-core';
import { formatTownClock, residentAgeDays, residentStage } from '@aivilization/society';
import {
  activeLoansByBorrower,
  charterProjectionOf,
  isAgentOnOutwork,
  outworkFareShort,
  outworkPhaseEtaAt,
  readOutworkByAgent,
  readW4BankingState,
  readW4MetroState,
  resolveAgentResidenceLocationId,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { manifestEnabledFeatures, enabledFeatureOperations } from '../featureCommandTool';
import { featureGateOf, featureGroupOf, type RoleKind } from '../featureGroups';
import { activeKinOf, activePartnershipsOf } from '../household/householdRegistry';
import { residentIdentity } from '../residentIdentity';
import { tradesText } from '../workPractice';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

export const RESIDENT_STANDING_VERSION = 'resident-standing-v1';
/** Roles the wake header names in full; the rest are counted and read with `town mine`. */
export const STANDING_HEADER_ROLES = 5;
const DEFAULT_DAY_MS = 86_400_000;

export type StandingRole = {
  readonly kind: RoleKind;
  /** Plain title: the seat's own title, or the role and the name of what it governs. */
  readonly title: string;
  readonly subjectId?: string;
  /** When the role began (simulated ms), and its town day counting from 1. */
  readonly since?: number;
  readonly sinceDay?: number;
  /** What the role governs, as plain words. */
  readonly powers: readonly string[];
  /** The `town` groups where its operations are, static and this town's mechanism groups. */
  readonly entries: readonly string[];
};

/** Plain words for the levers a role holds (charter scopes, office actions, district acts). */
const POWER_WORDS: Readonly<Record<string, string>> = {
  'bank.lend': '放贷审批',
  'bank.rates': '存贷利率',
  'bank.liquidity': '准备金与流动性',
  'propose-shift': '给员工排班（对方答应才算）',
  'set-budget': '公共预算',
  pay: '公共支付',
  'set-employment': '公共岗位',
  'set-commons-rules': '公地采集规则',
  'set-town-rule': '镇规条目',
  'set-state-owned': '国营企业规则',
  'control-resource': '公共资源',
  'set-relief': '救济',
  'set-transit': '公共交通',
  'set-services': '公共服务',
  'set-parcels': '驿站寄递',
  'rule-case': '审理案件',
  'set-tax': '税率',
  'set-court': '法院条款',
  'plot-permit': '地块许可',
  'service-roster': '服务排班',
  'service-fee': '服务收费',
  'bus-stop': '公交站点',
};
const word = (lever: string) => POWER_WORDS[lever] ?? lever;

/** Static `town` groups each role works through, before this town's mechanism groups. */
const STATIC_ENTRIES: Readonly<Record<RoleKind, readonly string[]>> = {
  'bank-officer': [],
  judge: ['courts', 'governance'],
  office: ['governance'],
  'district-office': [],
  administrator: [],
  'enterprise-owner': ['business'],
  employer: ['business'],
  'qualified-staff': [],
  carrier: [],
};

const dayOf = (at: number, dayLengthMs: number) => Math.floor(at / dayLengthMs) + 1;
const round = (value: number, digits: number) => {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
};

/** The mechanism groups of this town holding operations gated to a role kind, in group order. */
function mechanismEntries(manifest: OpenSocietyManifest): ReadonlyMap<RoleKind, string[]> {
  const out = new Map<RoleKind, string[]>();
  for (const operation of enabledFeatureOperations(manifestEnabledFeatures(manifest))) {
    const kind = featureGateOf(operation.description)?.kind;
    const group = featureGroupOf(operation.name)?.key;
    if (kind === undefined || group === undefined) continue;
    const groups = out.get(kind) ?? [];
    if (!groups.includes(group)) out.set(kind, [...groups, group]);
  }
  return out;
}

/** Every role the resident holds now, in a fixed order: seats, offices, banks, grants, firms. */
export function residentRoles(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest | undefined,
  actorId: string,
  dayLengthMs = DEFAULT_DAY_MS,
): StandingRole[] {
  const w = state.world;
  // Without the manifest only this town's mechanism entries are left out (the duty check).
  const entries =
    manifest === undefined ? new Map<RoleKind, string[]>() : mechanismEntries(manifest);
  const role = (
    kind: RoleKind,
    title: string,
    powers: readonly string[],
    extra: { readonly subjectId?: string; readonly since?: number } = {},
  ): StandingRole => ({
    kind,
    title,
    ...(extra.subjectId === undefined ? {} : { subjectId: extra.subjectId }),
    ...(extra.since === undefined
      ? {}
      : { since: extra.since, sinceDay: dayOf(extra.since, dayLengthMs) }),
    powers: [...new Set(powers.map(word))],
    entries: [...new Set([...STATIC_ENTRIES[kind], ...(entries.get(kind) ?? [])])],
  });
  const roles: StandingRole[] = [];
  const offices = w.publicGovernance?.authority.offices;
  for (const office of offices?.offices ?? []) {
    const holder = offices?.seats[office.id]?.holder;
    if (holder?.residentId !== actorId) continue;
    roles.push(
      role(
        office.actions.includes('rule-case') ? 'judge' : 'office',
        office.title,
        office.actions,
        {
          subjectId: office.id,
          since: holder.since,
        },
      ),
    );
  }
  for (const office of Object.values(readW4MetroState(w)?.offices ?? {}))
    if (office.holderIds.includes(actorId))
      roles.push(
        role('district-office', `区公所公职（${office.districtId}）`, ['区预算', '区公务'], {
          subjectId: office.officeId,
        }),
      );
  const governed = new Set<string>();
  for (const bank of Object.values(readW4BankingState(w)?.banks ?? {})) {
    if (bank.status !== 'active' || !bank.officerIds.includes(actorId)) continue;
    governed.add(bank.bankId);
    const president = bank.officerIds[0] === actorId;
    roles.push(
      role(
        'bank-officer',
        `${bank.name}${president ? '行长' : '高管'}`,
        ['bank.rates', 'bank.lend', 'bank.liquidity'],
        { subjectId: bank.bankId, since: bank.charteredAt },
      ),
    );
  }
  for (const grant of Object.values(charterProjectionOf(w)?.grants ?? {})) {
    if (grant.actorId !== actorId || grant.status !== 'active') continue;
    if (grant.roleId === 'bank-officer' && governed.has(grant.subjectId)) continue;
    const subject = w.enterprises[grant.subjectId]?.name ?? grant.subjectId;
    governed.add(grant.subjectId);
    roles.push(
      role(
        grant.roleId === 'bank-officer' ? 'bank-officer' : 'enterprise-owner',
        `${subject}（章程授予：${grant.roleId}）`,
        grant.operationIds,
        { subjectId: grant.subjectId, since: grant.grantedAt },
      ),
    );
  }
  for (const enterprise of Object.values(w.enterprises)) {
    if (enterprise.ownerAgentId !== actorId || enterprise.status === 'closed') continue;
    if (governed.has(enterprise.enterpriseId)) continue;
    const staff = enterprise.employeeAgentIds.length;
    const stateOwned = enterprise.ownership === 'state-owned';
    roles.push(
      role(
        staff > 0 ? 'employer' : 'enterprise-owner',
        stateOwned
          ? `${enterprise.name}的管事人（国营，${enterprise.occupationName}${staff > 0 ? `，雇员 ${staff} 人` : ''}）`
          : `${enterprise.name}的所有人（${enterprise.occupationName}${staff > 0 ? `，雇员 ${staff} 人` : ''}）`,
        stateOwned
          ? ['招聘与解雇', '限价内定价与交易', '生产与外购', '日常经营（不可注销）']
          : ['招聘与解雇', '定价与交易', '生产', '企业资金'],
        { subjectId: enterprise.enterpriseId, since: enterprise.foundedAt },
      ),
    );
  }
  return roles;
}

const nameOf = (state: OpenSocietyState, manifest: OpenSocietyManifest, id: string) =>
  residentIdentity(state, manifest, id)?.displayName ??
  state.world.agents[id]?.registration?.displayName ??
  id;
const placeOf = (state: OpenSocietyState, id: string | null | undefined) =>
  id === null || id === undefined
    ? null
    : { id, name: state.world.locations[id]?.name ?? String(id) };

/**
 * The resident's standing now: the facts the identity brief opens a conversation with and the
 * status header every wake repeats in full. Bounded: at most `STANDING_HEADER_ROLES` roles, eight
 * household members and eight acquaintances, each counted when there are more.
 */
export function residentStanding(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  policies: WorldCommandPolicies,
) {
  const w = state.world;
  const agent = w.agents[actorId]!;
  const identity = residentIdentity(state, manifest, actorId);
  const dayLengthMs = policies.calendar?.dayLengthMs ?? DEFAULT_DAY_MS;
  const roles = residentRoles(state, manifest, actorId, dayLengthMs);
  const employer = Object.values(w.enterprises).find((enterprise) =>
    enterprise.employeeAgentIds.includes(asAgentId(actorId)),
  );
  const household = [
    ...(state.households === undefined
      ? []
      : [
          ...activePartnershipsOf(state.households, actorId).map((p) => ({
            id: p.memberIds.find((id) => id !== actorId)!,
            relation: '伴侣',
          })),
          ...activeKinOf(state.households, actorId).flatMap((k) =>
            k.memberIds.filter((id) => id !== actorId).map((id) => ({ id, relation: '亲属' })),
          ),
        ]),
  ];
  const acquaintances = (identity?.acquaintances ?? []).filter(
    (id) => !household.some((member) => member.id === id),
  );
  const bank = w.bank;
  const loans = bank === undefined ? [] : activeLoansByBorrower(bank, asAgentId(actorId));
  const debt = loans.reduce((sum, loan) => sum + loan.principal + loan.accruedInterest, 0);
  const deposit = bank?.deposits[actorId] ?? 0;
  const now = w.clock.now;
  const outworkRec = readOutworkByAgent(w)?.[actorId];
  const outworkEtaAt = outworkRec === undefined ? undefined : outworkPhaseEtaAt(outworkRec);
  const awayOnOutwork = isAgentOnOutwork(w, actorId);
  return {
    version: RESIDENT_STANDING_VERSION,
    name: identity?.displayName ?? actorId,
    ...(agent.lifeStage === undefined ? {} : { lifeStage: agent.lifeStage }),
    // life-course-v2: how old they are and what they may do in their own name (live run 4: a
    // five-year-old, told nothing of their age, went looking for work).
    ...(state.lifeCourse?.residents[actorId] === undefined
      ? {}
      : {
          life: {
            ageYears: Math.floor(residentAgeDays(state.lifeCourse, actorId, now) / 365),
            stage: residentStage(state.lifeCourse, actorId),
            capacity: legalCapacityOf(state, actorId),
          },
        }),
    now: policies.calendar === undefined ? now : formatTownClock(now, dayLengthMs).label,
    day: dayOf(now, dayLengthMs),
    place:
      awayOnOutwork || w.transitByAgent?.[actorId] !== undefined
        ? null
        : placeOf(state, agent.locationId),
    ...(outworkRec === undefined
      ? {}
      : {
          outwork: {
            phase: outworkRec.phase,
            destinationId: outworkRec.destinationId,
            destinationName: outworkRec.destinationName,
            settledDays: outworkRec.settledDays,
            stayDays: outworkRec.stayDays,
            // Coming home is paid for on the spot.
            canPayReturn: (outworkFareShort(w, actorId)?.toReturn ?? 0) === 0,
            canPayVisit: (outworkFareShort(w, actorId)?.toVisit ?? 0) === 0,
            ...(outworkEtaAt === undefined
              ? {}
              : {
                  etaAt: outworkEtaAt,
                  ...(policies.calendar === undefined
                    ? {}
                    : { etaText: formatTownClock(outworkEtaAt, dayLengthMs).label }),
                }),
          },
        }),
    residence: placeOf(state, resolveAgentResidenceLocationId(w, agent)),
    body: {
      energy: round(agent.physiology.energy, 1),
      satiety: round(agent.physiology.satiety, 1),
      health: round(agent.physiology.health, 1),
    },
    balance: round(agent.balance, 2),
    ...(deposit === 0 ? {} : { deposit: round(deposit, 2) }),
    ...(debt === 0 ? {} : { debt: round(debt, 2) }),
    job:
      agent.job === null && employer === undefined
        ? null
        : {
            occupation: agent.job,
            ...(employer === undefined
              ? {}
              : { employer: { id: employer.enterpriseId, name: employer.name } }),
          },
    /** What they have worked at and for how long, in words; empty: nothing yet. */
    practised: tradesText(w, manifest.townDefinition, actorId),
    roles: roles.slice(0, STANDING_HEADER_ROLES),
    rolesTotal: roles.length,
    household: household
      .slice(0, 8)
      .map((member) => ({ ...member, name: nameOf(state, manifest, member.id) })),
    householdTotal: household.length,
    educationScore: round(agent.educationScore, 1),
    ...(agent.educationLevel === undefined ? {} : { educationLevel: agent.educationLevel }),
    inTownSince:
      state.arrivedResidents !== undefined && Object.hasOwn(state.arrivedResidents, actorId)
        ? 'arrived'
        : 'founding',
    acquaintances: acquaintances
      .slice(0, 8)
      .map((id) => ({ id, name: nameOf(state, manifest, id), relation: '开镇时就认识' })),
    acquaintancesTotal: acquaintances.length,
    provenance: 'world-fact',
  };
}
export type ResidentStanding = ReturnType<typeof residentStanding>;

/**
 * `city.mine` (`town mine`): every role the caller holds, with what it governs, its entries and
 * the operations each entry holds for that role (mechanism operations gated to the role kind,
 * then the role's static groups). The same operation for everyone; the answer is the caller's.
 */
export function residentMine(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  policies: WorldCommandPolicies,
) {
  const roles = residentRoles(
    state,
    manifest,
    actorId,
    policies.calendar?.dayLengthMs ?? DEFAULT_DAY_MS,
  );
  const operations = enabledFeatureOperations(manifestEnabledFeatures(manifest));
  return {
    version: RESIDENT_STANDING_VERSION,
    roles: roles.map((entry) => ({
      ...entry,
      operations: operations
        .filter((operation) => featureGateOf(operation.description)?.kind === entry.kind)
        .map(
          (operation) => `${featureGroupOf(operation.name)?.key ?? 'feature'} ${operation.name}`,
        ),
    })),
    note:
      roles.length === 0
        ? 'You hold no seat, office, bank seat, grant or enterprise beyond an ordinary resident. Operations that need a role are listed in their groups with what they need.'
        : 'Your roles from committed facts, each with what it governs and its town groups. List a group to see its operations: town {"command": "<group>"}.',
  };
}

/**
 * Who holds a role kind now, for a refusal that says who has the power the caller lacks: the
 * officers of the named bank (or every bank), the sitting judge, the public seat holders, a
 * district's office holders. Undefined for a kind the world keeps per record (an administrator,
 * an employer), where the record itself names its party.
 */
export function roleHolders(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  kind: RoleKind,
  payload: Readonly<Record<string, unknown>>,
): readonly { readonly id: string; readonly name: string; readonly title: string }[] | undefined {
  const w = state.world;
  const named = (id: string, title: string) => ({ id, name: nameOf(state, manifest, id), title });
  if (kind === 'bank-officer')
    return Object.values(readW4BankingState(w)?.banks ?? {})
      .filter((bank) => bank.status === 'active')
      .filter((bank) => typeof payload.bankId !== 'string' || bank.bankId === payload.bankId)
      .flatMap((bank) =>
        bank.officerIds.map((id, index) =>
          named(id, `${bank.name}${index === 0 ? '行长' : '高管'}`),
        ),
      );
  if (kind === 'judge' || kind === 'office') {
    const offices = w.publicGovernance?.authority.offices;
    return (offices?.offices ?? [])
      .filter((office) => kind === 'office' || office.actions.includes('rule-case'))
      .flatMap((office) => {
        const holder = offices?.seats[office.id]?.holder;
        return holder === undefined ? [] : [named(holder.residentId, office.title)];
      });
  }
  if (kind === 'district-office')
    return Object.values(readW4MetroState(w)?.offices ?? {})
      .filter(
        (office) =>
          typeof payload.districtId !== 'string' || office.districtId === payload.districtId,
      )
      .flatMap((office) =>
        office.holderIds.map((id) => named(id, `区公所公职（${office.districtId}）`)),
      );
  return undefined;
}

/** Whether the resident holds any role (reply-wake-v1: being sought out is part of their work). */
export const holdsAnyRole = (state: OpenSocietyState, actorId: string) =>
  residentRoles(state, undefined, actorId).length > 0;
