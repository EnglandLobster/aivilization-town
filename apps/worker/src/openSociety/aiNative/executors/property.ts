/**
 * Executors of land and buildings: `build_on_land` and `manage_property`.
 */
import { kitchenOf } from '../../household/family';
import { legalCapacityOf } from '../../lifeCourse/legalCapacity';
import { landAuctionAsk, parcelRightHolder } from '@aivilization/premises';
import { refusal } from '@aivilization/sim-core';
import { housingOccupancyRevision } from '@aivilization/society';
import {
  landAuctionSettings,
  listedParcels,
  permitsOf,
  propertyRegistryOf,
  w3PropertyStateOf,
} from '@aivilization/world';
import { propertyName, propertyNamed } from '../../housing/homeNames';
import { tenanciesInForce } from '../../housing/residencePermit';
import { bedTakenLines, homeRentedBy } from '../../newcomers/withoutHomeOrWork';
import type { BuildingBegun } from '../../property/building';
import { stallText } from '../../property/buildingLines';
import { houseLine, housesFor } from '../../property/houseOffers';
import { houseTypeNamed } from '../../property/houseTypes';
import { publishedParcel } from '../../property/parcels';
import { readTime, yuanText } from '../../units/humanUnits';
import { officeDeciding } from '../../property/context';
import {
  type AiCandidate,
  aiErr,
  aiOk,
  type AiToolResult,
  centsToYuan,
  dayLengthOfState,
  enrichRefusal,
  explained,
  placeNameOf,
  refusedFor,
  residentNameOf,
  resolveEnterprise,
  resolvePlace,
  type TownResult,
} from '../selfHeal';
import { resolveParty } from './civic';
import {
  type AiNativeCallFn,
  featureCall,
  type ToolContext,
  type ToolInput,
  wrapResult,
} from './shared';

/** Why a building cannot begin: what to apply for first. */
function buildBlockedHint(input: ToolInput<'build_on_land'>, res: TownResult): string | undefined {
  const parcelId = input.args.parcel_id!;
  const permits = Object.values(permitsOf(input.state.world)).filter(
    (one) => one.parcelId === parcelId,
  );
  if (
    refusedFor(res, 'construction:parcel-not-held') !== undefined ||
    refusedFor(res, 'construction:builder-not-holder') !== undefined
  )
    return `地块「${parcelId}」不在你名下，要先有使用权才能开工。你名下的地和能申请的公地见 query_table(topic="property")。`;
  if (refusedFor(res, 'construction:permit-required') === undefined) return undefined;
  const decides = officeDeciding(
    input.state.world,
    input.manifest.townDefinition?.w3?.permits?.authorityOfficeIds,
    input.actorId,
  );
  return permits.some((one) => one.status === 'applied')
    ? `许可已经申请了，在等${decides === undefined ? '有人上任来批' : `${residentNameOf(input.state, decides, input.manifest)}（${decides}）批`}；批下来会写在你的简报里，那时再开工。`
    : `先调用 build_on_land(action="permit_apply", parcel_id="${parcelId}", house_type="<房型ID>") 申请开发许可，获批后再开工。房型见 build_on_land(action="house_types", people=<住几个人>, budget_yuan=<花多少钱>, parcel_id="${parcelId}")。`;
}

