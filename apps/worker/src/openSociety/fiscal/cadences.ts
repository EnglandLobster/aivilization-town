/**
 * Generation-2 fiscal, utility, and environmental cadences:
 *
 * - Daily (`DAY_MS`):
 *   - `environment-field-v1`: settles place-level `waste-pile` and `pollution` readings from
 *     committed waste stocks and production byproducts, then records bounded exposure
 *     (`EnvironmentExposureRecorded`) for living residents present where readings exceed threshold.
 * - Monthly (`periodDays * DAY_MS`, 30 days):
 *   - `utility-network-v1`: records meter readings for active metered connections, settles each
 *     carrier's supply/rationing/outside-purchase plan (`planUtilityPeriodInWorld`), bills active
 *     connections into the treasury, and converts unpaid bills into `utility` obligations owed to
 *     `public` (no overdraft, money supply conserved).
 *   - `sector-tax-v1` & `sector-tax-v2`: assesses monthly enterprise sales against the effective
 *     public/definition sector-tax schedule (`chargeSectorTax` into treasury; `planSectorSubsidy`
 *     from named public budget accounts).
 *
 * Runs only in generation-2 towns (`definition.gen2 !== undefined`), boundary by boundary in time
 * order, applying each boundary's facts before computing the next so multi-day jumps agree with
 * day-by-day stepping.
 */
