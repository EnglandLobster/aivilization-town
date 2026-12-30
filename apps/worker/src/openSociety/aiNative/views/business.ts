/**
 * The `business` table.
 */
import { firmDuesCents } from '../../enterprise/firmDues';
import {
  activeDelegatedManagerIds,
  managingPartnersOf,
  passiveShareholdersOf,
  activePayrollReserveCents,
  earnedPayrollArrears,
  heldBySeveral,
  insidersOf,
  isDelegatedManager,
  isStateOwnedEnterprise,
  maxDividendCashCents,
  netOpenJobSlots,
  nobodyActsAlone,
  percentOf,
  sharesOf,
  unpaidEarnedCents,
} from '@aivilization/enterprise';
import {
  firmRecipeUnitsInStock,
  maxAvailableLaborSeconds,
  productRecordOf,
  readEnterpriseDelegatedAuditFor,
  readStateOwnedState,
  resolveEnterpriseTradingPlaceId,
  unplacedStartupFallbackPlace,
} from '@aivilization/world';
import { shelvingCall } from '../../enterprise/ownShop';
import { kitchenOf } from '../../household/family';
import { recipesKnownTo } from '../../industry/ownRecipes';
import { practiceText } from '../../workPractice';
import { canContributeEnterpriseInventory } from '../executors/shared';
import { onTheWayRows } from '../onTheWay';
import { restockHint } from '../restockHint';
import { centsToYuan, formatTownTime, placeNameOf, residentNameOf } from '../selfHeal';
import { openOrderRowsFor } from './orders';
import { shopBooks } from './shopBooks';
import {
  type AiQueryArgs,
  type AiQueryInput,
  dayMsOf,
  matchesPlace,
  matchesText,
  walkMinOf,
} from './shared';