/** Has a building put up, by a crew of one's own or by another firm. */
function build(input: ToolInput<'build_on_land'>, call: AiNativeCallFn): AiToolResult {
  const { args, state } = input;
  const what = {
    parcelId: args.parcel_id,
    ...(args.house_type === undefined ? {} : { houseType: args.house_type }),
  };
  if (args.action === 'build') {
    const res = featureCall(call, 'building.start', {
      ...what,
      budget: args.budget_yuan,
      wagePerDay: args.daily_wage_yuan,
      hands: args.open_slots,
      buyFrom: args.buy_from,
    });
    if (!res.ok) return enrichRefusal(res, hintOf(buildBlockedHint(input, res)));
    const { enterpriseId, placeId, houseName, hours, coveredPercent, stall, ...money } =
      res.data as BuildingBegun;
    const { townCents, portCents, nextDoorCents, cashCents } = money;
    const boughtCents = townCents + portCents + nextDoorCents;
    const dayMs = dayLengthOfState(state);
    return aiOk({ firmId: enterpriseId, placeId, workHours: Math.round(hours) }, [
      `「${houseName}」的工地开了：${placeId}。班子 ${enterpriseId} 拿着你给的 ${args.budget_yuan} 元（买料发工钱用，完工时剩下的退给你），在招 ${args.open_slots} 人，日工资 ${args.daily_wage_yuan} 元`,
      `买料花了 ${yuanText(boughtCents)}（镇上 ${yuanText(townCents)}，口岸 ${yuanText(portCents)}，邻镇连运费 ${yuanText(nextDoorCents)}），班子还剩 ${yuanText(cashCents)}，料够盖到 ${coveredPercent}%。货由车送来，到了自动接着盖`,
      `熟手来干还要 ${Math.round(hours)} 个工时，新手更久：有人来干才会盖起来，干完就完工，到时会叫醒你`,
      ...(stall === undefined
        ? []
        : [stallText(stall, { enterpriseId, reach: coveredPercent }, dayMs)]),
    ]);
  }
  const firm = resolveEnterprise(state, args.firm_id!);
  if (!firm.ok) return firm.err;
  const due = readTime(args.due_time!, state.world.clock.now, dayLengthOfState(state));
  if (due === undefined) return explained(refusal('due-unreadable'), dayLengthOfState(state));
  const res = featureCall(call, 'building.contract', {
    ...what,
    enterpriseId: firm.id,
    price: args.price_yuan,
    ...(args.advance_yuan === undefined ? {} : { amount: args.advance_yuan }),
    due,
    ...(args.already_paid === undefined ? {} : { offer: { paid: args.already_paid } }),
  });
  // The house as the offer has it: what was not named is the one the permit says.
  const { agreement } = (res.data ?? {}) as { readonly agreement?: string };
  const promised = input
    .current()
    .agreements?.agreements[
      agreement ?? ''
    ]?.legs.flatMap((leg) => (leg.kind === 'deed' ? [leg.text] : []))[0];
  return res.ok
    ? aiOk(res.data ?? null, [
        `向「${firm.name}」提出：包工包料，${promised ?? `盖 ${args.parcel_id}`}，总价 ${args.price_yuan} 元${args.advance_yuan === undefined ? '' : `，先付 ${args.advance_yuan} 元`}，${args.due_time} 前盖好；对方答应了才开工，买料雇人都归他们`,
      ])
    : enrichRefusal(res, hintOf(buildBlockedHint(input, res)));
}

const hintOf = (nextHint: string | undefined) => (nextHint === undefined ? {} : { nextHint });

function availableParcelCandidates(input: ToolContext): AiCandidate[] {
  const landTerms = input.manifest.townDefinition?.w3?.landGrant;
  if (landTerms === undefined) return [];
  const granted = w3PropertyStateOf(input.state.world).landGrants ?? {};
  const auctionCfg = landAuctionSettings(landTerms);
  const now = input.state.world.clock.now;
  return listedParcels(input.state.world, landTerms)
    .filter((entry) => granted[entry.parcelId] === undefined)
    .filter((entry) => landTerms.methods.includes(entry.method))
    .map((entry) => {
      const askCents =
        entry.method === 'judicial-auction'
          ? landAuctionAsk(entry, auctionCfg, now)
          : entry.floorPrice;
      return {
        id: entry.parcelId,
        name: `${entry.parcelId}（${entry.areaSqm}㎡ · ${entry.use}）`,
        kind: 'parcel',
        detail: `${entry.method} · ${centsToYuan(askCents)} 元${entry.districtId === undefined ? '' : ` · ${entry.districtId}`}`,
      };
    });
}

function heldParcelCandidates(input: ToolContext): AiCandidate[] {
  const landTerms = input.manifest.townDefinition?.w3?.landGrant;
  const permitTerms = input.manifest.townDefinition?.w3?.permits;
  const registry = propertyRegistryOf(input.state.world);
  const seen = new Set<string>();
  const all = [
    ...(landTerms?.parcels ?? []).map((p) => ({
      parcelId: p.parcelId,
      areaSqm: p.areaSqm,
      use: p.use,
      districtId: p.districtId,
    })),
    ...(input.manifest.townDefinition?.w1?.land.parcels ?? []).map((p) => ({
      parcelId: p.parcelId,
      areaSqm: p.areaSqm,
      use: permitTerms?.defaultUse ?? 'residential',
      districtId: undefined,
    })),
  ];
  const out: AiCandidate[] = [];
  for (const entry of all) {
    if (seen.has(entry.parcelId)) continue;
    if (parcelRightHolder(registry, entry.parcelId, 'use-right') !== input.actorId) continue;
    seen.add(entry.parcelId);
    out.push({
      id: entry.parcelId,
      name: `${entry.parcelId}（${entry.areaSqm}㎡ · ${entry.use}）`,
      kind: 'parcel',
      detail: `本人持使用权${entry.districtId === undefined ? '' : ` · ${entry.districtId}`}`,
    });
  }
  return out;
}

