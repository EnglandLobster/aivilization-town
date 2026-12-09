import { TOWN_DEFINITION_V0, type TownDefinition, type W1Terms } from '@aivilization/worker';

/**
 * A complete W1 clause set over the frozen v0 catalog, used only by tests that exercise the
 * `definition-audit-v2` gate. It is deliberately a scripted fixture, not a town definition.
 */
export function w1Fixture(overrides: Partial<W1Terms> = {}): W1Terms {
  const terms: W1Terms = {
    production: {
      version: 'production-process-v2',
      recipes: [
        {
          version: 'production-process-v2',
          id: 'mill',
          inputs: { Wheat: 2 },
          outputs: { Flour: 1 },
          byproducts: {},
          skillRequirements: [{ tier: 'general', workMs: 3_600_000 }],
          siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 3_600_000 },
          tools: [],
          industryTag: 'food',
        },
        {
          version: 'production-process-v2',
          id: 'bake',
          inputs: { Flour: 1 },
          outputs: { Bread: 1 },
          byproducts: {},
          skillRequirements: [{ tier: 'general', workMs: 3_600_000 }],
          siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 3_600_000 },
          tools: [],
          industryTag: 'food',
        },
      ],
    },
    capacity: {
      version: 'premises-capacity-v2',
      facilities: [
        {
          kind: 'stove',
          role: 'production',
          capacity: { semantics: 'time-slot', slots: 1, slotMs: 3_600_000 },
        },
      ],
    },
    land: {
      version: 'land-tenure-v1',
      parcels: [
        { version: 'land-tenure-v1', parcelId: 'p1', owner: 'public', areaSqm: 10, use: 'shop' },
      ],
      leases: [
        {
          version: 'land-tenure-v1',
          leaseId: 'l1',
          parcelId: 'p1',
          lessorId: 'town',
          lesseeId: 'r1',
          use: 'shop',
          from: 0,
          to: 100,
          rentPerPeriod: 10,
          due: { version: 'due-schedule-v1', cadence: 'monthly', firstDueAt: 30, graceMs: 0 },
          transferable: true,
          subleaseAllowed: true,
        },
      ],
    },
    skills: {
      version: 'skill-tiers-v1',
      industryTags: ['food'],
      practiceHoursToTier: [100, 500],
      foundingQualifications: [],
    },
    orders: {
      version: 'standing-orders-v1',
      maxOpenPerResident: 3,
      executionCadenceMs: 1_000,
      defaultDue: { version: 'due-schedule-v1', cadence: 'daily', firstDueAt: 1_000, graceMs: 0 },
    },
    credit: { version: 'secured-credit-v1', maxLtvBps: 7_000, minPledgeValue: 1 },
    port: {
      version: 'outside-port-v3',
      currency: 'CNY',
      portDistanceKm: 10,
      freightPerKgKm: 0.5,
      goods: [
        {
          commodity: 'Wheat',
          unitWeightKg: 1,
          path: { referencePrice: 10, meanReversion: 0.1, volatility: 0, min: 5, max: 20 },
          importMarkup: 0.1,
          exportDiscount: 0.1,
          dailyImportDepth: 100,
          dailyExportDepth: 100,
        },
        {
          commodity: 'Flour',
          unitWeightKg: 1,
          path: { referencePrice: 100, meanReversion: 0.1, volatility: 0, min: 50, max: 200 },
          importMarkup: 0.1,
          exportDiscount: 0.1,
          dailyImportDepth: 100,
          dailyExportDepth: 100,
        },
        {
          commodity: 'Bread',
          unitWeightKg: 1,
          path: { referencePrice: 300, meanReversion: 0.1, volatility: 0, min: 100, max: 600 },
          importMarkup: 0.1,
          exportDiscount: 0.1,
          dailyImportDepth: 100,
          dailyExportDepth: 100,
        },
      ],
    },
    transfers: {
      version: 'definition-transfers-v1',
      currency: 'CNY',
      rules: [
        { ruleId: 'grant', kind: 'superior-grant', cadence: 'monthly', perCapita: 1 },
        {
          ruleId: 'remit',
          kind: 'remittance',
          cadence: 'monthly',
          fixedAmount: 5,
          householdId: 'h1',
          // Founding creates no household common account; the remittance names its resident.
          recipientResidentId: 'resident-1',
        },
      ],
    },
    sectorTax: {
      version: 'sector-tax-v1',
      currency: 'CNY',
      items: [{ industryTag: 'food', rateBps: 300, threshold: 0 }],
    },
    openingBalanceSheet: {
      version: 'opening-balance-sheet-v1',
      currency: 'CNY',
      accounts: [
        {
          sector: 'household',
          cash: 100,
          deposits: 0,
          loansReceivable: 0,
          loansPayable: 0,
          inventoryValue: 0,
          fixedCapitalValue: 0,
        },
        {
          sector: 'outside',
          cash: 0,
          deposits: 0,
          loansReceivable: 0,
          loansPayable: 100,
          inventoryValue: 0,
          fixedCapitalValue: 0,
        },
      ],
    },
    auditGate: { version: 'definition-audit-v2', requireZeroErrors: true },
  };
  return { ...terms, ...overrides };
}

export function gatedDefinition(overrides: Partial<W1Terms> = {}): TownDefinition {
  return { ...structuredClone(TOWN_DEFINITION_V0), w1: w1Fixture(overrides) };
}

/** The clean fixture with Bread's reference price raised until a recipe clears a profit. */
export function failingDefinition(): TownDefinition {
  const base = w1Fixture();
  return gatedDefinition({
    port: {
      ...base.port,
      goods: base.port.goods.map((good) =>
        good.commodity === 'Bread'
          ? {
              ...good,
              path: { ...good.path, referencePrice: 10_000, min: 1_000, max: 20_000 },
            }
          : good,
      ),
    },
  });
}
