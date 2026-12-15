/**
 * Affordance providers for commercial institutions (`partnership-v1`, `bundles-v1` with prepaid
 * cards, and `private-carriage-v1`) on Generation-2 menus (`组织` and `市集` Apps).
 *
 * Every handle calls the real `feature.invoke` operation so all money moves through balanced
 * transactions, bilateral acts (`partnership.form`, `partnership.dissolve`, `carriage.agree`) go
 * through `agreements-v1` consent gating, and expired prepaid cards are automatically removed from
 * redemption/refund offers once `PrepaidCardExpired` commits.
 */
import {
  charterSuspendsActor,
  commerceFreedomStateOf,
  partnershipProjectionOf,
  readW3CityProjection,
} from '@aivilization/world';
import { yuanText } from '../units/humanUnits';
import {
  nameOf,
  type Affordance,
  type AffordanceContext,
  type AffordanceProvider,
} from './affordances';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const hasW2a = (c: AffordanceContext, key: string): boolean =>
  ((c.manifest.enabledW2aFeatures ?? []) as readonly string[]).includes(key);

const hasW2b = (c: AffordanceContext, key: string): boolean =>
  ((c.manifest.enabledW2bFeatures ?? []) as readonly string[]).includes(key);

const hasW3 = (c: AffordanceContext, key: string): boolean =>
  ((c.manifest.enabledW3Features ?? []) as readonly string[]).includes(key);

const hasServiceOrders = (c: AffordanceContext): boolean =>
  ((c.manifest.enabledIndustryFeatures ?? []) as readonly string[]).includes('service-orders-v1');

const feature = (operation: string, payload: Readonly<Record<string, unknown>>) => ({
  name: 'feature.invoke',
  arguments: { operation, payload: JSON.stringify(payload) },
});

const agentName = (c: AffordanceContext, id: string): string => nameOf(c, id);