import type { AgreementEvent, Obligation } from '@aivilization/agreements';
import {
  createMoneyTransfer,
  decidePortTrade,
  economicAccount,
  getSpotPrice,
  isExternalTradePolicyV2,
  portDayOf,
  portDepthRemaining,
  portGoodOf,
  portReferencePriceAt,
  quoteExternalTrade,
  type PortDepthUsage,
} from '@aivilization/economy';
import {
  householdUtilityPeriodUsage,
  networkCapacityAt,
  networkTariffOf,
  type EnvironmentFieldKind,
} from '@aivilization/premises';
import { createEventEnvelope } from '@aivilization/sim-core';
import { guardianOf } from '@aivilization/society';
import { wardsWithoutMind } from '../household/wardCare';
import {
  applyWorldEvent,
  chargeSectorTax,
  DEFAULT_HOUSEHOLD_UTILITY_USAGE,
  enterprisePartyId,
  environmentExposureFact,
  environmentFieldLedgerOf,
  environmentFieldSettlementFact,
  handleAgentTradePortCommand,
  isAgentOnOutwork,
  planSectorSubsidy,
  planStateOwnedDailySubsidy,
  planUtilityPeriodInWorld,
  readStateOwnedState,
  readW3CityProjection,
  resolveMarketPool,
  sectorTaxScheduleOf,
  sectorTaxScheduleV2Of,
  stateOwnedSupplierForCarrier,
  townExternalTradeAnchors,
  utilityNetworkLedgerOf,
  wastePileSources,
  type TownDefinition,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { periodEnterpriseSales, periodLabel, readCityLedgerFamily } from '../city/cityState';
import { countyV3FamilyOpeningOfDefinition } from '../countyV2Founding';
import { PUBLIC_CREDITOR } from '../housing/publicRent';
import { outsidePortV3SeedOf, outsidePortV3TermsOf } from '../outsidePortV3Commands';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';

const DAY_MS = 86_400_000;
const MONTH_DAYS = 30;
const MONTH_MS = MONTH_DAYS * DAY_MS;
const EXPOSURE_DWELL_MS = 8 * 3_600_000;

/** First living adult currently in town (not away on outwork) in a household to pay home bills. */
function householdPayerOf(
  world: WorldProjection,
  state: OpenSocietyState,
  definition: TownDefinition,
  householdId: string,
): string | undefined {
  const opening = countyV3FamilyOpeningOfDefinition(definition);
  const household = opening?.households.find((entry) => entry.householdId === householdId);
  if (household === undefined) return undefined;
  const candidates = [...household.memberIds]
    .sort()
    .filter(
      (memberId) =>
        world.agents[memberId] !== undefined &&
        state.residents[memberId]?.deceased === undefined &&
        !isAgentOnOutwork(world, memberId),
    );
  for (const memberId of candidates) {
    const resident = opening?.residents.find((r) => r.id === memberId);
    if (resident === undefined || resident.lifeStage === 'adult' || resident.lifeStage === 'elder')
      return memberId;
  }
  return candidates[0];
}

/**
 * Living occupants currently in town (excluding members away on outwork) & coarse home size
 * (`residentialTier`) of a household for utility consumption. Counts living opening members plus
 * any living newborn/ward whose guardian is in the household and shares the same residence;
 * returns 0 occupants if nobody is home.
 */
function householdUtilityProfileOf(
  world: WorldProjection,
  state: OpenSocietyState,
  definition: TownDefinition,
  householdId: string,
):
  | {
      readonly livingOccupants: number;
      readonly homeSizeTier: number;
      readonly activeEbikes: number;
    }
  | undefined {
  const opening = countyV3FamilyOpeningOfDefinition(definition);
  const household = opening?.households.find((entry) => entry.householdId === householdId);
  if (household === undefined) return undefined;
  const members = new Set<string>();
  for (const memberId of household.memberIds) {
    if (
      world.agents[memberId] !== undefined &&
      state.residents[memberId]?.deceased === undefined &&
      !isAgentOnOutwork(world, memberId)
    ) {
      members.add(memberId);
    }
  }
  // Include living newborns/wards residing with a guardian who belongs to this household.
  const guardianships = state.lifeCourse?.guardianships;
  if (guardianships !== undefined) {
    for (const residentId of Object.keys(state.lifeCourse?.residents ?? {})) {
      const guardianId = guardianOf(guardianships, residentId);
      if (
        guardianId !== undefined &&
        members.has(guardianId) &&
        world.agents[residentId] !== undefined &&
        state.residents[residentId]?.deceased === undefined &&
        world.agents[residentId].residenceLocationId === household.residenceLocationId
      ) {
        members.add(residentId);
      }
    }
  }
  let homeSizeTier = 1;
  for (const memberId of members) {
    const tier = world.agents[memberId]?.residentialTier ?? 1;
    if (tier > homeSizeTier) homeSizeTier = tier;
  }
  let activeEbikes = 0;
  const ebikeTerms = definition.gen2?.ebikes;
  if (ebikeTerms !== undefined) {
    for (const memberId of members) {
      for (const lot of world.agents[memberId]?.durableGoods ?? []) {
        if (
          lot.commodityName === ebikeTerms.commodity &&
          lot.quantity > 0 &&
          lot.expiresAt > world.clock.now
        )
          activeEbikes += lot.quantity;
      }
    }
  }
  return { livingOccupants: members.size, homeSizeTier, activeEbikes };
}

/** Resolve payer account (cash source) and debtor resident (for unpaid obligation) of a utility connection. */
function utilityPayerOf(
  world: WorldProjection,
  state: OpenSocietyState,
  definition: TownDefinition,
  accountId: string,
):
  | {
      readonly payerAccountId: string;
      readonly accountKind: 'agent' | 'enterprise';
      readonly debtorId?: string;
      readonly balance: number;
    }
  | undefined {
  const enterprise = world.enterprises[accountId];
  if (enterprise !== undefined) {
    return {
      payerAccountId: enterprise.enterpriseId,
      accountKind: 'enterprise',
      ...(enterprise.ownerAgentId !== undefined &&
      world.agents[enterprise.ownerAgentId] !== undefined
        ? { debtorId: enterprise.ownerAgentId }
        : {}),
      balance: enterprise.balance,
    };
  }
  const agent = world.agents[accountId];
  if (agent !== undefined) {
    return {
      payerAccountId: agent.agentId,
      accountKind: 'agent',
      debtorId: agent.agentId,
      balance: agent.balance,
    };
  }
  const head = householdPayerOf(world, state, definition, accountId);
  if (head !== undefined) {
    const headAgent = world.agents[head];
    if (headAgent !== undefined) {
      return {
        payerAccountId: head,
        accountKind: 'agent',
        debtorId: head,
        balance: headAgent.balance,
      };
    }
  }
  return undefined;
}

/** Deterministic metered usage for an active enterprise connection over one period (whole units). */
function meteredPeriodUsage(
  world: WorldProjection,
  enterpriseId: string,
  periodSalesCents: number,
  carrier: string,
  periodDays: number,
): number {
  const firm = world.enterprises[enterpriseId];
  const staff = firm === undefined ? 0 : Math.max(1, firm.employeeAgentIds.length + 1);
  // Base monthly consumption for an open shop scaled to periodDays + activity proportional to sales volume.
  const monthlyBase = carrier === '水' ? 6 * staff : 24 * staff;
  const base = Math.max(1, Math.round((monthlyBase * periodDays) / MONTH_DAYS));
  const activity = Math.floor(Math.max(0, periodSalesCents) / (carrier === '水' ? 40_000 : 12_000));
  return Math.max(1, base + activity);
}

export function advanceFiscalCadences(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly from: number;
  readonly now: number;
}): OpenSocietyEffects | undefined {
  if (input.now <= input.from) return undefined;
  const definition = input.manifest.townDefinition;
  if (definition?.gen2 === undefined) return undefined;

  const w1 = new Set<string>(input.manifest.enabledW1Features ?? []);
  const w2a = new Set<string>(input.manifest.enabledW2aFeatures ?? []);
  const envOn =
    w2a.has('environment-field-v1') && environmentFieldLedgerOf(input.state.world) !== undefined;
  const utilityOn =
    w2a.has('utility-network-v1') && utilityNetworkLedgerOf(input.state.world) !== undefined;
  const sectorTaxOn =
    (w1.has('sector-tax-v1') || w2a.has('sector-tax-v2')) &&
    definition.w1?.sectorTax !== undefined &&
    definition.w2?.sectorTax !== undefined;
  const stateOwnedOn = readStateOwnedState(input.state.world) !== undefined;

  if (!envOn && !utilityOn && !sectorTaxOn && !stateOwnedOn) return undefined;

  let world = input.state.world;
  const worldEvents: WorldEvent[] = [];
  const agreementEvents: AgreementEvent[] = [];
  const portTerms = outsidePortV3TermsOf(input.manifest);
  const portSeed = outsidePortV3SeedOf(input.manifest);
  let portUsageDay = -1;
  let portUsage: PortDepthUsage = {};
  const cityLedger = readCityLedgerFamily(input.state.w3?.families.cityLedger);
  const utilityPeriodDays =
    utilityNetworkLedgerOf(world)?.law.periodDays ??
    definition.w3?.districts?.utilityLaw?.periodDays ??
    MONTH_DAYS;
  const utilityPeriodMs = utilityPeriodDays * DAY_MS;

  const emit = (type: string, payload: unknown, at: number, key: string): void => {
    const sequence = input.state.worldSequence + 1 + worldEvents.length;
    const event = createEventEnvelope({
      id: `cadence:${key}:${type}`,
      simulationId: input.manifest.simulationId,
      commandId: `cadence:${key}`,
      type,
      occurredAt: at,
      sequence,
      payload,
    }) as unknown as WorldEvent;
    world = applyWorldEvent(world, event);
    worldEvents.push(event);
  };

  const first = Math.floor(input.from / DAY_MS) * DAY_MS + DAY_MS;
  for (let boundary = first; boundary <= input.now; boundary += DAY_MS) {
    if (boundary <= input.from) continue;
    const dayIndex = boundary / DAY_MS;

    // 1. Daily environment field settlement & resident health exposure.
    if (envOn) {
      const fieldLedger = environmentFieldLedgerOf(world);
      if (fieldLedger !== undefined) {
        const places = new Set<string>();
        for (const pile of wastePileSources(world))
          if (pile.magnitude > 0) places.add(pile.locationId);
        for (const source of fieldLedger.sources) places.add(source.locationId);
        for (const entry of Object.values(fieldLedger.entries))
          if (entry.reading > 0.01) places.add(entry.locationId);

        const settledKinds: readonly EnvironmentFieldKind[] = ['waste-pile', 'pollution'];
        for (const locationId of [...places].sort()) {
          for (const kind of settledKinds) {
            const fact = environmentFieldSettlementFact(world, { locationId, kind, at: boundary });
            if (
              fact.reading <= 0 &&
              (fieldLedger.entries[`${locationId}\u0000${kind}`]?.reading ?? 0) <= 0
            )
              continue;
            emit(
              'EnvironmentFieldSettled',
              fact,
              boundary,
              `env-settle:${dayIndex}:${locationId}:${kind}`,
            );
          }
        }

        const updatedFields = environmentFieldLedgerOf(world)!;
        const travelling = world.transitByAgent ?? {};
        const dependents: ReadonlySet<string> =
          input.state.childhood?.dependentBodies === 'not-simulated'
            ? new Set(wardsWithoutMind(input.state))
            : new Set();
        for (const residentId of Object.keys(input.state.residents).sort()) {
          if (input.state.residents[residentId]?.deceased !== undefined) continue;
          // Dependents' bodies are not simulated (`childhood.dependentBodies`): no exposure harm.
          if (dependents.has(residentId)) continue;
          const agent = world.agents[residentId];
          if (
            agent === undefined ||
            agent.locationId === null ||
            travelling[residentId] !== undefined
          )
            continue;
          for (const kind of settledKinds) {
            const response = updatedFields.law.doseResponses.find((r) => r.fieldKind === kind);
            const entry = updatedFields.entries[`${agent.locationId}\u0000${kind}`];
            if (
              response === undefined ||
              entry === undefined ||
              entry.reading <= response.threshold
            )
              continue;
            const exposure = environmentExposureFact(world, {
              residentId,
              locationId: agent.locationId,
              kind,
              at: boundary,
              dwellMs: EXPOSURE_DWELL_MS,
            });
            if (exposure.healthDelta > 0) {
              const previous = agent.physiology;
              const nextHealth = Math.max(0, previous.health - exposure.healthDelta);
              const emitsPhysiology = nextHealth !== previous.health;
              const exposureKey = `env-exposure:${dayIndex}:${residentId}:${kind}`;
              emit(
                'EnvironmentExposureRecorded',
                emitsPhysiology ? { ...exposure, physiologyEventEmitted: true } : exposure,
                boundary,
                exposureKey,
              );
              if (emitsPhysiology) {
                emit(
                  'PhysiologyChanged',
                  {
                    agentId: agent.agentId,
                    previous,
                    next: { ...previous, health: nextHealth },
                    reason: `environment-exposure:${kind}`,
                  },
                  boundary,
                  exposureKey,
                );
              }
            }
          }
        }
      }
    }

    const importStateOwnedDeficit = (
      enterpriseId: string,
      commodity: string,
      deficit: number,
      key: string,
    ): void => {
      if (deficit <= 0) return;
      const enterprise = world.enterprises[enterpriseId];
      if (enterprise === undefined || enterprise.status === 'closed') return;
      if (portTerms !== undefined) {
        const good = portGoodOf(portTerms, commodity);
        if (good === undefined) return;
        const day = portDayOf(boundary);
        if (day !== portUsageDay) {
          portUsageDay = day;
          portUsage = {};
        }
        const referencePrice = portReferencePriceAt(good, portSeed, day);
        const availableCash = Math.floor(Math.max(0, enterprise.balance));
        const remaining = portDepthRemaining(good, 'import', portUsage);
        let lo = 0;
        let hi = Math.min(Math.floor(deficit + 1e-9), Math.floor(remaining + 1e-9));
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2);
          const decision = decidePortTrade({
            terms: portTerms,
            commodity,
            direction: 'import',
            quantity: mid,
            referencePrice,
            usage: portUsage,
            at: boundary,
          });
          if (decision.accepted && decision.quote.total <= availableCash) lo = mid;
          else hi = mid - 1;
        }
        if (lo <= 0) return;
        const handled = handleAgentTradePortCommand({
          command: {
            id: `cadence:${key}`,
            simulationId: input.manifest.simulationId,
            issuedAt: boundary,
            actorId: enterprise.ownerAgentId,
            payload: {
              commodity,
              direction: 'import',
              quantity: lo,
              asEnterpriseId: enterpriseId,
            },
          },
          projection: world,
          nextSequence: input.state.worldSequence + 1 + worldEvents.length,
          terms: portTerms,
          seed: portSeed,
          usage: portUsage,
        });
        if (handled.status !== 'accepted') return;
        const event = handled.event as unknown as WorldEvent;
        world = applyWorldEvent(world, event);
        worldEvents.push(event);
        portUsage = handled.usage;
        return;
      }
      const extPolicy =
        world.townSafeguards?.policy.externalTrade ?? definition.economy.externalTrade;
      const pool = resolveMarketPool(world, {
        regionId: undefined,
        commodity,
      });
      if (extPolicy === undefined || pool === undefined) return;
      const spotPrice = getSpotPrice(pool);
      const balanceBefore = world.externalTrade?.balancesByCommodity[commodity] ?? 0;
      const outside = world.outsideTrader?.policy;
      const anchors = isExternalTradePolicyV2(extPolicy)
        ? townExternalTradeAnchors(world, commodity, boundary)
        : {};
      const quoteFor = (qty: number) =>
        quoteExternalTrade({
          direction: 'import',
          policy: extPolicy,
          spotPrice,
          quantity: qty,
          netExportBalance: balanceBefore,
          ...(outside ? { spreadRatio: outside.halfSpread } : {}),
          ...anchors,
        });
      const availableCash = Math.floor(Math.max(0, enterprise.balance));
      let lo = 0;
      let hi = deficit;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        const q = quoteFor(mid);
        if (q.total <= availableCash) lo = mid;
        else hi = mid - 1;
      }
      if (lo > 0) {
        const quote = quoteFor(lo);
        emit(
          'ExternalTradeExecuted',
          {
            trader: { enterpriseId },
            direction: 'import' as const,
            commodityName: commodity,
            quantity: lo,
            unitPrice: quote.unitPrice,
            totalCurrency: quote.total,
            balanceBefore,
            balanceAfter: balanceBefore - lo,
            spotPrice,
            policyVersion: extPolicy.policyVersion,
            ...(isExternalTradePolicyV2(extPolicy)
              ? {
                  referencePrice: quote.referencePrice,
                  referenceAnchor: extPolicy.referenceAnchor,
                }
              : {}),
          },
          boundary,
          key,
        );
      }
    };

    // 2. Utility metering, state-owned supply, period settlement, rationing and billing.
    //    Runs before daily fiscal loss-coverage on billing days so real utility revenue enters
    //    `power-station` / `water-works` before subsidy/restock runs.
    if (utilityOn && boundary % utilityPeriodMs === 0) {
      const periodIndex = boundary / utilityPeriodMs;
      const periodStart = boundary - utilityPeriodMs;
      const startDay = Math.floor(periodStart / DAY_MS);
      const endDay = Math.floor(boundary / DAY_MS);
      const salesInPeriod = periodEnterpriseSales(cityLedger, startDay, endDay);
      const ledger = utilityNetworkLedgerOf(world);
      if (ledger !== undefined) {
        const cityNetworks = readW3CityProjection(world)?.networks;
        const demandPerConn = definition.w3?.districts?.utilityLaw?.demandPerConnectionPerDay ?? 12;
        const graceMs = Math.min(3, Math.max(1, utilityPeriodDays)) * DAY_MS;
        const carriers = ledger.law.terms.carriers
          .map((c) => c.commodity)
          .sort((a, b) => a.localeCompare(b, 'zh'));

        for (const carrier of carriers) {
          const currentLedger = utilityNetworkLedgerOf(world)!;
          const supplier = stateOwnedSupplierForCarrier(world, carrier);
          const usageRates =
            supplier?.record.householdUsage ?? DEFAULT_HOUSEHOLD_UTILITY_USAGE[carrier];
          const activeConnections = Object.values(currentLedger.connections)
            .filter((conn) => conn.carrier === carrier && conn.activeAt !== undefined)
            .sort((a, b) => a.connectionId.localeCompare(b.connectionId, 'en'));
          if (activeConnections.length === 0) continue;

          const demands: { connectionId: string; requested: number; priorityKey: string }[] = [];
          for (const conn of activeConnections) {
            // A state-owned station does not bill itself for its own distributed carrier.
            if (supplier !== undefined && conn.accountId === supplier.enterpriseId) continue;
            if (conn.mode === 'metered' && conn.meterId !== undefined) {
              const meter = currentLedger.meters[conn.meterId];
              if (meter !== undefined) {
                let usage: number;
                if (conn.customerKind === 'household') {
                  const profile = householdUtilityProfileOf(
                    world,
                    input.state,
                    definition,
                    conn.accountId,
                  );
                  if (profile === undefined || profile.livingOccupants <= 0) continue;
                  usage = householdUtilityPeriodUsage({
                    baseDailyPerSize: usageRates?.baseDailyPerSize ?? 1,
                    perOccupantDaily: usageRates?.perOccupantDaily ?? 1,
                    homeSizeTier: profile.homeSizeTier,
                    livingOccupants: profile.livingOccupants,
                    periodDays: utilityPeriodDays,
                  });
                  // ebike-mobility-v1: charging an active electric bike adds a coarse daily load
                  // to the household's metered electricity (billed as part of the same meter).
                  const ebikeTerms = definition.gen2?.ebikes;
                  if (
                    carrier === '电' &&
                    ebikeTerms !== undefined &&
                    profile.activeEbikes > 0 &&
                    ebikeTerms.chargeKwhPerDay > 0
                  )
                    usage += Math.max(
                      1,
                      Math.round(
                        profile.activeEbikes * ebikeTerms.chargeKwhPerDay * utilityPeriodDays,
                      ),
                    );
                } else {
                  usage = meteredPeriodUsage(
                    world,
                    conn.accountId,
                    salesInPeriod[conn.accountId] ?? 0,
                    carrier,
                    utilityPeriodDays,
                  );
                }
                if (usage <= 0) continue;
                const nextReading = meter.lastReading + usage;
                emit(
                  'MeterReadingRecorded',
                  {
                    meterId: meter.meterId,
                    connectionId: conn.connectionId,
                    at: boundary,
                    reading: nextReading,
                    readById: supplier?.enterprise.ownerAgentId ?? 'system',
                    laborMs: 60_000,
                  },
                  boundary,
                  `utility-meter:${periodIndex}:${conn.connectionId}`,
                );
                demands.push({
                  connectionId: conn.connectionId,
                  requested: usage,
                  priorityKey: conn.customerKind,
                });
              }
            } else {
              demands.push({
                connectionId: conn.connectionId,
                requested: Math.max(1, demandPerConn * utilityPeriodDays),
                priorityKey: conn.customerKind,
              });
            }
          }

          if (demands.length === 0) continue;

          const latestLedger = utilityNetworkLedgerOf(world)!;
          const tariff = networkTariffOf(latestLedger.law, carrier);
          const assetCap = networkCapacityAt(latestLedger, carrier, boundary);
          const districtCap =
            cityNetworks === undefined
              ? 0
              : Object.entries(cityNetworks)
                  .filter(([key]) => key.endsWith(`/${carrier}`))
                  .reduce((sum, [, entry]) => sum + entry.capacityPerDay, 0) * utilityPeriodDays;
          const localProduction = Math.min(assetCap, districtCap > 0 ? districtCap : assetCap);
          const outsideLimit =
            tariff === undefined || tariff.outsideUnitPrice <= 0
              ? 0
              : Math.floor(Math.max(0, world.treasury ?? 0) / tariff.outsideUnitPrice);

          const outcome = planUtilityPeriodInWorld(world, {
            carrier,
            periodStart,
            periodEnd: boundary,
            localProduction,
            outsideLimit,
            demands,
          });

          // State-owned utility physically supplies delivered + loss units from its warehouse
          // (procuring wholesale deficit from the external grid/network when warehouse is short).
          let supplierEnterpriseId: string | undefined;
          let suppliedFromStock: number | undefined;
          if (supplier !== undefined) {
            const supplyNeeded = outcome.plan.used + outcome.plan.loss;
            if (supplyNeeded > 0) {
              const warehouseBefore = Math.floor(
                world.enterprises[supplier.enterpriseId]?.inventory[carrier] ?? 0,
              );
              const shortfall = supplyNeeded - warehouseBefore;
              if (shortfall > 0) {
                importStateOwnedDeficit(
                  supplier.enterpriseId,
                  carrier,
                  shortfall,
                  `so-supply-import:${periodIndex}:${supplier.enterpriseId}`,
                );
              }
              const warehouseNow = Math.floor(
                world.enterprises[supplier.enterpriseId]?.inventory[carrier] ?? 0,
              );
              const drawn = Math.min(warehouseNow, supplyNeeded);
              if (drawn > 0) {
                supplierEnterpriseId = supplier.enterpriseId;
                suppliedFromStock = drawn;
              }
            }
          }

          emit(
            'NetworkPeriodSettled',
            {
              ...outcome.periodFact,
              ...(supplierEnterpriseId === undefined ? {} : { supplierEnterpriseId }),
              ...(suppliedFromStock === undefined ? {} : { suppliedFromStock }),
            },
            boundary,
            `utility-period:${periodIndex}:${carrier}`,
          );
          for (const ration of outcome.rationFacts) {
            emit(
              'NetworkRationed',
              ration,
              boundary,
              `utility-ration:${periodIndex}:${ration.connectionId}`,
            );
          }
          if (
            outcome.outsideFact !== undefined &&
            (world.treasury ?? 0) + 1e-9 >= outcome.outsideFact.amount
          ) {
            emit(
              'NetworkOutsidePurchased',
              outcome.outsideFact,
              boundary,
              `utility-outside:${periodIndex}:${carrier}`,
            );
          }
          for (const bill of outcome.bills) {
            if (bill.amount <= 0) continue;
            const conn = utilityNetworkLedgerOf(world)?.connections[bill.connectionId];
            if (conn === undefined) continue;
            if (supplier !== undefined && conn.accountId === supplier.enterpriseId) continue;
            const payer = utilityPayerOf(world, input.state, definition, conn.accountId);
            if (payer === undefined) continue;
            const amount = Math.round(bill.amount);
            const canPay = payer.balance + 1e-9 >= amount;
            const payeeEnterpriseId = supplier?.enterpriseId;
            const transaction =
              canPay &&
              payeeEnterpriseId !== undefined &&
              payer.payerAccountId !== payeeEnterpriseId
                ? createMoneyTransfer({
                    transactionId: `cadence:utility-bill:${periodIndex}:${bill.connectionId}`,
                    reason: `utility-bill:${carrier}`,
                    from: economicAccount(payer.accountKind, payer.payerAccountId),
                    to: economicAccount('enterprise', payeeEnterpriseId),
                    amount,
                  })
                : undefined;
            emit(
              'NetworkUsageBilled',
              {
                connectionId: bill.connectionId,
                at: boundary,
                change: 'billed',
                carrier: bill.carrier,
                mode: bill.mode,
                quantity: bill.quantity,
                amount,
                payerAccountId: payer.payerAccountId,
                ...(payeeEnterpriseId === undefined ? {} : { payeeEnterpriseId }),
                ...(transaction === undefined ? {} : { transaction }),
                ...(canPay ? {} : { unpaid: true }),
              },
              boundary,
              `utility-bill:${periodIndex}:${bill.connectionId}`,
            );
            // Unpaid utility bills record open arrears (shown in stakes & dossier); the engine
            // never cuts off supply automatically — any disconnection is an institutional decision.
            if (!canPay && payer.debtorId !== undefined && input.state.agreements !== undefined) {
              // Keep obligation ID well within `agreementCatalog`'s 40-char `ref` limit across long runs.
              const obligation: Obligation = {
                id: `u:${periodIndex}:${bill.connectionId}`,
                source: { kind: 'utility', id: bill.connectionId },
                debtorId: payer.debtorId,
                creditorId:
                  payeeEnterpriseId !== undefined
                    ? enterprisePartyId(payeeEnterpriseId)
                    : PUBLIC_CREDITOR,
                content: { kind: 'money', amountCents: amount },
                dueAt: boundary,
                graceUntil: boundary + graceMs,
                status: 'open',
                createdAt: boundary,
              };
              agreementEvents.push({ type: 'ObligationChanged', change: 'created', obligation });
            }
          }
        }
      }
    }

    // 2.5 Daily state-owned public-utility fiscal loss backstop & supply continuity.
    const stateOwned = stateOwnedOn ? readStateOwnedState(world) : undefined;
    if (stateOwned !== undefined) {
      const enterpriseIds = Object.keys(stateOwned.enterprises).sort((a, b) =>
        a.localeCompare(b, 'en'),
      );
      for (const enterpriseId of enterpriseIds) {
        // (a) Fiscal loss-coverage transfer from town treasury up to governed dailySubsidyCap
        //     and cashFloor (real domestic transfer, moneySupply delta === 0; partial with
        //     recorded shortfall when treasury is short).
        const subsidy = planStateOwnedDailySubsidy({
          projection: world,
          enterpriseId,
          at: boundary,
          transactionId: `cadence:so-subsidy:${dayIndex}:${enterpriseId}`,
        });
        if (subsidy !== undefined) {
          emit(
            'StateOwnedSubsidySettled',
            subsidy,
            boundary,
            `so-subsidy:${dayIndex}:${enterpriseId}`,
          );
        }

        // (b) Continuity of supply: guarantee the regulated utility commodity never runs dry
        //     on the town counter (buying deficit from external grid/network when affordable,
        //     then restocking/reopening the enterprise's counter within [minPrice, maxPrice]).
        const record = readStateOwnedState(world)?.enterprises[enterpriseId];
        const enterprise = world.enterprises[enterpriseId];
        if (
          record === undefined ||
          enterprise === undefined ||
          enterprise.status === 'closed' ||
          record.minShelfTarget <= 0
        )
          continue;

        const findActiveCounter = (projection: WorldProjection) =>
          Object.values(projection.residentCommerce?.offers ?? {})
            .filter(
              (offer) =>
                offer.active &&
                offer.counter === true &&
                offer.sellerAccount?.kind === 'enterprise' &&
                offer.sellerAccount.id === enterpriseId &&
                offer.commodity === record.commodity,
            )
            .sort((a, b) => a.id.localeCompare(b.id, 'en'))[0];

        const counterBefore = findActiveCounter(world);
        const shelfBefore = counterBefore?.shelf ?? 0;
        const warehouseBefore = Math.floor(enterprise.inventory[record.commodity] ?? 0);
        const deficit = record.minShelfTarget - (warehouseBefore + shelfBefore);

        if (deficit > 0) {
          importStateOwnedDeficit(
            enterpriseId,
            record.commodity,
            deficit,
            `so-import:${dayIndex}:${enterpriseId}`,
          );
        }

        // Restock or reopen counter from enterprise warehouse, keeping price inside [minPrice, maxPrice].
        const commerce = world.residentCommerce;
        const firmNow = world.enterprises[enterpriseId];
        if (
          commerce?.counter !== undefined &&
          firmNow !== undefined &&
          firmNow.placeId !== undefined
        ) {
          const activeOffer = findActiveCounter(world);
          const warehouseNow = Math.floor(firmNow.inventory[record.commodity] ?? 0);
          if (activeOffer !== undefined) {
            const currentShelf = activeOffer.shelf ?? 0;
            const clampedPrice = Math.min(
              record.maxPrice,
              Math.max(record.minPrice, activeOffer.unitPrice),
            );
            const addShelf = Math.min(
              warehouseNow,
              Math.max(0, record.minShelfTarget - currentShelf),
              Math.max(0, commerce.counter.maxShelf - currentShelf),
            );
            if (addShelf > 0 || clampedPrice !== activeOffer.unitPrice) {
              const nextShelf = currentShelf + addShelf;
              emit(
                'ResidentCommerceCommitted',
                {
                  policyVersion: 'resident-commerce-v1' as const,
                  events: [
                    {
                      type: 'OfferChanged' as const,
                      offer: {
                        ...activeOffer,
                        unitPrice: clampedPrice,
                        shelf: nextShelf,
                        maxQuantity: Math.max(activeOffer.maxQuantity, nextShelf),
                        revision:
                          clampedPrice !== activeOffer.unitPrice
                            ? activeOffer.revision + 1
                            : activeOffer.revision,
                      },
                    },
                  ],
                  transactions: [],
                  stockTransfers:
                    addShelf > 0
                      ? [
                          {
                            commodity: record.commodity,
                            from: enterpriseId,
                            fromKind: 'enterprise' as const,
                            to: 'escrow',
                            quantity: addShelf,
                          },
                        ]
                      : [],
                },
                boundary,
                `so-shelf:${dayIndex}:${enterpriseId}`,
              );
            }
          } else if (warehouseNow > 0) {
            const openShelf = Math.min(
              warehouseNow,
              record.minShelfTarget,
              commerce.counter.maxShelf,
            );
            if (openShelf > 0) {
              const clampedPrice = Math.min(
                record.maxPrice,
                Math.max(record.minPrice, record.defaultPrice),
              );
              const offerId = `so-counter:${enterpriseId}:${dayIndex}`;
              emit(
                'ResidentCommerceCommitted',
                {
                  policyVersion: 'resident-commerce-v1' as const,
                  events: [
                    {
                      type: 'OfferChanged' as const,
                      offer: {
                        id: offerId,
                        sellerId: firmNow.ownerAgentId,
                        sellerAccount: { kind: 'enterprise' as const, id: enterpriseId },
                        kind: 'goods' as const,
                        commodity: record.commodity,
                        description: `${firmNow.name}现货 ${record.commodity}`,
                        unitPrice: clampedPrice,
                        maxQuantity: Math.max(openShelf, record.minShelfTarget * 4),
                        placeId: firmNow.placeId,
                        deliveryMode: 'in-person' as const,
                        confirmationTimeoutMs: 86_400_000,
                        counter: true as const,
                        shelf: openShelf,
                        revision: 1,
                        active: true,
                        at: boundary,
                      },
                    },
                  ],
                  transactions: [],
                  stockTransfers: [
                    {
                      commodity: record.commodity,
                      from: enterpriseId,
                      fromKind: 'enterprise' as const,
                      to: 'escrow',
                      quantity: openShelf,
                    },
                  ],
                },
                boundary,
                `so-open:${dayIndex}:${enterpriseId}`,
              );
            }
          }
        }
      }
    }

    // 3. Monthly sector tax (sector-tax-v1) & sector subsidy (sector-tax-v2).
    if (sectorTaxOn && boundary % MONTH_MS === 0) {
      const monthIndex = boundary / MONTH_MS;
      const period = periodLabel(
        monthIndex - 1,
        definition.w2b?.statistics?.priceBasket.basePeriod ?? '2024-01',
      );
      const startDay = (monthIndex - 1) * MONTH_DAYS;
      const endDay = monthIndex * MONTH_DAYS;
      const salesByFirm = periodEnterpriseSales(cityLedger, startDay, endDay);
      const scheduleV1 = sectorTaxScheduleOf(world, definition.w1.sectorTax);
      const scheduleV2 = sectorTaxScheduleV2Of(world, definition.w2.sectorTax);

      const firms = Object.values(world.enterprises)
        .filter((firm) => firm.status === 'active' && firm.industryTag !== undefined)
        .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));

      for (const firm of firms) {
        const industryTag = firm.industryTag!;
        const base = Math.round(salesByFirm[firm.enterpriseId] ?? 0);
        if (base <= 0) continue;

        if (w1.has('sector-tax-v1')) {
          const assessmentId = `sector-tax:${period}:${firm.enterpriseId}`;
          const charged = chargeSectorTax({
            schedule: scheduleV1,
            assessmentId,
            subject: { kind: 'process', id: firm.enterpriseId, industryTag, base },
            payer: { kind: 'enterprise', id: firm.enterpriseId },
            treasuryAccountId: 'public-treasury',
            at: boundary,
          });
          if (charged.accepted && charged.charge.amount > 0) {
            const dueCents = Math.round(charged.charge.amount);
            const currentFirm = world.enterprises[firm.enterpriseId]!;
            const collectCents = Math.min(dueCents, Math.floor(Math.max(0, currentFirm.balance)));
            if (collectCents > 0) {
              emit(
                'SectorTaxCharged',
                {
                  ...charged.charge,
                  amount: collectCents,
                  transaction: createMoneyTransfer({
                    transactionId: `${assessmentId}:sector-tax`,
                    reason: 'sector-tax',
                    from: economicAccount('enterprise', firm.enterpriseId),
                    to: economicAccount('treasury', 'public-treasury'),
                    amount: collectCents,
                  }),
                },
                boundary,
                `sector-tax:${period}:${firm.enterpriseId}`,
              );
            }
          }
        }

        if (w2a.has('sector-tax-v2')) {
          const line = scheduleV2.items.find(
            (item) =>
              item.industryTag === industryTag &&
              item.rate < 0 &&
              item.budgetAccountId !== undefined,
          );
          if (line !== undefined) {
            // Round base to 100-cent granularity when computing fractional subsidy so transfers are whole cents.
            const rawAmount =
              base <= line.threshold ? 0 : Math.round((base - line.threshold) * -line.rate);
            if (rawAmount > 0) {
              // Ensure exact integer cents match assessSectorSubsidy((alignedBase - threshold) * -rate).
              const alignedBase = line.threshold + Math.round(rawAmount / -line.rate);
              const planned = planSectorSubsidy({
                schedule: scheduleV2,
                industryTag,
                base: alignedBase,
                budgetAccountId: line.budgetAccountId!,
                recipientId: firm.enterpriseId,
                recipientKind: 'enterprise',
                period,
                at: boundary,
                projection: world,
                simulationId: input.manifest.simulationId,
                requestId: `cadence:sector-subsidy:${period}:${firm.enterpriseId}`,
                nextSequence: input.state.worldSequence + 1 + worldEvents.length,
              });
              if (planned.status === 'paid' || planned.status === 'refused') {
                emit(
                  planned.event.type,
                  planned.event.payload,
                  boundary,
                  `sector-subsidy:${period}:${firm.enterpriseId}`,
                );
              }
            }
          }
        }
      }
    }
  }

  if (worldEvents.length === 0 && agreementEvents.length === 0) return undefined;
  return {
    ...(worldEvents.length === 0 ? {} : { worldEvents }),
    ...(agreementEvents.length === 0 ? {} : { agreementEvents }),
  };
}
