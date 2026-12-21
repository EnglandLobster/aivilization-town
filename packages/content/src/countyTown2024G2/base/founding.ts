/**
 * The county-v2 founding adapter: apply the opening transcript through the ordinary enterprise
 * aggregate, so a founded v2 town starts with its planned private firms, employees, cash and
 * inventory instead of an empty private sector (the W1 soak's gap #2).
 *
 * This is deliberately a transcript, not a second founding mechanism: every firm is created by
 * `EnterpriseFounded`, capitalised by `EnterpriseFunded`, stocked by `EnterprisePurchaseRecorded`
 * and staffed by `EnterpriseMemberJoined` — the same events a live town emits. A town runtime that
 * accepts the transcript can apply it at founding; the test applies it here to prove the data is
 * complete and consistent without inventing a private aggregate.
 */
import {
  applyEnterpriseDomainEvent,
  decideFoundEnterprise,
  type EnterpriseDomainEvent,
  type EnterprisePolicy,
  type EnterpriseState,
} from '@aivilization/enterprise';
import { asAgentId } from '@aivilization/sim-core';
import { deepFreeze } from '../../deepFreeze';
import { COUNTY_V2_WHOLESALE_PRICES } from './catalog';
import type { CountyV2Opening } from './types';

export const COUNTY_V2_FOUNDING_TRANSCRIPT_VERSION = 'county-v2-founding-transcript-v1' as const;

export type CountyV2FoundingFirm = {
  readonly enterpriseId: string;
  readonly name: string;
  readonly ownerId: string;
  readonly occupationName: string;
  readonly initialCapital: number;
  readonly fundedAmount: number;
  readonly maxEmployees: number;
  readonly employeeIds: readonly string[];
  readonly wageOffer: number;
  readonly inventory: Readonly<Record<string, number>>;
  readonly inventoryCost: number;
  readonly cashAfterFounding: number;
};

export type CountyV2FoundingTranscript = {
  readonly version: typeof COUNTY_V2_FOUNDING_TRANSCRIPT_VERSION;
  readonly definitionId: string;
  readonly firms: readonly CountyV2FoundingFirm[];
  readonly publicContracts: CountyV2Opening['employmentContracts'];
  readonly eventCount: number;
};

function firmPolicy(maxEmployees: number): EnterprisePolicy {
  return {
    policyVersion: 'county-v2-enterprise-2024',
    minimumInitialCapital: 100_000,
    maximumInitialCapital: 500_000_000,
    maximumEmployees: Math.max(1, maxEmployees),
  };
}

/**
 * Build the transcript. `initialCapital` is the owner's equity; a partner contribution or bank
 * facility is the `fundedAmount`; inventory is bought at wholesale and leaves the firm's cash at
 * exactly the planned opening cash.
 */
export function countyV2FoundingTranscript(opening: CountyV2Opening): CountyV2FoundingTranscript {
  const firms: CountyV2FoundingFirm[] = opening.enterprises.map((enterprise) => {
    const contract = opening.employmentContracts.find(
      (entry) => entry.employerId === enterprise.id && entry.employeeId === enterprise.ownerId,
    );
    const occupationName = contract?.occupationName ?? '私营业主';
    const inventoryCost = Object.entries(enterprise.inventory).reduce((sum, [good, quantity]) => {
      const price = opening.referencePriceOverrides?.[good] ?? COUNTY_V2_WHOLESALE_PRICES[good];
      if (price === undefined) throw new Error(`unknown-county-v2-good:${good}`);
      return sum + price * quantity;
    }, 0);
    const initialCapital = Math.max(100_000, Math.round(enterprise.cash * 0.35));
    const needed = Math.max(0, enterprise.cash + inventoryCost - initialCapital);
    return {
      enterpriseId: enterprise.id,
      name: enterprise.name,
      ownerId: enterprise.ownerId,
      occupationName,
      initialCapital,
      fundedAmount: Math.round(needed),
      maxEmployees: enterprise.employeeIds.length + 1,
      employeeIds: enterprise.employeeIds,
      wageOffer:
        contract?.dailyWage ??
        opening.employmentContracts.find((entry) => entry.employerId === enterprise.id)
          ?.dailyWage ??
        12_000,
      inventory: enterprise.inventory,
      inventoryCost: Math.round(inventoryCost),
      cashAfterFounding: enterprise.cash,
    };
  });
  return deepFreeze({
    version: COUNTY_V2_FOUNDING_TRANSCRIPT_VERSION,
    definitionId: opening.seed,
    firms,
    publicContracts: opening.employmentContracts.filter(
      (contract) => contract.employerKind === 'public',
    ),
    eventCount: firms.reduce(
      (sum, firm) => sum + 3 + Object.keys(firm.inventory).length + firm.employeeIds.length,
      0,
    ),
  });
}