export const w3CommerceProvider: AffordanceProvider = {
  id: 'w3-commerce',
  apps: {
    组织: (c) => {
      const w = c.state.world;
      const now = w.clock.now;
      const out: Affordance[] = [];
      const ownedEnterprises = Object.values(w.enterprises)
        .filter(
          (e) =>
            e.status === 'active' &&
            e.ownerAgentId === c.actorId &&
            !charterSuspendsActor({
              projection: w,
              subjectId: e.enterpriseId,
              actorId: c.actorId,
            }),
        )
        .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));

      // --- 1. Partnership (`partnership-v1`: form, distribute, dissolve) ---
      if (hasW2a(c, 'partnership-v1')) {
        const partnerships = Object.entries(partnershipProjectionOf(w)?.partnerships ?? {});
        const activeByEnterprise = new Map(
          partnerships
            .filter(([, p]) => p.dissolvedAt === undefined)
            .map(([id, p]) => [p.enterpriseId, { id, ...p }]),
        );

        for (const firm of ownedEnterprises) {
          const active = activeByEnterprise.get(firm.enterpriseId);
          if (active === undefined) {
            out.push({
              identity: ['w3-partnership-form', firm.enterpriseId],
              snapshot: [firm.balance],
              label: `将名下企业「${firm.name}」转为合伙企业：to=合伙人 ID，amount=对方出资（元），text=己方分成基点（默认 5000 即对半）；对方答应即成立`,
              needs: 'amount',
              asks: ['to'],
              call: ({ amountCents, to, text }) => {
                const parsedShare = text === undefined ? 5_000 : Number(text.trim());
                const ownerShareBps =
                  Number.isSafeInteger(parsedShare) && parsedShare > 0 && parsedShare < 10_000
                    ? parsedShare
                    : 5_000;
                return feature('partnership.form', {
                  enterpriseId: firm.enterpriseId,
                  partnerId: to ?? '',
                  amount: amountCents / 100,
                  ownerShareBps,
                });
              },
            });
          } else {
            const partnerNames = active.members
              .map((m) => `${agentName(c, m.memberId)}(${m.profitShareBps / 100}%)`)
              .join(' / ');
            if (firm.balance >= 100) {
              out.push({
                identity: ['w3-partnership-distribute', active.id],
                snapshot: [firm.balance],
                label: `合伙企业「${firm.name}」按股分红（${partnerNames}，账面 ${yuanText(firm.balance)}）：amount=分红总额（元）`,
                needs: 'amount',
                call: ({ amountCents }) =>
                  feature('partnership.distribute', {
                    partnershipId: active.id,
                    amount: amountCents / 100,
                  }),
              });
            }
            const otherPartner = active.members.find((m) => m.memberId !== c.actorId);
            if (otherPartner !== undefined) {
              out.push({
                identity: ['w3-partnership-dissolve', active.id],
                snapshot: [firm.balance],
                label: `解散合伙企业「${firm.name}」并按股结清剩余资金（${yuanText(firm.balance)}，${partnerNames}）；需合伙人答应`,
                call: () => ({
                  name: 'agreements.propose',
                  arguments: {
                    to: otherPartner.memberId,
                    text: `解散合伙企业「${firm.name}」并按股结清剩余资金（${yuanText(firm.balance)}）`,
                    legs: [
                      {
                        kind: 'act',
                        operation: 'partnership.dissolve',
                        payload: { partnershipId: active.id },
                        summary: `解散合伙企业「${firm.name}」并按股结清剩余资金`,
                      },
                    ],
                  },
                }),
              });
            }
          }
        }
      }

      // --- 2. Bundles & Prepaid Cards (`bundles-v1`: publish & seller refund) ---
      if (
        hasW2b(c, 'bundles-v1') &&
        c.manifest.townDefinition?.w2b?.commerce?.bundles !== undefined
      ) {
        const bundleTerms = c.manifest.townDefinition.w2b.commerce.bundles;
        for (const firm of ownedEnterprises) {
          const stocked = Object.entries(firm.inventory)
            .filter(([, qty]) => qty >= 1)
            .sort(([a], [b]) => a.localeCompare(b, 'en'));
          for (const [commodity, qty] of stocked.slice(0, 4)) {
            out.push({
              identity: ['w3-bundle-publish', firm.enterpriseId, commodity],
              snapshot: [Math.floor(qty)],
              label: `发布「${firm.name}」${commodity}套餐与预付次卡（库存 ${Math.floor(qty)}）：amount=单次套餐价（元），quantity=次卡次数（默认 3 次，8 折），text=有效天数（默认 7 天）`,
              needs: 'amount',
              call: ({ amountCents, quantity, text }) => {
                const uses = Math.max(
                  1,
                  Math.min(bundleTerms.maxCardUses, quantity > 1 ? Math.floor(quantity) : 3),
                );
                const parsedDays = text === undefined ? 7 : Number(text.trim());
                const maxDays = Math.max(1, Math.floor(bundleTerms.maxCardValidityMs / DAY_MS));
                const validDays =
                  Number.isSafeInteger(parsedDays) && parsedDays >= 1 && parsedDays <= maxDays
                    ? parsedDays
                    : Math.min(7, maxDays);
                const unitYuan = amountCents / 100;
                const cardPriceYuan = Math.max(0.01, Math.round(amountCents * uses * 0.8) / 100);
                return feature('bundle.publish', {
                  enterpriseId: firm.enterpriseId,
                  items: [{ commodity, quantity: 1 }],
                  serviceText: `${firm.name}·${commodity}组合`,
                  price: unitYuan,
                  card: {
                    uses,
                    price: cardPriceYuan,
                    validDays,
                  },
                });
              },
            });
          }
        }

        const commerce = commerceFreedomStateOf(w);
        if (commerce !== undefined) {
          for (const card of Object.values(commerce.bundles.cards).sort((a, b) =>
            a.cardId.localeCompare(b.cardId, 'en'),
          )) {
            if (card.sellerId !== c.actorId || card.status !== 'active' || now > card.expiresAt)
              continue;
            const bId = commerce.cardBundles[card.cardId];
            const b = bId === undefined ? undefined : commerce.bundles.bundles[bId];
            out.push({
              identity: ['w3-card-refund', card.cardId],
              snapshot: [card.remainingUses],
              label: `退还预付卡 ${card.cardId}（${b?.serviceText ?? '套餐'}，持卡人 ${agentName(c, card.buyerId)}，剩 ${card.remainingUses}/${card.totalUses} 次）`,
              call: () => feature('card.refund', { cardId: card.cardId }),
            });
          }
        }
      }

      // --- 3. Private Carriage (`private-carriage-v1`: quote & deliver) ---
      // Generation-2 towns with unified service orders book relocations as service orders; the
      // independent carriage quote/deliver menus stay for generation 1 towns.
      if (
        !hasServiceOrders(c) &&
        hasW3(c, 'private-carriage-v1') &&
        c.manifest.townDefinition?.w3?.carriage !== undefined
      ) {
        const carriage = readW3CityProjection(w)?.carriage;
        const districts = c.manifest.townDefinition.w3.districts?.districts ?? [];
        const carriageTerms = c.manifest.townDefinition.w3.carriage;
        if (carriage !== undefined && districts.length >= 2) {
          const myVehicles = Object.values(carriage.vehicles)
            .filter((v) => v.ownerId === c.actorId)
            .sort((a, b) => a.vehicleId.localeCompare(b.vehicleId, 'en'));
          const origin = districts[0]!;
          for (const vehicle of myVehicles.slice(0, 2)) {
            const cap = Math.min(vehicle.capacityKg, carriageTerms.maximumCapacityKg);
            for (const dest of districts.slice(1, 3)) {
              out.push({
                identity: [
                  'w3-carriage-quote',
                  vehicle.vehicleId,
                  origin.districtId,
                  dest.districtId,
                ],
                snapshot: [cap],
                label: `发车报价（车辆 ${vehicle.vehicleId}，${origin.name} → ${dest.name}，载重 ${cap}kg，1 小时后发车）：amount=每趟运费（元）`,
                needs: 'amount',
                call: ({ amountCents }) =>
                  feature('carriage.quote', {
                    quoteId: `trip:${vehicle.vehicleId}:${now}`,
                    vehicleId: vehicle.vehicleId,
                    fromDistrictId: origin.districtId,
                    toDistrictId: dest.districtId,
                    pricePerTrip: amountCents / 100,
                    capacityKg: cap,
                    departAt: now + HOUR_MS,
                    standingOffer: false,
                  }),
              });
            }
          }

          for (const entry of Object.values(carriage.quotes).sort((a, b) =>
            a.quote.quoteId.localeCompare(b.quote.quoteId, 'en'),
          )) {
            if (entry.quote.carrierId !== c.actorId || entry.deliveredAt !== undefined) continue;
            const vehicle = carriage.vehicles[entry.vehicleId];
            if (vehicle === undefined) continue;
            const consignments = Object.values(carriage.consignments).filter(
              (con) =>
                con.agreement.quoteId === entry.quote.quoteId && con.deliveredAt === undefined,
            );
            if (consignments.length === 0) continue;
            const durationMs = Math.ceil((entry.distanceM * 3_600) / vehicle.speedKmh);
            if (now < entry.departAt + durationMs) continue;
            out.push({
              identity: ['w3-carriage-deliver', entry.quote.quoteId],
              snapshot: [consignments.length],
              label: `完成货运交付并核销燃油（运单 ${entry.quote.quoteId}，共 ${consignments.length} 票货，耗材 ${vehicle.fuelCommodity}）`,
              call: () => feature('carriage.deliver', { quoteId: entry.quote.quoteId }),
            });
          }
        }
      }

      return out;
    },

    市集: (c) => {
      const w = c.state.world;
      const agent = w.agents[c.actorId];
      if (agent === undefined) return [];
      const now = w.clock.now;
      const out: Affordance[] = [];

      // --- 1. Bundles & Prepaid Cards (`bundles-v1`: buy bundle, buy card, redeem card) ---
      if (hasW2b(c, 'bundles-v1')) {
        const commerce = commerceFreedomStateOf(w);
        if (commerce !== undefined) {
          for (const bundle of Object.values(commerce.bundles.bundles)
            .filter((b) => b.active && b.sellerId !== c.actorId)
            .sort((a, b) => a.bundleId.localeCompare(b.bundleId, 'en'))) {
            const itemsDesc = bundle.items.map((i) => `${i.commodity}×${i.quantity}`).join('+');
            if (agent.balance >= bundle.price) {
              out.push({
                identity: ['w3-bundle-buy', bundle.bundleId],
                snapshot: [bundle.price],
                unitPriceCents: bundle.price,
                label: `购买套餐「${bundle.serviceText || bundle.bundleId}」（${itemsDesc}，${yuanText(bundle.price)}）：quantity=份数`,
                call: ({ quantity }) =>
                  feature('bundle.buy', {
                    bundleId: bundle.bundleId,
                    quantity: Math.max(1, Math.floor(quantity)),
                  }),
              });
            }
            const offer = commerce.cardOffers[bundle.bundleId];
            if (offer !== undefined && agent.balance >= offer.price) {
              const days = Math.max(1, Math.round(offer.validityMs / DAY_MS));
              out.push({
                identity: ['w3-card-buy', bundle.bundleId],
                snapshot: [offer.price, offer.totalUses],
                unitPriceCents: offer.price,
                label: `购买预付次卡「${bundle.serviceText || bundle.bundleId}」（${offer.totalUses} 次，${yuanText(offer.price)}，有效 ${days} 天）`,
                call: () => feature('card.buy', { bundleId: bundle.bundleId }),
              });
            }
          }

          for (const card of Object.values(commerce.bundles.cards).sort((a, b) =>
            a.cardId.localeCompare(b.cardId, 'en'),
          )) {
            if (
              card.buyerId !== c.actorId ||
              card.status !== 'active' ||
              card.remainingUses <= 0 ||
              now > card.expiresAt
            )
              continue;
            const bId = commerce.cardBundles[card.cardId];
            const b = bId === undefined ? undefined : commerce.bundles.bundles[bId];
            out.push({
              identity: ['w3-card-redeem', card.cardId],
              snapshot: [card.remainingUses],
              availableQuantity: card.remainingUses,
              label: `核销预付卡 ${card.cardId}（${b?.serviceText ?? '套餐'}，剩 ${card.remainingUses}/${card.totalUses} 次）：quantity=核销次数`,
              call: ({ quantity }) =>
                feature('card.redeem', {
                  cardId: card.cardId,
                  uses: Math.max(1, Math.min(card.remainingUses, Math.floor(quantity))),
                }),
            });
          }
        }
      }

      // --- 2. Private Carriage (`private-carriage-v1`: shipper consigns cargo) ---
      if (!hasServiceOrders(c) && hasW3(c, 'private-carriage-v1')) {
        const carriage = readW3CityProjection(w)?.carriage;
        const portGoods = new Map(
          (c.manifest.townDefinition?.w1?.port.goods ?? []).map((g) => [
            g.commodity,
            g.unitWeightKg,
          ]),
        );
        if (carriage !== undefined) {
          const openQuotes = Object.values(carriage.quotes)
            .filter(
              (entry) =>
                entry.deliveredAt === undefined &&
                now <= entry.departAt &&
                entry.quote.carrierId !== c.actorId,
            )
            .sort((a, b) => a.quote.quoteId.localeCompare(b.quote.quoteId, 'en'));
          const myCarryGoods = Object.entries(agent.inventory)
            .filter(([commodity, qty]) => qty >= 1 && (portGoods.get(commodity) ?? 0) > 0)
            .sort(([a], [b]) => a.localeCompare(b, 'en'));

          for (const entry of openQuotes.slice(0, 4)) {
            if (agent.balance < entry.quote.pricePerTrip) continue;
            for (const [commodity, qty] of myCarryGoods.slice(0, 4)) {
              out.push({
                identity: ['w3-carriage-agree', entry.quote.quoteId, commodity],
                snapshot: [Math.floor(qty), entry.quote.pricePerTrip],
                unitPriceCents: entry.quote.pricePerTrip,
                label: `托运 ${commodity} 搭车（运单 ${entry.quote.quoteId}，整车运费 ${yuanText(entry.quote.pricePerTrip)} 按重分摊，现有 ${Math.floor(qty)} 件）：quantity=件数，to=收货人 ID（默认自己）；承运人答应即锁货付款`,
                call: ({ quantity, to }) =>
                  feature('carriage.agree', {
                    quoteId: entry.quote.quoteId,
                    shipperId: c.actorId,
                    consigneeId: to !== undefined && to.trim() !== '' ? to.trim() : c.actorId,
                    cargo: [{ commodity, quantity: Math.max(1, Math.floor(quantity)) }],
                  }),
              });
            }
          }
        }
      }

      return out;
    },
  },
};
