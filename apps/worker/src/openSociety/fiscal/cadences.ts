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
 *   - `sector-tax`: assesses monthly enterprise sales against the effective unified
 *     public/definition sector-tax/subsidy schedule (`chargeSectorTax` into the treasury,
 *     `sectorSubsidyEvent` out of it).
 *
 * Runs only in generation-2 towns (`definition.gen2 !== undefined`), boundary by boundary in time
 * order, applying each boundary's facts before computing the next so multi-day jumps agree with
 * day-by-day stepping.
 */
import type { AgreementEvent, Obligation } from '@aivilization/agreements';
import { createMoneyTransfer, economicAccount, portQuote } from '@aivilization/economy';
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
  firmSalesBetween,
  handleAgentTradePortCommand,
  isAgentOnOutwork,
  sectorSubsidyEvent,
  planStateOwnedDailySubsidy,
  planUtilityPeriodInWorld,
  readStateOwnedState,
  readW3CityProjection,
  sectorTaxScheduleOf,
  stateOwnedSupplierForCarrier,
  utilityNetworkLedgerOf,
  wastePileSources,
  type TownDefinition,
  type WorldEvent,
  type WorldProjection,
  TOWN_PARTY,
  readSocialInsuranceState,
  socialInsuranceBenefitEvent,
  socialInsuranceFirmArrearsEvent,
  socialInsuranceTermsOf,
} from '@aivilization/world';
import { periodLabel } from '../city/cityState';
import { countyOpeningOfDefinition } from '@aivilization/content/countyTown2024G2';
import { outsidePortOf } from '../outside';
import { superiorAdvanceNow } from './superiorAdvance';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';

const DAY_MS = 86_400_000;
const MONTH_DAYS = 30;
const MONTH_MS = MONTH_DAYS * DAY_MS;
const EXPOSURE_DWELL_MS = 8 * 3_600_000;