function resolveParcelId(
  rawParcelId: string,
  candidates: readonly { readonly parcelId: string; readonly districtId?: string }[],
):
  | { readonly ok: true; readonly parcelId: string }
  | { readonly ok: false; readonly matches: readonly string[] } {
  const exact = candidates.find((c) => c.parcelId === rawParcelId);
  if (exact !== undefined) return { ok: true, parcelId: exact.parcelId };
  const lower = rawParcelId.toLowerCase();
  const partial = candidates.filter(
    (c) =>
      c.parcelId.toLowerCase().includes(lower) ||
      (c.districtId !== undefined && c.districtId.toLowerCase().includes(lower)),
  );
  const uniqueIds = [...new Set(partial.map((c) => c.parcelId))];
  if (uniqueIds.length === 1) return { ok: true, parcelId: uniqueIds[0]! };
  return { ok: false, matches: uniqueIds };
}

export function execBuildOnLand(
  input: ToolInput<'build_on_land'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { args } = input;
  switch (args.action) {
    case 'house_types': {
      const { townDefinition } = input.manifest;
      const parcel =
        args.parcel_id === undefined || townDefinition === undefined
          ? undefined
          : publishedParcel(townDefinition, args.parcel_id);
      if (args.parcel_id !== undefined && parcel === undefined)
        return explained(refusal('permit:unknown-parcel'), dayLengthOfState(input.state));
      return aiOk(
        null,
        housesFor(input, {
          people: args.people,
          budgetYuan: args.budget_yuan,
          use: args.building_use,
          lot: parcel,
          parcelId: args.parcel_id,
        }),
      );
    }
    case 'land_grant':
      return landGrant(input, call);
    case 'permit_apply': {
      const held = heldParcelCandidates(input);
      const result = featureCall(call, 'permit.apply', {
        parcelId: args.parcel_id,
        houseType: args.house_type,
      });
      const named = houseTypeNamed(input.manifest.townDefinition, args.house_type!);
      return wrapResult(
        result,
        `为地块 ${args.parcel_id} 申请开发许可：${named.ok ? houseLine(input, named.type) : args.house_type}。开工前想换，再申请一次就行`,
        refusedFor(result, 'permit:parcel-not-held') === undefined
          ? undefined
          : `你没有地块「${args.parcel_id}」的使用权。${held.length > 0 ? `你名下的地块：${held.map((parcel) => parcel.id).join('、')}。` : '先用 build_on_land(action="land_grant", parcel_id="<地块ID>") 拿地，公地见 query_table(topic="property")。'}`,
      );
    }
    case 'permit_decide':
      return wrapResult(
        featureCall(call, 'permit.decide', {
          permitId: args.permit_id,
          decision: args.decision,
          ...(args.reason === undefined ? {} : { reason: args.reason }),
        }),
        `许可 ${args.permit_id}：${args.decision === 'grant' ? '批准' : '驳回'}`,
      );
    case 'build':
    case 'build_contract':
      return build(input, call);
  }
}

