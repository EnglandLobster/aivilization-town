/**
 * W4 block Ⅱ's world-event family: the fiscal ledger, tiered public services, branches and district
 * offices (16 types), and the optional `w4Metro` projection sidecar they fold into.
 *
 * `projection.ts` never changes (RFC W4 §8): the committed state lives under one optional key added
 * the first time a metro fact applies (or at founding of a town whose metro keys are on). A town
 * that never enables them never carries it, so its bytes and replay digest are unchanged.
 *
 * The applier folds and never decides (AGENTS.md §4): the handlers ran the domain decisions and each
 * payload carries the final record a replay needs. It moves exactly the money and goods a fact
 * carries: a tax payment to the treasury, a service or school fee, an appropriation from the
 * treasury into a district office's public budget account (inside the money supply), a branch
 * transfer leaving its source at dispatch and reaching its destination at receipt. Nothing is
 * minted, burned or created. Z2: every type outside `W4_METRO_EVENT_TYPES` returns `undefined`.
 */
import { calculateCirculatingMoneyDelta, type AccountingTransaction } from '@aivilization/economy';
import {
  EMPTY_FISCAL_LEDGER,
  foldArrears,
  foldAssessment,
  foldRevenueRoll,
  fiscalPeriodIndex,
  fiscalPeriodLabel,
  foldTaxRevenue,
  withBudget,
  type DistrictOffice,
  type DistrictOfficeAct,
  type FiscalLedger,
} from '@aivilization/governance';
import type { SchoolEnrollment, ServiceEpisode, ServiceReferral } from '@aivilization/society';
import {
  emptyBranchNetwork,
  foldBranchClosed,
  foldBranchManager,
  foldBranchOpened,
  foldTransferDispatched,
  foldTransferReceived,
  headBranch,
  moveLocatedStock,
  type BranchNetwork,
} from '@aivilization/enterprise';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';
import { cowSet } from './projectionDraft';
import { movePublicServiceBalance } from './publicServices';
import { commercialBankReservesDelta } from './handlers/banking';
import { W4_METRO_EVENT_TYPES } from './w4MetroEvents';

// --- the sidecar ---------------------------------------------------------------------------------

/** The fiscal ledger plus the first fiscal month the town's ledger covers. */
export type W4FiscalState = FiscalLedger & {
  readonly firstIndex?: number;
  /**
   * W4.F: the fiscal calendar chosen at founding, so the per-transaction tax observer (which has
   * no terms) dates a fact into the same month the assessments use. Absent: 30-day months from
   * `2024-01` (the calendar's defaults).
   */
  readonly calendar?: { readonly periodDays?: number; readonly basePeriod?: string };
};

export type W4ServiceEpisodeState = ServiceEpisode & {
  readonly placeId: string;
  readonly staffId: string;
};
export type W4EnrollmentState = SchoolEnrollment & { readonly placeId: string };

export type W4ServicesState = {
  readonly referrals: Readonly<Record<string, ServiceReferral>>;
  readonly episodes: Readonly<Record<string, W4ServiceEpisodeState>>;
  readonly enrollments: Readonly<Record<string, W4EnrollmentState>>;
  /** Resident → tier → the completion fact id (`completion:<enrollmentId>`). */
  readonly completions: Readonly<Record<string, Readonly<Record<string, string>>>>;
};

export type W4DistrictActRecord = {
  readonly act: DistrictOfficeAct;
  readonly actorId: string;
  readonly detail?: string;
  readonly cost?: number;
  readonly at: number;
};

export type W4OfficeState = DistrictOffice & {
  /** Period → amount appropriated (one appropriation a month). */
  readonly appropriated: Readonly<Record<string, number>>;
  readonly spent: number;
  /** The latest act per `act/subject`: the district's public register. */
  readonly register: Readonly<Record<string, W4DistrictActRecord>>;
};