/** First living adult currently in town (not away on outwork) in a household to pay home bills. */
export function householdPayerOf(
  world: WorldProjection,
  state: OpenSocietyState,
  definition: TownDefinition,
  householdId: string,
): string | undefined {
  const opening = countyOpeningOfDefinition(definition);
  const household = opening?.households.find((entry) => entry.householdId === householdId);
  if (household === undefined) return undefined;
  const candidates = [...household.memberIds]
    .sort()
    .filter(
      (memberId) =>
        world.agents[memberId] !== undefined &&
        state.residents[memberId]?.gone === undefined &&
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
  const opening = countyOpeningOfDefinition(definition);
  const household = opening?.households.find((entry) => entry.householdId === householdId);
  if (household === undefined) return undefined;
  const members = new Set<string>();
  for (const memberId of household.memberIds) {
    if (
      world.agents[memberId] !== undefined &&
      state.residents[memberId]?.gone === undefined &&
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
        state.residents[residentId]?.gone === undefined &&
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

  const envOn =
    definition.w2 !== undefined && environmentFieldLedgerOf(input.state.world) !== undefined;
  const utilityOn =
    definition.w2 !== undefined && utilityNetworkLedgerOf(input.state.world) !== undefined;
  const sectorTaxSeed = definition.w2?.sectorTax ?? definition.w1?.sectorTax;
  const sectorTaxOn = sectorTaxSeed !== undefined;
  const stateOwnedOn = readStateOwnedState(input.state.world) !== undefined;

  if (!envOn && !utilityOn && !sectorTaxOn && !stateOwnedOn) return undefined;

  let world = input.state.world;
  const worldEvents: WorldEvent[] = [];
  const agreementEvents: AgreementEvent[] = [];
  let port = outsidePortOf(input.state, input.manifest);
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
          if (input.state.residents[residentId]?.gone !== undefined) continue;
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
      if (port !== undefined) {
        const quote = portQuote(port, commodity, 'import', boundary);
        if (quote === undefined) return;
        const affordable =
          quote.unitPrice > 0 ? enterprise.balance / quote.unitPrice : Number.POSITIVE_INFINITY;
        const lo = Math.floor(Math.min(deficit, quote.remaining, affordable) + 1e-9);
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
          port,
        });
        if (handled.status !== 'accepted') return;
        const event = handled.event as unknown as WorldEvent;
        world = applyWorldEvent(world, event);
        worldEvents.push(event);
        port = handled.port;
        return;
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
                    firmSalesBetween(world, conn.accountId, startDay, endDay),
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
            // Whoever pays it reads of it, and finds it in their books: both go by the transaction.
            const transaction =
              canPay && payer.payerAccountId !== payeeEnterpriseId
                ? createMoneyTransfer({
                    transactionId: `cadence:utility-bill:${periodIndex}:${bill.connectionId}`,
                    reason: `utility-bill:${carrier}`,
                    from: economicAccount(payer.accountKind, payer.payerAccountId),
                    // A town without a station of its own bills for the treasury.
                    to:
                      payeeEnterpriseId === undefined
                        ? economicAccount('treasury', 'public-treasury')
                        : economicAccount('enterprise', payeeEnterpriseId),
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
                    : TOWN_PARTY,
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

    // 2.5 Daily state-owned public-utility fiscal loss backstop (`treasury -> enterprise`).
    //     Supply continuity, auto-restock, counter reopening, and `[minPrice, maxPrice]` price
    //     clamping now run solely through the unified 6-hour `runEnterpriseAutoRestock` cadence.
    const stateOwned = stateOwnedOn ? readStateOwnedState(world) : undefined;
    if (stateOwned !== undefined) {
      const enterpriseIds = Object.keys(stateOwned.enterprises).sort((a, b) =>
        a.localeCompare(b, 'en'),
      );
      const subsidyOf = (enterpriseId: string) =>
        planStateOwnedDailySubsidy({
          projection: world,
          enterpriseId,
          at: boundary,
          transactionId: `cadence:so-subsidy:${dayIndex}:${enterpriseId}`,
        });
      // What the treasury does not reach for is lent before it is paid out, not the hour after.
      const dueCents = enterpriseIds.reduce((sum, id) => sum + (subsidyOf(id)?.needed ?? 0), 0);
      const lent =
        dueCents <= (world.treasury ?? 0)
          ? undefined
          : superiorAdvanceNow({
              state: { ...input.state, world },
              manifest: input.manifest,
              transactionId: `cadence:so-advance:${dayIndex}`,
              dueCents,
            });
      if (lent !== undefined)
        emit('SuperiorAdvanceSettled', lent, boundary, `so-advance:${dayIndex}`);
      for (const enterpriseId of enterpriseIds) {
        const subsidy = subsidyOf(enterpriseId);
        if (subsidy !== undefined) {
          emit(
            'StateOwnedSubsidySettled',
            subsidy,
            boundary,
            `so-subsidy:${dayIndex}:${enterpriseId}`,
          );
        }
      }
    }

    // 3. Monthly sector tax & subsidy (unified `sector-tax` schedule).
    if (sectorTaxOn && sectorTaxSeed !== undefined && boundary % MONTH_MS === 0) {
      const monthIndex = boundary / MONTH_MS;
      const period = periodLabel(
        monthIndex - 1,
        definition.w2b?.statistics?.priceBasket.basePeriod ?? '2024-01',
      );
      const startDay = (monthIndex - 1) * MONTH_DAYS;
      const endDay = monthIndex * MONTH_DAYS;
      const schedule = sectorTaxScheduleOf(world, sectorTaxSeed);

      const firms = Object.values(world.enterprises)
        .filter((firm) => firm.status === 'active' && firm.industryTag !== undefined)
        .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));

      for (const firm of firms) {
        const industryTag = firm.industryTag!;
        const base = Math.round(firmSalesBetween(world, firm.enterpriseId, startDay, endDay));
        const carried = firm.sectorTaxArrearsCents ?? 0;
        if (base <= 0 && !carried) continue;

        const assessmentId = `sector-tax:${period}:${firm.enterpriseId}`;
        const charged = chargeSectorTax({
          schedule,
          assessmentId,
          subject: { kind: 'process', id: firm.enterpriseId, industryTag, base },
          payer: { kind: 'enterprise', id: firm.enterpriseId },
          treasuryAccountId: 'public-treasury',
          at: boundary,
        });
        if (charged.accepted && charged.charge.amount + carried > 0) {
          const currentFirm = world.enterprises[firm.enterpriseId]!;
          const collectCents = Math.min(
            charged.charge.amount + carried,
            Math.floor(Math.max(0, currentFirm.balance)),
          );
          {
            emit(
              'SectorTaxCharged',
              {
                assessmentId,
                industryTag,
                base,
                rate: charged.charge.rate,
                threshold: charged.charge.threshold,
                payerKind: 'enterprise',
                payerId: firm.enterpriseId,
                treasuryAccountId: 'public-treasury',
                at: boundary,
                arrearsCents: carried + charged.charge.amount - collectCents,
                amount: collectCents,
                ...(collectCents === 0
                  ? {}
                  : {
                      transaction: createMoneyTransfer({
                        transactionId: `${assessmentId}:sector-tax`,
                        reason: 'sector-tax',
                        from: economicAccount('enterprise', firm.enterpriseId),
                        to: economicAccount('treasury', 'public-treasury'),
                        amount: collectCents,
                      }),
                    }),
              },
              boundary,
              `sector-tax:${period}:${firm.enterpriseId}`,
            );
          }
        }

        const requestId = `cadence:sector-subsidy:${period}:${firm.enterpriseId}`;
        const subsidy = sectorSubsidyEvent({
          projection: world,
          schedule,
          industryTag,
          base,
          enterpriseId: firm.enterpriseId,
          period,
          at: boundary,
          simulationId: input.manifest.simulationId,
          requestId,
          nextSequence: input.state.worldSequence + 1 + worldEvents.length,
        });
        if (subsidy !== undefined)
          emit(
            subsidy.type,
            subsidy.payload,
            boundary,
            `sector-subsidy:${period}:${firm.enterpriseId}`,
          );
      }
    }

    // Social insurance daily accounts: collect employer arrears from firm cash first, then pay down
    // benefit arrears owed to residents. Both run on the threaded `world` inside `emit`, so no firm
    // or the fund itself is ever overdrawn and no money is created.
    if (socialInsuranceTermsOf(definition, world) !== undefined) {
      for (const firmId of Object.keys(readSocialInsuranceState(world).firmArrearsCents).sort()) {
        const firmEvent = socialInsuranceFirmArrearsEvent({
          world,
          firmId,
          eventId: `cadence:si-firm:${dayIndex}:${firmId}`,
          simulationId: input.manifest.simulationId,
          sequence: input.state.worldSequence + 1 + worldEvents.length,
          at: boundary,
        });
        if (firmEvent !== undefined)
          emit(
            'SocialInsuranceFirmPaid',
            firmEvent.payload,
            boundary,
            `si-firm:${dayIndex}:${firmId}`,
          );
      }
      for (const residentId of Object.keys(
        readSocialInsuranceState(world).owedBenefitCents,
      ).sort()) {
        if (world.agents[residentId] === undefined) continue;
        const owed = readSocialInsuranceState(world).owedBenefitCents[residentId] ?? 0;
        if (owed <= 0) continue;
        const benefit = socialInsuranceBenefitEvent({
          world,
          benefitId: `social-arrears:${dayIndex}:${residentId}`,
          eventId: `cadence:si-arrears:${dayIndex}:${residentId}`,
          simulationId: input.manifest.simulationId,
          sequence: input.state.worldSequence + 1 + worldEvents.length,
          at: boundary,
          kind: 'arrears',
          residentId,
          benefitCents: 0,
        });
        emit(
          'SocialInsuranceBenefitPaid',
          benefit.payload,
          boundary,
          `si-arrears:${dayIndex}:${residentId}`,
        );
      }
    }
  }

  if (worldEvents.length === 0 && agreementEvents.length === 0) return undefined;
  return {
    ...(worldEvents.length === 0 ? {} : { worldEvents }),
    ...(agreementEvents.length === 0 ? {} : { agreementEvents }),
  };
}