export function execManageProperty(
  input: ToolInput<'manage_property'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { args } = input;
  switch (args.action) {
    case 'pledge': {
      const other = resolveParty(input, args.to_person!);
      if (!other.ok) return other.err;
      const amount = args.amount_yuan;
      const { world } = input.state;
      const definition = input.manifest.townDefinition;
      const property = propertyNamed(world, definition, args.property_id!);
      if (property === undefined)
        return explained(refusal('property:unknown-property'), dayLengthOfState(input.state));
      const what = propertyName(world, definition, property.propertyId);
      const result = featureCall(call, 'property.lien', {
        propertyId: property.propertyId,
        counterpartyId: other.id,
        amount,
      });
      // The same terms the other side had already offered are an acceptance.
      const done =
        (result.data as { readonly status?: unknown } | null | undefined)?.status === 'accepted';
      return wrapResult(
        result,
        `${done ? '抵押登记好了：' : '向对方提出抵押：'}${what}，担保 ${amount} 元，另一方 ${other.name}${done ? '' : '；对方答应了才登记'}`,
      );
    }
    case 'release_pledge': {
      const pledged = Object.values(propertyRegistryOf(input.state.world).records).find((one) =>
        one.liens.some(({ lienId }) => lienId === args.pledge_id),
      );
      if (pledged === undefined)
        return aiErr(
          'pledge-not-found',
          `没有登记过抵押「${args.pledge_id}」。`,
          '抵押编号见 query_table(topic="property", scope="mine")。',
        );
      return wrapResult(
        featureCall(call, 'property.release', {
          propertyId: pledged.propertyId,
          lienId: args.pledge_id,
        }),
        `解除抵押 ${args.pledge_id}`,
      );
    }
    case 'home_move': {
      const place = resolvePlace(input.state, args.place_id!);
      if (!place.ok) return place.err;
      const moved = call('world.choose_residence', { locationId: place.id });
      // A tenant's bed taken by somebody else is not theirs to look elsewhere for alone.
      const mine =
        refusedFor(moved, 'residence-full') === undefined
          ? undefined
          : homeRentedBy(input.state, input.actorId, place.id);
      const taken = mine && bedTakenLines(input.state, input.manifest, mine);
      if (taken !== undefined)
        return enrichRefusal(moved, { message: `${taken[0]}。`, nextHint: `${taken[1]}。` });
      return wrapResult(moved, `搬到 ${placeNameOf(input.state, place.id)}（${place.id}）`);
    }
    case 'home_leave': {
      const { agents, housingOccupancy } = input.state.world;
      const home = agents[input.actorId]?.residenceLocationId;
      const leases = tenanciesInForce(input.state, input.actorId);
      if (home == null) return aiErr('no-residence', '你现在没有登记的住处。', '不用搬离。');
      return wrapResult(
        call('housing.leave', {
          expectedResidenceId: home,
          expectedRevision:
            housingOccupancy === undefined
              ? 0
              : housingOccupancyRevision(housingOccupancy, input.actorId),
        }),
        `搬离 ${placeNameOf(input.state, home)}，不再登记住在那里${leases.length === 0 ? '' : `。租约 ${leases.map(({ agreementId }) => agreementId).join('、')} 还没到期，租金照付；要提前退租、拿回押金，得和房东都签 propose_agreement(template="end", to_person="${leases[0]!.landlordId}", text="<要说的话>")`}`,
      );
    }
    case 'home_upgrade':
      return upgradeHome(input, call);
    case 'utility_connect':
      return wrapResult(
        featureCall(call, 'utility.connect', { connectionId: args.connection_id }),
        `接通 ${args.connection_id}`,
      );
  }
}

function landGrant(input: ToolInput<'build_on_land'>, call: AiNativeCallFn): AiToolResult {
  const parcelId = input.args.parcel_id!;
  const landTerms = input.manifest.townDefinition?.w3?.landGrant;
  const openParcels = availableParcelCandidates(input);
  const allGrantable = landTerms === undefined ? [] : listedParcels(input.state.world, landTerms);
  const resolved = resolveParcelId(
    parcelId,
    allGrantable.map((p) => ({
      parcelId: p.parcelId,
      ...(p.districtId === undefined ? {} : { districtId: p.districtId }),
    })),
  );
  if (!resolved.ok) {
    return aiErr(
      resolved.matches.length > 1 ? 'ambiguous-parcel' : refusal('land-grant:unknown-parcel'),
      resolved.matches.length > 1
        ? `「${parcelId}」匹配到多个地块，请改传唯一 parcel_id。`
        : `找不到名为「${parcelId}」的可申请公地。`,
      openParcels.length > 0
        ? '从下方选一个编号填进 parcel_id，价款要一次付清。'
        : '请先调用 query_table(topic="property") 查看可申请公地。',
      openParcels.length > 0 ? { candidates: openParcels } : undefined,
    );
  }
  const parcel = allGrantable.find((p) => p.parcelId === resolved.parcelId);
  const autoOfferYuan =
    parcel === undefined || landTerms === undefined
      ? undefined
      : parcel.method === 'judicial-auction'
        ? centsToYuan(
            landAuctionAsk(parcel, landAuctionSettings(landTerms), input.state.world.clock.now),
          )
        : centsToYuan(parcel.floorPrice);
  const offerYuan = input.args.price_yuan ?? autoOfferYuan;
  const grantRes = featureCall(call, 'land.grant', {
    parcelId: resolved.parcelId,
    granteeId: input.actorId,
    ...(offerYuan === undefined ? {} : { offer: offerYuan }),
    ...(parcel?.method === 'homestead-allocation' ? { homestead: true } : {}),
  });
  return wrapResult(
    grantRes,
    `申请批地 ${resolved.parcelId}${offerYuan === undefined ? '' : `（报价 ${offerYuan} 元）`}`,
  );
}