export type W4MetroState = {
  readonly fiscal?: W4FiscalState;
  readonly services?: W4ServicesState;
  readonly branches?: Readonly<Record<string, BranchNetwork>>;
  readonly offices?: Readonly<Record<string, W4OfficeState>>;
};

type WorldProjectionWithMetro = WorldProjection & { readonly w4Metro?: W4MetroState };

/** The sidecar, or undefined on every town that never applied a metro fact. */
export function readW4MetroState(projection: WorldProjection): W4MetroState | undefined {
  return (projection as WorldProjectionWithMetro).w4Metro;
}

export function writeW4MetroState(
  projection: WorldProjection,
  state: W4MetroState,
): WorldProjection {
  return { ...projection, w4Metro: state } as WorldProjectionWithMetro;
}

export const EMPTY_W4_SERVICES: W4ServicesState = {
  referrals: {},
  episodes: {},
  enrollments: {},
  completions: {},
};

export function fiscalLedgerOf(projection: WorldProjection): W4FiscalState {
  return readW4MetroState(projection)?.fiscal ?? EMPTY_FISCAL_LEDGER;
}

export function servicesStateOf(projection: WorldProjection): W4ServicesState {
  return readW4MetroState(projection)?.services ?? EMPTY_W4_SERVICES;
}

export function branchNetworkOf(projection: WorldProjection, enterpriseId: string): BranchNetwork {
  return readW4MetroState(projection)?.branches?.[enterpriseId] ?? emptyBranchNetwork(enterpriseId);
}

/** The district office public budget account (inside the money supply, `publicBudget`). */
export const districtOfficeServiceKey = (officeId: string): string => `district-office:${officeId}`;

/** Money the metro sidecar itself holds: none (district budgets live in `publicBudget`). */
export function w4MetroHeldMoney(projection: WorldProjection): number {
  void projection;
  return 0;
}

// --- money and goods -----------------------------------------------------------------------------

const EPSILON = 1e-9;

function creditMetroAccount(
  projection: WorldProjection,
  sector: string,
  accountId: string,
  amount: number,
  eventType: string,
): WorldProjection {
  const ownerId = accountId.slice(sector.length + 1);
  if (ownerId.length === 0) throw new Error(`w4-metro-account-missing:${eventType}`);
  switch (sector) {
    case 'bank':
      // W4.F: a commercial bank pays its tax from its vault `bank:<bankId>`.
      return commercialBankReservesDelta(projection, ownerId, amount, eventType);
    case 'treasury': {
      const treasury = (projection.treasury ?? 0) + amount;
      if (treasury < -EPSILON) throw new Error(`w4-metro-treasury-overdrawn:${eventType}`);
      return { ...projection, treasury: Math.round(treasury * 100) / 100 };
    }
    case 'agent': {
      const agent = projection.agents[ownerId];
      if (agent === undefined) throw new Error(`w4-metro-unknown-agent:${eventType}:${ownerId}`);
      if (agent.balance + amount < -EPSILON)
        throw new Error(`w4-metro-agent-overdrawn:${eventType}:${ownerId}`);
      return {
        ...projection,
        agents: cowSet('agents', projection.agents, ownerId, {
          ...agent,
          balance: agent.balance + amount,
        }),
      };
    }
    case 'enterprise': {
      const enterprise = projection.enterprises[ownerId];
      if (enterprise === undefined)
        throw new Error(`w4-metro-unknown-enterprise:${eventType}:${ownerId}`);
      if (enterprise.balance + amount < -EPSILON)
        throw new Error(`w4-metro-enterprise-overdrawn:${eventType}:${ownerId}`);
      return {
        ...projection,
        enterprises: cowSet('enterprises', projection.enterprises, ownerId, {
          ...enterprise,
          balance: enterprise.balance + amount,
        }),
      };
    }
    case 'public-service':
      return movePublicServiceBalance(projection, ownerId, amount);
    default:
      throw new Error(`w4-metro-unsupported-sector:${eventType}:${sector}`);
  }
}