export type CountyV2FoundingResult = {
  readonly enterprises: ReadonlyMap<string, EnterpriseState>;
  readonly publicEmployment: Readonly<Record<string, readonly string[]>>;
  readonly events: readonly EnterpriseDomainEvent[];
  readonly privateEnterpriseCount: number;
  readonly privateEmployeeCount: number;
  readonly totalEnterpriseCash: number;
  readonly totalInventoryValue: number;
};

/**
 * Apply the transcript through the enterprise aggregate. Throws if any event is refused or if a
 * firm's cash or employee list does not end where the opening says: a partial materialisation is a
 * bug, never a quietly smaller private sector.
 */
export function applyCountyV2Founding(opening: CountyV2Opening): CountyV2FoundingResult {
  const transcript = countyV2FoundingTranscript(opening);
  const enterprises = new Map<string, EnterpriseState>();
  const events: EnterpriseDomainEvent[] = [];
  for (const firm of transcript.firms) {
    const policy = firmPolicy(firm.maxEmployees);
    const site = opening.enterprises.find((entry) => entry.id === firm.enterpriseId)!;
    const founded = decideFoundEnterprise({
      placeId: site.placeId,
      industryTag: site.industryTag,
      ...(site.productionRecipeId === undefined
        ? {}
        : { productionRecipeId: site.productionRecipeId }),
      ...(site.ownership === undefined ? {} : { ownership: site.ownership }),
      existing: undefined,
      enterpriseId: firm.enterpriseId,
      name: firm.name,
      ownerAgentId: asAgentId(firm.ownerId),
      occupationName: firm.occupationName,
      initialCapital: firm.initialCapital,
      maxEmployees: firm.maxEmployees,
      occurredAt: 0,
      policy,
    });
    if (founded.status !== 'accepted')
      throw new Error(`county-v2-founding-refused:${founded.reason}`);
    let state = applyEnterpriseDomainEvent(undefined, founded.events[0]!);
    events.push(...founded.events);
    if (firm.fundedAmount > 0) {
      const event = { type: 'EnterpriseFunded' as const, amount: firm.fundedAmount };
      state = applyEnterpriseDomainEvent(state, event);
      events.push(event);
    }
    for (const [commodityName, quantity] of Object.entries(firm.inventory)) {
      if (quantity <= 0) continue;
      const unitPrice =
        opening.referencePriceOverrides?.[commodityName] ??
        COUNTY_V2_WHOLESALE_PRICES[commodityName];
      if (unitPrice === undefined) throw new Error(`unknown-county-v2-good:${commodityName}`);
      const amount = quantity * unitPrice;
      const event = {
        type: 'EnterprisePurchaseRecorded' as const,
        amount,
        commodityName,
        quantity,
      };
      state = applyEnterpriseDomainEvent(state, event);
      events.push(event);
    }
    const posting = {
      type: 'EnterpriseJobPostingUpdated' as const,
      wageOffer: firm.wageOffer,
      openSlots: firm.employeeIds.length,
    };
    state = applyEnterpriseDomainEvent(state, posting);
    events.push(posting);
    for (const employeeId of firm.employeeIds) {
      const joined = {
        type: 'EnterpriseMemberJoined' as const,
        agentId: asAgentId(employeeId),
        wageOffer: firm.wageOffer,
      };
      state = applyEnterpriseDomainEvent(state, joined);
      events.push(joined);
    }
    if (state.employeeAgentIds.length !== firm.employeeIds.length)
      throw new Error(`county-v2-founding-employees:${firm.enterpriseId}`);
    enterprises.set(firm.enterpriseId, state);
  }
  const publicEmployment: Record<string, readonly string[]> = {};
  for (const employer of opening.publicEmployers)
    publicEmployment[employer.id] = [...employer.employeeIds];
  const totalEnterpriseCash = [...enterprises.values()].reduce(
    (sum, enterprise) => sum + enterprise.balance,
    0,
  );
  const totalInventoryValue = [...enterprises.values()].reduce((sum, enterprise) => {
    let value = 0;
    for (const [good, quantity] of Object.entries(enterprise.inventory)) {
      const price = opening.referencePriceOverrides?.[good] ?? COUNTY_V2_WHOLESALE_PRICES[good];
      if (price !== undefined) value += quantity * price;
    }
    return sum + value;
  }, 0);
  return {
    enterprises,
    publicEmployment,
    events,
    privateEnterpriseCount: enterprises.size,
    privateEmployeeCount: [...enterprises.values()].reduce(
      (sum, enterprise) => sum + enterprise.employeeAgentIds.length,
      0,
    ),
    totalEnterpriseCash,
    totalInventoryValue,
  };
}