function upgradeHome(input: ToolInput<'manage_property'>, call: AiNativeCallFn): AiToolResult {
  const me = input.state.world.agents[input.actorId];
  const currentTier = me?.residentialTier ?? 1;
  const upgradePolicy = input.policies.residentialTierUpgrade;
  const maxTier =
    upgradePolicy?.maxResidentialTier ??
    (upgradePolicy !== undefined && upgradePolicy.costs.length > 0
      ? Math.max(...upgradePolicy.costs.map((entry) => entry.targetResidentialTier))
      : undefined);
  if (maxTier !== undefined && currentTier >= maxTier) {
    return aiErr(
      'already-max-residential-tier',
      `你当前已处于最高居住档位（${currentTier} 级），无需继续升级。`,
      '可调用 query_table(topic="property") 查看名下房产与可开发地块。',
      { current: { residentialTier: currentTier, maxResidentialTier: maxTier } },
    );
  }
  const targetResidentialTier = currentTier + 1;
  const nextCost = upgradePolicy?.costs.find(
    (entry) => entry.targetResidentialTier === targetResidentialTier,
  );
  // Read before the call: the town's state moves on in place.
  const { state, actorId, manifest } = input;
  const home = kitchenOf(state, actorId);
  const had = home.find(
    (id) => (state.world.agents[id]?.residentialTier ?? 1) >= targetResidentialTier,
  );
  let aidedNote: string | undefined;
  let upgradeRes = call('world.upgrade_home', { targetResidentialTier });
  // The household is asked only when money is all that is missing: nothing moves for an upgrade
  // that is refused anyway.
  if (
    refusedFor(upgradeRes, 'balance-short') !== undefined &&
    nextCost?.currencyCost !== undefined &&
    me !== undefined &&
    Object.entries(nextCost.inventoryCosts ?? {}).every(
      ([good, need]) => (me.inventory[good] ?? 0) >= need,
    )
  ) {
    const shortfallCents = Math.round(nextCost.currencyCost - me.balance);
    const aid = input.hooks.onHouseholdMutualAid({
      actorId: input.actorId,
      shortfallCents,
      purposeNote: `家庭住宅升级至 ${targetResidentialTier} 档互济`,
      requestId: input.requestId,
    });
    if (aid.ok) {
      aidedNote = `配偶（${residentNameOf(input.state, aid.spouseId, input.manifest)}）共同家用分担 ${centsToYuan(aid.amountCents)} 元`;
      upgradeRes = call('world.upgrade_home', { targetResidentialTier });
    }
  }
  if (!upgradeRes.ok) {
    const reqSummary =
      nextCost === undefined
        ? undefined
        : `升至 ${targetResidentialTier} 级需要：费用 ${centsToYuan(nextCost.currencyCost ?? 0)} 元 · 学历分≥${nextCost.minEducationScore ?? 0}${
            Object.keys(nextCost.inventoryCosts ?? {}).length === 0
              ? ''
              : ` · 物品 ${Object.entries(nextCost.inventoryCosts ?? {})
                  .map(([k, v]) => `${k}×${v}`)
                  .join('、')}`
          }`;
    const cash = refusedFor(upgradeRes, 'balance-short') === undefined ? [] : familyCash(input);
    return enrichRefusal(upgradeRes, {
      ...(reqSummary === undefined
        ? {}
        : {
            nextHint: `${reqSummary}。${cash.length === 0 ? '' : `一个人出钱，全家都算；住在一起的${cash.join('、')}，要他们自己转给你。`}全部条件见 query_table(topic="property")。`,
          }),
    });
  }
  if (had !== undefined)
    return wrapResult(
      upgradeRes,
      `这个家${residentNameOf(state, had, manifest)}已经升过档，你住在一起，直接算上，没有花钱，维护费也不另交`,
    );
  const others = home.map((id) => residentNameOf(state, id, manifest)).join('、');
  return wrapResult(
    upgradeRes,
    `这个家由 ${currentTier} 级升至 ${targetResidentialTier} 级${others === '' ? '' : `，住在一起的${others}也都算这一级，不用再各升一次；每月维护费一家一份，由你交`}${aidedNote === undefined ? '' : `（${aidedNote}）`}`,
  );
}

/** What the grown-ups at home have in hand: theirs to give. */
const familyCash = ({ state, actorId, manifest }: ToolContext): readonly string[] =>
  kitchenOf(state, actorId).flatMap((id) => {
    const cents = state.world.agents[id]?.balance ?? 0;
    return cents >= 10_000 && legalCapacityOf(state, id) === 'full'
      ? [`${residentNameOf(state, id, manifest)}有 ${centsToYuan(cents)} 元`]
      : [];
  });