/** One balanced transaction: domestic entries move balances; the supply moves by the domestic net. */
export function applyMetroTransaction(
  projection: WorldProjection,
  transaction: AccountingTransaction | undefined,
  eventType: string,
): WorldProjection {
  if (transaction === undefined) return projection;
  let next = projection;
  for (const entry of transaction.entries) {
    if (entry.amount === 0 || entry.account.sector === 'external') continue;
    next = creditMetroAccount(
      next,
      entry.account.sector,
      entry.account.accountId,
      entry.amount,
      eventType,
    );
  }
  const delta = calculateCirculatingMoneyDelta(transaction);
  return delta === 0 ? next : { ...next, moneySupply: next.moneySupply + delta };
}

type StockLine = { readonly commodity: string; readonly quantity: number };

/** Move goods in or out of an agent's or enterprise's own inventory; never below zero. */
export function moveHolderStock(
  projection: WorldProjection,
  holderId: string,
  lines: readonly StockLine[],
  sign: 1 | -1,
  eventType: string,
): WorldProjection {
  const update = (inventory: Readonly<Record<string, number>>): Record<string, number> => {
    const next: Record<string, number> = { ...inventory };
    for (const line of lines) {
      const quantity = (next[line.commodity] ?? 0) + sign * line.quantity;
      if (quantity < -EPSILON) throw new Error(`w4-metro-stock-short:${eventType}:${holderId}`);
      if (Math.abs(quantity) < EPSILON) delete next[line.commodity];
      else next[line.commodity] = quantity;
    }
    return next;
  };
  const agent = projection.agents[holderId];
  if (agent !== undefined)
    return {
      ...projection,
      agents: cowSet('agents', projection.agents, holderId, {
        ...agent,
        inventory: update(agent.inventory),
      }),
    };
  const enterprise = projection.enterprises[holderId];
  if (enterprise !== undefined)
    return {
      ...projection,
      enterprises: cowSet('enterprises', projection.enterprises, holderId, {
        ...enterprise,
        inventory: update(enterprise.inventory),
      }),
    };
  throw new Error(`w4-metro-unknown-holder:${eventType}:${holderId}`);
}

/** Move a branch's stock: the head's is the enterprise inventory, the others' the located stock. */
function moveBranchStock(
  projection: WorldProjection,
  state: W4MetroState,
  enterpriseId: string,
  branchId: string,
  lines: readonly StockLine[],
  sign: 1 | -1,
  eventType: string,
): { readonly projection: WorldProjection; readonly network: BranchNetwork } {
  const network = state.branches?.[enterpriseId] ?? emptyBranchNetwork(enterpriseId);
  if (headBranch(network)?.branchId === branchId)
    return {
      projection: moveHolderStock(projection, enterpriseId, lines, sign, eventType),
      network,
    };
  return { projection, network: moveLocatedStock(network, branchId, lines, sign) };
}

/**
 * W4.F: move stock held by `enterprise:<id>@<branchId>` (the `LocatedStockPort` holder) or by the
 * single pool `enterprise:<id>`, for another context's fact (block Ⅰ's pledge enforcement).
 */
export function moveLocatedHolderStock(
  projection: WorldProjection,
  holderId: string,
  lines: readonly StockLine[],
  sign: 1 | -1,
  eventType: string,
): WorldProjection {
  const located = /^enterprise:([^@]+)@(.+)$/.exec(holderId);
  if (located === null) {
    const pooled = holderId.startsWith('enterprise:')
      ? holderId.slice('enterprise:'.length)
      : holderId;
    return moveHolderStock(projection, pooled, lines, sign, eventType);
  }
  const state = readW4MetroState(projection) ?? {};
  const moved = moveBranchStock(
    projection,
    state,
    located[1]!,
    located[2]!,
    lines,
    sign,
    eventType,
  );
  const after = readW4MetroState(moved.projection) ?? state;
  return writeW4MetroState(moved.projection, withNetwork(after, moved.network));
}