export function queryBusiness(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId, policies } = input;
  const c = input;
  const w = state.world;
  const dayMs = dayMsOf(policies);
  const stateOwned = readStateOwnedState(w);
  const allOffers = Object.values(w.residentCommerce?.offers ?? {});

  const firms = Object.values(w.enterprises)
    .filter((e) => {
      if (
        args.scope === 'mine' &&
        !insidersOf(e).includes(actorId) &&
        !isDelegatedManager(e, actorId) &&
        !(e.employeeAgentIds as readonly string[]).includes(actorId)
      )
        return false;
      if (args.scope === 'open' && e.status !== 'active') return false;
      if (
        args.filter !== undefined &&
        e.enterpriseId !== args.filter &&
        !matchesText(e.name, args.filter) &&
        !matchesText(e.industryTag, args.filter)
      )
        return false;
      if (!matchesPlace(state, e.placeId, args.place_id)) return false;
      return true;
    })
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))
    .map((firm) => {
      const shelves = allOffers
        .filter(
          (o) =>
            o.active &&
            o.sellerAccount?.kind === 'enterprise' &&
            o.sellerAccount.id === firm.enterpriseId,
        )
        .sort((a, b) => a.id.localeCompare(b.id, 'en'))
        .map((o) => ({
          offerId: o.id,
          commodity: o.commodity,
          priceYuan: centsToYuan(o.unitPrice),
          shelf: o.shelf ?? 0,
          maxQuantity: o.maxQuantity,
          counter: o.counter === true,
        }));
      const isUntaggedStartup = firm.industryTag === undefined || firm.industryTag === '';
      const availableRecipes = (policies.firmRecipes ?? [])
        .filter((r) => isUntaggedStartup || r.industryTag === firm.industryTag)
        .sort((a, b) => a.id.localeCompare(b.id, 'en'));
      const activeRecipe = availableRecipes.find((r) => r.id === firm.productionRecipeId);
      const staleServiceRecipe =
        firm.productionRecipeId !== undefined &&
        activeRecipe === undefined &&
        productRecordOf(w, firm.productionRecipeId) === undefined
          ? firm.productionRecipeId
          : undefined;
      const recipeShortages =
        activeRecipe === undefined
          ? []
          : Object.entries(activeRecipe.inputs)
              .map(([good, need]) => ({
                commodity: good,
                needPerBatch: need,
                inStock: firm.inventory[good] ?? 0,
                batchesAvailable: firmRecipeUnitsInStock(
                  activeRecipe,
                  firm.inventory,
                  policies.useSpace,
                ),
              }))
              .filter((row) => row.inStock < row.needPerBatch);
      const personalStockHints =
        firm.status === 'active' &&
        canContributeEnterpriseInventory(w, firm, actorId) &&
        recipeShortages.length > 0
          ? recipeShortages
              .map((row) => {
                const ownedQty = w.agents[actorId]?.inventory[row.commodity] ?? 0;
                return ownedQty > 0
                  ? `你随身有「${row.commodity}」×${ownedQty}，可调 transfer_pay(to_account="enterprise:${firm.enterpriseId}", commodity="${row.commodity}", quantity=${ownedQty}) 补入店仓`
                  : undefined;
              })
              .filter((s): s is string => s !== undefined)
          : [];
      const so = stateOwned?.enterprises[firm.enterpriseId];
      const rawPolicy = (firm as { readonly operatingPolicy?: unknown }).operatingPolicy;
      const wageArrearsYuan = centsToYuan(firm.wageArrears ?? 0);
      const earnedPayrollArrearsCents =
        firm.earnedPayroll === undefined ? 0 : earnedPayrollArrears(firm.earnedPayroll);
      const activePayrollReserve = activePayrollReserveCents(firm);
      // What a firm of the town's earns is the town's: nobody pays it out.
      const maxDividendYuan = isStateOwnedEnterprise(firm)
        ? null
        : centsToYuan(
            Math.max(0, maxDividendCashCents(firm) - firmDuesCents(state, firm.enterpriseId)),
          );
      const unpaidEarnedWorkers =
        firm.earnedPayroll === undefined
          ? []
          : Object.values(firm.earnedPayroll.claims)
              .filter((c) => unpaidEarnedCents(c) > 0)
              .sort(
                (a, b) =>
                  a.actorId.localeCompare(b.actorId, 'en') || a.id.localeCompare(b.id, 'en'),
              )
              .map((c) => ({
                actorId: c.actorId,
                actorName: residentNameOf(state, c.actorId, input.manifest),
                unpaidYuan: centsToYuan(unpaidEarnedCents(c)),
                status: c.status,
              }));
      const productionMode =
        availableRecipes.length > 0
          ? 'recipe'
          : firm.industryTag === 'retail'
            ? 'retail'
            : 'service-order';
      const firmOrders = openOrderRowsFor(input, { enterpriseId: firm.enterpriseId });
      const coming = onTheWayRows(w, { kind: 'enterprise', id: firm.enterpriseId }, dayMs);
      const activeManagerIds = activeDelegatedManagerIds(firm);
      const myRole =
        firm.ownerAgentId === actorId && !nobodyActsAlone(firm)
          ? 'owner'
          : insidersOf(firm).includes(actorId)
            ? 'partner'
            : isDelegatedManager(firm, actorId)
              ? 'manager'
              : (firm.employeeAgentIds as readonly string[]).includes(actorId)
                ? 'employee'
                : 'visitor';
      const delegatedAudit = readEnterpriseDelegatedAuditFor(w, firm.enterpriseId).map((entry) => ({
        at: formatTownTime(entry.at, dayMs),
        actorId: entry.actorId,
        actorName: residentNameOf(state, entry.actorId, input.manifest),
        action: entry.action,
        detail: entry.detail,
      }));
      return {
        enterpriseId: firm.enterpriseId,
        name: firm.name,
        ...(myRole !== 'employee' && myRole !== 'visitor' ? { books: shopBooks(input, firm) } : {}),
        status: firm.status,
        myRole,
        ownerId: firm.ownerAgentId,
        ownerName: residentNameOf(state, firm.ownerAgentId, input.manifest),
        ...(heldBySeveral(firm)
          ? {
              partners: sharesOf(firm).map(({ id, share }) => ({
                id,
                name: residentNameOf(state, id, input.manifest),
                sharePercent: percentOf(share),
                ...(passiveShareholdersOf(firm).length === 0
                  ? {}
                  : { managing: managingPartnersOf(firm).includes(id) }),
              })),
              decides:
                passiveShareholdersOf(firm).length > 0
                  ? `日常与换人、改管事份额、散伙由管事合伙人定（${managingPartnersOf(firm)
                      .map((id) => residentNameOf(state, id, input.manifest))
                      .join('、')}）；只出钱的股东不参与管理、不签字，分红按份额、最多赔掉出资`
                  : nobodyActsAlone(firm)
                    ? '一起管的钱：每次动钱都要全员签'
                    : `日常由 ${residentNameOf(state, firm.ownerAgentId, input.manifest)} 管${firm.soloLimit === undefined ? '' : `，一次最多付 ${centsToYuan(firm.soloLimit)} 元，再多要全员签`}；换人、改份额、散伙要全员签`,
            }
          : {}),
        ...(activeManagerIds.length === 0
          ? {}
          : {
              managers: activeManagerIds.map((id) => ({
                id,
                name: residentNameOf(state, id, input.manifest),
              })),
            }),
        ...(firm.operatingPolicy?.pieceBonusPerBatchCents === undefined
          ? {}
          : { pieceBonusYuan: centsToYuan(firm.operatingPolicy.pieceBonusPerBatchCents) }),
        ...(delegatedAudit.length === 0 ? {} : { delegatedAudit }),
        industryTag: firm.industryTag ?? null,
        placeId: firm.placeId ?? null,
        placeName: firm.placeId === undefined ? '没有铺面' : placeNameOf(state, firm.placeId),
        walkMin: walkMinOf(c, firm.placeId) ?? null,
        ...(() => {
          const fb = unplacedStartupFallbackPlace(w, firm.enterpriseId);
          const trading =
            firm.placeId === undefined ? resolveEnterpriseTradingPlaceId(w, firm) : undefined;
          return {
            ...(fb === undefined
              ? {}
              : {
                  effectiveWorkplaceId: fb,
                  effectiveWorkplaceName: placeNameOf(state, fb),
                }),
            ...(trading === undefined
              ? {}
              : {
                  tradingPlaceId: trading,
                  tradingPlaceName: placeNameOf(state, trading),
                }),
          };
        })(),
        cashYuan: centsToYuan(firm.balance),
        wageArrearsYuan,
        taxArrearsYuan: centsToYuan(firm.sectorTaxArrearsCents ?? 0),
        employerArrearsYuan: centsToYuan(
          w.socialInsurance?.firmArrearsCents[firm.enterpriseId] ?? 0,
        ),
        earnedPayrollYuan: centsToYuan(earnedPayrollArrearsCents),
        activeShiftPayrollReserveYuan: centsToYuan(activePayrollReserve),
        maxDividendYuan,
        // Sales less purchases, wages and what was shared out. Below nothing it is a loss so far, and
        // what is taken out is what was put in.
        profitSoFarYuan: centsToYuan(Math.round(firm.retainedEarnings ?? 0)),
        ...(unpaidEarnedWorkers.length === 0 ? {} : { unpaidEarnedWorkers }),
        inventory: firm.inventory,
        ...(coming.length === 0 ? {} : { onTheWay: coming }),
        shelves,
        ...(firmOrders.length === 0 ? {} : { openOrders: firmOrders }),
        productionMode,
        productionRecipeId:
          staleServiceRecipe === undefined ? (firm.productionRecipeId ?? null) : null,
        availableRecipes: availableRecipes.map((r) => ({
          recipeId: r.id,
          outputs: r.outputs,
          inputs: r.inputs,
          workMinutes: Math.max(1, Math.round(r.workMs / 60_000)),
        })),
        // How to run a firm is for whoever runs it.
        ...(firm.status !== 'active' || (myRole !== 'owner' && myRole !== 'manager')
          ? {}
          : staleServiceRecipe === undefined
            ? isUntaggedStartup && availableRecipes.length > 0
              ? {
                  productionNote:
                    '该初创企业尚未绑定行业；直接调用 manage_enterprise(action="set_line", firm_id="' +
                    firm.enterpriseId +
                    '", recipe_id="<配方ID>") 选定任意合法配方即可自动绑定对应行业并启用产线。',
                }
              : {}
            : {
                productionNote:
                  '零售和服务店没有配方：卖货用 set_shop_policy 定价上架，服务靠服务约定。',
              }),
        ...(firm.status === 'active' &&
        firm.operatingPolicy?.autoRestock === true &&
        recipeShortages.length > 0 &&
        (myRole === 'owner' || myRole === 'manager')
          ? {
              restockNote: `auto_restock 只补 skus 里列了的货，原料也列得进去（写 target_stock，不写售价就只备货不卖）；现在就要，以企业名义采购：${restockHint(c, firm, recipeShortages[0]!.commodity, 10)}。也可以用 transfer_pay(to_account="enterprise:${firm.enterpriseId}", commodity="${recipeShortages[0]!.commodity}", quantity=<N>) 将随身原料补入仓。`,
            }
          : {}),
        ...(firm.industryTag === 'logistics'
          ? {
              freightSupplyNote:
                (firm.inventory['运输服务'] ?? 0) > 0 &&
                !shelves.some(
                  (sh) => sh.commodity === '运输服务' && (sh.shelf > 0 || sh.maxQuantity > 0),
                )
                  ? `仓库有 ${firm.inventory['运输服务']} 份「运输服务」待上架，摆上柜台镇上的商家才买得到：${shelvingCall(firm, '运输服务')}。`
                  : '货运企业产出「运输服务」（配方 haul-freight），供本镇生产、出口及跨镇贸易商家采购。',
            }
          : {}),
        recipeShortages,
        ...(personalStockHints.length === 0
          ? {}
          : { personalStockHint: personalStockHints.join('；') }),
        employees: firm.employeeAgentIds.map((id) => ({
          id,
          name: residentNameOf(state, id, input.manifest),
          wageYuan: centsToYuan(firm.employeeWageOffers?.[id] ?? firm.jobPosting?.wageOffer ?? 0),
          ...(firm.industryTag === undefined
            ? {}
            : {
                workedInTrade: practiceText(w, input.manifest.townDefinition, id, firm.industryTag),
              }),
        })),
        openJobSlots: netOpenJobSlots(firm),
        wageOfferYuan: centsToYuan(firm.jobPosting?.wageOffer ?? 0),
        operatingPolicy: rawPolicy ?? null,
        stateOwned:
          so === undefined
            ? null
            : {
                commodity: so.commodity,
                minPriceYuan: centsToYuan(so.minPrice),
                maxPriceYuan: centsToYuan(so.maxPrice),
                defaultPriceYuan: centsToYuan(so.defaultPrice),
                minShelfTarget: so.minShelfTarget,
                dailySubsidyCapYuan: centsToYuan(so.dailySubsidyCap),
              },
      };
    });

  const myAgent = w.agents[actorId];
  const myLaborBudget =
    myAgent === undefined || w.residentLabor === undefined
      ? undefined
      : {
          remainingHours:
            Math.round(
              (maxAvailableLaborSeconds({
                projection: w,
                actorId,
                maxSeconds: 28_800,
                minSeconds: 1800,
                policies: input.policies,
              }) /
                3600) *
                10,
            ) / 10,
          energy: Math.round(myAgent.physiology.energy),
          health: Math.round(myAgent.physiology.health),
          energyCostPerHour: w.residentLabor.configuration.effort.energyCostPerHour,
          note: '工时额度随精力恢复（睡觉/休息）动态回升；默认或8小时上工超过余额时会自动按剩余额度排班。',
        };

  return {
    topic: 'business',
    asOf: formatTownTime(w.clock.now, dayMs),
    ...(myLaborBudget === undefined ? {} : { myLaborBudget }),
    total: firms.length,
    firms,
    // Recipes are their holder's own business: asked for by what is mine.
    ...(args.scope === 'mine'
      ? {
          ownRecipes: recipesKnownTo(w, actorId, kitchenOf(state, actorId))
            .filter((one) => matchesText(one.name, args.filter) || one.recipeId === args.filter)
            .map(({ registrantId, ...one }) => ({
              ...one,
              registeredBy: one.registered
                ? registrantId === actorId
                  ? '我'
                  : residentNameOf(state, registrantId, input.manifest)
                : `还没登记，${registrantId === actorId ? '我' : residentNameOf(state, registrantId, input.manifest)}试成的`,
            })),
        }
      : {}),
  };
}