/** The fiscal month (`YYYY-MM`) an instant falls in, on the calendar chosen at founding. */
export function fiscalPeriodAt(fiscal: W4FiscalState, at: number): string {
  const calendar = fiscal.calendar ?? {};
  return fiscalPeriodLabel(
    fiscalPeriodIndex(at, (calendar.periodDays ?? 30) * 86_400_000),
    calendar.basePeriod ?? '2024-01',
  );
}

/**
 * W4.F: tax claims an insolvency distribution paid (`tax-claim:<assessmentId>`, the `TaxClaimPort`
 * ids) are paid against their assessments in the fiscal ledger, as revenue of the month they were
 * paid in, so the arrears close and nothing is collected twice. Amounts in yuan.
 */
export function settleFiscalTaxClaims(
  projection: WorldProjection,
  lines: readonly { readonly claimId: string; readonly amount: number }[],
  at: number,
): WorldProjection {
  const state = readW4MetroState(projection);
  const fiscal = state?.fiscal;
  if (state === undefined || fiscal === undefined) return projection;
  let ledger: W4FiscalState = fiscal;
  for (const line of lines) {
    if (!line.claimId.startsWith('tax-claim:') || !(line.amount > 0)) continue;
    const assessmentId = line.claimId.slice('tax-claim:'.length);
    const assessment = ledger.assessments[assessmentId];
    if (assessment === undefined) continue;
    ledger = {
      ...ledger,
      ...foldTaxRevenue(ledger, {
        period: fiscalPeriodAt(fiscal, at),
        base: assessment.base,
        amount: line.amount,
        assessmentId,
      }),
    };
  }
  return ledger === fiscal
    ? projection
    : writeW4MetroState(projection, { ...state, fiscal: ledger });
}

function withNetwork(state: W4MetroState, network: BranchNetwork): W4MetroState {
  return { ...state, branches: { ...(state.branches ?? {}), [network.enterpriseId]: network } };
}

function officeOf(state: W4MetroState, officeId: string, eventType: string): W4OfficeState {
  const office = state.offices?.[officeId];
  if (office === undefined) throw new Error(`w4-metro-unknown-office:${eventType}:${officeId}`);
  return office;
}

function withOffice(state: W4MetroState, office: W4OfficeState): W4MetroState {
  return { ...state, offices: { ...(state.offices ?? {}), [office.officeId]: office } };
}

// --- the applier ---------------------------------------------------------------------------------

export function applyW4MetroEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (!(W4_METRO_EVENT_TYPES as readonly string[]).includes(event.type)) return undefined;
  const state = readW4MetroState(projection) ?? {};
  const type = event.type;
  switch (event.type) {
    case 'TaxAssessed':
      return writeW4MetroState(projection, {
        ...state,
        fiscal: foldAssessment(state.fiscal ?? EMPTY_FISCAL_LEDGER, event.payload.assessment),
      });
    case 'TaxPaid': {
      const payload = event.payload;
      const paid = applyMetroTransaction(projection, payload.transaction, type);
      return writeW4MetroState(paid, {
        ...state,
        fiscal: foldTaxRevenue(state.fiscal ?? EMPTY_FISCAL_LEDGER, {
          period: payload.revenuePeriod ?? payload.period,
          base: payload.base,
          amount: payload.amount,
          ...(payload.assessmentId === undefined ? {} : { assessmentId: payload.assessmentId }),
        }),
      });
    }
    case 'TaxArrearsRecorded':
      return writeW4MetroState(projection, {
        ...state,
        fiscal: foldArrears(state.fiscal ?? EMPTY_FISCAL_LEDGER, event.payload),
      });
    case 'FiscalRevenueRolled':
      return writeW4MetroState(projection, {
        ...state,
        fiscal: foldRevenueRoll(state.fiscal ?? EMPTY_FISCAL_LEDGER, event.payload),
      });
    case 'ServiceReferralIssued': {
      const payload = event.payload;
      const services = state.services ?? EMPTY_W4_SERVICES;
      if (services.referrals[payload.referralId] !== undefined)
        throw new Error(`w4-metro-duplicate-referral:${payload.referralId}`);
      return writeW4MetroState(projection, {
        ...state,
        services: {
          ...services,
          referrals: {
            ...services.referrals,
            [payload.referralId]: {
              referralId: payload.referralId,
              residentId: payload.residentId,
              fromTierId: payload.fromTierId,
              toTierId: payload.toTierId,
              issuedBy: payload.issuedBy,
              placeId: payload.placeId,
              issuedAt: payload.at,
            },
          },
        },
      });
    }
    case 'ServiceAdmitted': {
      const payload = event.payload;
      const services = state.services ?? EMPTY_W4_SERVICES;
      const episode = payload.episode;
      if (services.episodes[episode.episodeId] !== undefined)
        throw new Error(`w4-metro-duplicate-episode:${episode.episodeId}`);
      let next = applyMetroTransaction(projection, payload.transaction, type);
      if (payload.consumables.length > 0) {
        if (payload.consumablesHolderId === undefined)
          throw new Error(`w4-metro-consumables-without-holder:${episode.episodeId}`);
        next = moveHolderStock(next, payload.consumablesHolderId, payload.consumables, -1, type);
      }
      const restore = payload.healthRestore ?? 0;
      const patient = next.agents[episode.residentId];
      if (restore > 0 && patient !== undefined)
        next = {
          ...next,
          agents: cowSet('agents', next.agents, episode.residentId, {
            ...patient,
            physiology: {
              ...patient.physiology,
              health: Math.min(100, patient.physiology.health + restore),
            },
          }),
        };
      const referralId = episode.referralFactId;
      const referral = referralId === undefined ? undefined : services.referrals[referralId];
      return writeW4MetroState(next, {
        ...state,
        services: {
          ...services,
          referrals:
            referral === undefined || referralId === undefined
              ? services.referrals
              : { ...services.referrals, [referralId]: { ...referral, usedBy: episode.episodeId } },
          episodes: {
            ...services.episodes,
            [episode.episodeId]: { ...episode, placeId: payload.placeId, staffId: payload.staffId },
          },
        },
      });
    }
    case 'ServiceDischarged': {
      const payload = event.payload;
      const services = state.services ?? EMPTY_W4_SERVICES;
      const episode = services.episodes[payload.episodeId];
      if (episode === undefined || episode.dischargedAt !== undefined)
        throw new Error(`w4-metro-not-admitted:${payload.episodeId}`);
      return writeW4MetroState(projection, {
        ...state,
        services: {
          ...services,
          episodes: {
            ...services.episodes,
            [payload.episodeId]: { ...episode, dischargedAt: payload.at },
          },
        },
      });
    }
    case 'SchoolEnrolled': {
      const payload = event.payload;
      const services = state.services ?? EMPTY_W4_SERVICES;
      const enrollment = payload.enrollment;
      if (services.enrollments[enrollment.enrollmentId] !== undefined)
        throw new Error(`w4-metro-duplicate-enrollment:${enrollment.enrollmentId}`);
      const next = applyMetroTransaction(projection, payload.transaction, type);
      return writeW4MetroState(next, {
        ...state,
        services: {
          ...services,
          enrollments: {
            ...services.enrollments,
            [enrollment.enrollmentId]: { ...enrollment, placeId: payload.placeId },
          },
        },
      });
    }
    case 'SchoolLevelCompleted': {
      const payload = event.payload;
      const services = state.services ?? EMPTY_W4_SERVICES;
      const enrollment = services.enrollments[payload.enrollmentId];
      if (enrollment === undefined || enrollment.completedAt !== undefined)
        throw new Error(`w4-metro-unknown-enrollment:${payload.enrollmentId}`);
      return writeW4MetroState(projection, {
        ...state,
        services: {
          ...services,
          enrollments: {
            ...services.enrollments,
            [payload.enrollmentId]: { ...enrollment, completedAt: payload.at },
          },
          completions: {
            ...services.completions,
            [payload.residentId]: {
              ...(services.completions[payload.residentId] ?? {}),
              [payload.tierId]: `completion:${payload.enrollmentId}`,
            },
          },
        },
      });
    }
    case 'BranchOpened': {
      const branch = event.payload.branch;
      const network =
        state.branches?.[branch.enterpriseId] ?? emptyBranchNetwork(branch.enterpriseId);
      return writeW4MetroState(projection, withNetwork(state, foldBranchOpened(network, branch)));
    }
    case 'BranchClosed': {
      const payload = event.payload;
      const network = state.branches?.[payload.enterpriseId];
      if (network === undefined)
        throw new Error(`w4-metro-unknown-network:${payload.enterpriseId}`);
      return writeW4MetroState(
        projection,
        withNetwork(state, foldBranchClosed(network, payload.branchId, payload.at)),
      );
    }
    case 'BranchManagerAssigned': {
      const payload = event.payload;
      const network = state.branches?.[payload.enterpriseId];
      if (network === undefined)
        throw new Error(`w4-metro-unknown-network:${payload.enterpriseId}`);
      return writeW4MetroState(
        projection,
        withNetwork(state, foldBranchManager(network, payload.branchId, payload.managerId)),
      );
    }
    case 'BranchTransferDispatched': {
      const payload = event.payload;
      const moved = moveBranchStock(
        projection,
        state,
        payload.enterpriseId,
        payload.fromBranchId,
        payload.lines,
        -1,
        type,
      );
      const network = foldTransferDispatched(moved.network, {
        transferId: payload.transferId,
        fromBranchId: payload.fromBranchId,
        toBranchId: payload.toBranchId,
        lines: payload.lines,
        dispatchedAt: payload.at,
        arrivesAt: payload.arrivesAt,
      });
      return writeW4MetroState(moved.projection, withNetwork(state, network));
    }
    case 'BranchTransferReceived': {
      const payload = event.payload;
      const received = foldTransferReceived(
        state.branches?.[payload.enterpriseId] ?? emptyBranchNetwork(payload.enterpriseId),
        payload.transferId,
        payload.at,
      );
      const moved = moveBranchStock(
        projection,
        withNetwork(state, received),
        payload.enterpriseId,
        payload.toBranchId,
        payload.lines,
        1,
        type,
      );
      return writeW4MetroState(moved.projection, withNetwork(state, moved.network));
    }
    case 'DistrictBudgetAppropriated': {
      const payload = event.payload;
      const office = officeOf(state, payload.officeId, type);
      if (office.appropriated[payload.period] !== undefined)
        throw new Error(`w4-metro-appropriated-twice:${payload.officeId}:${payload.period}`);
      const paid = applyMetroTransaction(projection, payload.transaction, type);
      return writeW4MetroState(
        paid,
        withOffice(state, {
          ...withBudget(office, payload.amount),
          appropriated: { ...office.appropriated, [payload.period]: payload.amount },
          spent: office.spent,
          register: office.register,
        }),
      );
    }
    case 'DistrictActRecorded': {
      const payload = event.payload;
      const office = officeOf(state, payload.officeId, type);
      const cost = payload.cost ?? 0;
      const paid = applyMetroTransaction(projection, payload.transaction, type);
      const key = `${payload.act}/${payload.subjectId ?? payload.districtId}`;
      return writeW4MetroState(
        paid,
        withOffice(state, {
          ...withBudget(office, -cost),
          appropriated: office.appropriated,
          spent: Math.round((office.spent + cost) * 100) / 100,
          register: {
            ...office.register,
            [key]: {
              act: payload.act,
              actorId: payload.actorId,
              ...(payload.detail === undefined ? {} : { detail: payload.detail }),
              ...(cost > 0 ? { cost } : {}),
              at: payload.at,
            },
          },
        }),
      );
    }
    default:
      return undefined;
  }
}

registerWorldEventApplier(applyW4MetroEvent);
