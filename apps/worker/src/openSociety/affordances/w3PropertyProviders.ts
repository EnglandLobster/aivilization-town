/**
 * Generation-2 affordance providers for W3 land grants, development permits and built-stock
 * construction (`development-permit-v1`, `built-stock-v1`).
 *
 * Residents act strictly through the existing gen2 apps (`政务` for public land grants and permit
 * applications/decisions; `组织` for starting and completing construction on their own permitted
 * parcels). Every handle maps directly to its real `feature.invoke` operation and only appears when
 * the world's objective rules allow the call now (no dead menu entries).
 */
import {
  LAND_USE_CLASSES,
  landAuctionAsk,
  parcelRightHolder,
  permitCovers,
  type BuiltFloor,
  type BuiltFloorUse,
  type LandUseClass,
} from '@aivilization/premises';
import {
  industryUseSpaceConfigOf,
  landAuctionSettings,
  nominalConstructionMaterials,
  permitsOf,
  propertyRegistryOf,
  resolveConstructionMaterials,
  w3PropertyStateOf,
} from '@aivilization/world';
import { ToolRefusal } from '../arguments';
import { holdsOffice, officeHolder } from '../property/context';
import { yuanText } from '../units/humanUnits';
import {
  nameOf,
  type Affordance,
  type AffordanceContext,
  type AffordanceProvider,
} from './affordances';
import { compactSourcingFacts, materialCostFacts } from './sourcing';

const feature = (operation: string, payload: Readonly<Record<string, unknown>>) => ({
  name: 'feature.invoke',
  arguments: { operation, payload: JSON.stringify(payload) },
});

const hasW3 = (c: AffordanceContext, key: string): boolean =>
  ((c.manifest.enabledW3Features ?? []) as readonly string[]).includes(key);

const USE_LABEL: Readonly<Record<LandUseClass, string>> = {
  'mixed-use': '综合',
  residential: '住宅',
  commercial: '商业',
  industrial: '工业',
  civic: '公共',
};

const PARSE_USE: Readonly<Record<string, LandUseClass>> = {
  'mixed-use': 'mixed-use',
  综合: 'mixed-use',
  residential: 'residential',
  住宅: 'residential',
  commercial: 'commercial',
  商业: 'commercial',
  industrial: 'industrial',
  工业: 'industrial',
  civic: 'civic',
  公共: 'civic',
};

const FLOOR_USE: Readonly<Record<LandUseClass, BuiltFloorUse>> = {
  'mixed-use': 'mixed',
  residential: 'residential',
  commercial: 'commercial',
  industrial: 'industrial',
  civic: 'public',
};

/** Whole material baskets the resident's current inventory supports for one construction spec. */
function buildMaterialSets(
  materials: Readonly<Record<string, number>>,
  inventory: Readonly<Record<string, number>>,
): number {
  const entries = Object.entries(materials).filter(([, need]) => need > 0);
  if (entries.length === 0) return 0;
  return Math.max(
    0,
    Math.floor(
      Math.min(
        ...entries.map(([good, need]) => Math.floor(((inventory[good] ?? 0) + 1e-9) / need)),
      ),
    ),
  );
}

function floorPlan(
  areaSqm: number,
  maxFloorAreaM2: number,
  maxFloors: number,
  use: LandUseClass,
): BuiltFloor[] {
  const floors: BuiltFloor[] = [];
  let remaining = areaSqm;
  for (let level = 1; level <= maxFloors && remaining > 1e-6; level += 1) {
    const areaM2 = Math.min(remaining, maxFloorAreaM2);
    floors.push({ level, areaM2, use: FLOOR_USE[use] });
    remaining = Math.round((remaining - areaM2) * 1e6) / 1e6;
  }
  return floors;
}

/** Public land grants and development permits in `政务`; construction in `组织`. */
export const w3LandAndBuildProvider: AffordanceProvider = {
  id: 'w3-land-and-build',
  apps: {
    政务: (c) => {
      if (!hasW3(c, 'development-permit-v1')) return [];
      const w = c.state.world;
      const agent = w.agents[c.actorId];
      if (agent === undefined) return [];
      const def = c.manifest.townDefinition;
      const landTerms = def?.w3?.landGrant;
      const permitTerms = def?.w3?.permits;
      const out: Affordance[] = [];
      const now = w.clock.now;

      // 1. Public land grants (`land.grant`).
      if (landTerms !== undefined) {
        const granted = w3PropertyStateOf(w).landGrants ?? {};
        const auctionCfg = landAuctionSettings(landTerms);
        const office = officeHolder(w, landTerms.grantOfficeIds);
        for (const parcel of landTerms.parcels ?? []) {
          if (granted[parcel.parcelId] !== undefined) continue;
          if (!landTerms.methods.includes(parcel.method)) continue;
          if (parcel.method === 'judicial-auction') {
            const ask = landAuctionAsk(parcel, auctionCfg, now);
            if (agent.balance + 1e-9 < ask) continue;
            out.push({
              identity: ['w3-land-grant', parcel.parcelId],
              snapshot: [ask],
              unitPriceCents: ask,
              label: `竞买公地 ${parcel.parcelId}（${parcel.areaSqm}㎡，${USE_LABEL[parcel.use]}，司法拍卖现价 ${yuanText(ask)}，入土地基金）`,
              call: () => feature('land.grant', { parcelId: parcel.parcelId, offer: ask / 100 }),
            });
          } else if (parcel.method === 'listed-floor-price') {
            if (agent.balance + 1e-9 < parcel.floorPrice) continue;
            out.push({
              identity: ['w3-land-grant', parcel.parcelId],
              snapshot: [parcel.floorPrice],
              unitPriceCents: parcel.floorPrice,
              label: `挂牌申购公地 ${parcel.parcelId}（${parcel.areaSqm}㎡，${USE_LABEL[parcel.use]}，挂牌价 ${yuanText(parcel.floorPrice)}，入土地基金）`,
              call: () =>
                feature('land.grant', {
                  parcelId: parcel.parcelId,
                  offer: parcel.floorPrice / 100,
                }),
            });
          } else if (
            parcel.method === 'negotiated-lease' &&
            office !== undefined &&
            office !== c.actorId &&
            agent.balance + 1e-9 >= parcel.floorPrice
          ) {
            out.push({
              identity: ['w3-land-grant', parcel.parcelId],
              snapshot: [parcel.floorPrice, office],
              label: `协议申请公地 ${parcel.parcelId}（${parcel.areaSqm}㎡，${USE_LABEL[parcel.use]}，底价 ${yuanText(parcel.floorPrice)}）：amount=报价（元），由 ${nameOf(c, office)} 审批同意`,
              needs: 'amount',
              call: ({ amountCents }) =>
                feature('land.grant', { parcelId: parcel.parcelId, offer: amountCents / 100 }),
            });
          } else if (
            parcel.method === 'homestead-allocation' &&
            office !== undefined &&
            office !== c.actorId &&
            agent.balance + 1e-9 >= parcel.floorPrice
          ) {
            out.push({
              identity: ['w3-land-grant', parcel.parcelId],
              snapshot: [parcel.floorPrice, office],
              unitPriceCents: parcel.floorPrice,
              label: `申请宅基地 ${parcel.parcelId}（${parcel.areaSqm}㎡，${USE_LABEL[parcel.use]}，本镇户口集体分配，缴宅基地分配费 ${yuanText(parcel.floorPrice)}；由 ${nameOf(c, office)} 审核同意）`,
              call: () =>
                feature('land.grant', {
                  parcelId: parcel.parcelId,
                  offer: parcel.floorPrice / 100,
                  homestead: true,
                }),
            });
          }
        }
      }

      // 2. Development permits (`permit.apply` & `permit.decide`).
      if (permitTerms !== undefined) {
        const registry = propertyRegistryOf(w);
        const permits = permitsOf(w);
        const openParcelIds = new Set(
          Object.values(permits)
            .filter((permit) => permit.status === 'applied' || permit.status === 'granted')
            .map((permit) => permit.parcelId),
        );
        const publishedParcels = [
          ...(landTerms?.parcels ?? []).map((p) => ({
            parcelId: p.parcelId,
            areaSqm: p.areaSqm,
            use: p.use,
            districtId: p.districtId,
          })),
          ...(def?.w1?.land.parcels ?? []).map((p) => ({
            parcelId: p.parcelId,
            areaSqm: p.areaSqm,
            use: permitTerms.defaultUse,
            districtId: undefined,
          })),
        ];
        const seenParcels = new Set<string>();
        for (const parcel of publishedParcels) {
          if (seenParcels.has(parcel.parcelId)) continue;
          seenParcels.add(parcel.parcelId);
          if (openParcelIds.has(parcel.parcelId)) continue;
          if (parcelRightHolder(registry, parcel.parcelId, 'use-right') !== c.actorId) continue;
          const maxArea = Math.floor(permitTerms.maximumFloorAreaRatio * parcel.areaSqm);
          const defaultArea = Math.min(permitTerms.defaultFloorAreaSqm ?? parcel.areaSqm, maxArea);
          out.push({
            identity: ['w3-permit-apply-build', parcel.parcelId],
            snapshot: [parcel.use, maxArea],
            label: `申请建房开发许可（地块 ${parcel.parcelId}，${parcel.areaSqm}㎡，${USE_LABEL[parcel.use]}，上限 ${maxArea}㎡）：quantity=建筑面积(㎡，默认 ${defaultArea}，可自填 ${Math.min(40, maxArea)}–${maxArea}㎡)`,
            call: ({ quantity }) => {
              const area = quantity === 1 ? defaultArea : Math.min(quantity, maxArea);
              const floors = Math.max(1, Math.ceil(area / Math.max(1, parcel.areaSqm)));
              const heightM = Math.min(permitTerms.maximumHeightM, floors * 4);
              return feature('permit.apply', {
                parcelId: parcel.parcelId,
                workKind: 'new-build',
                use: parcel.use,
                floorAreaSqm: area,
                heightM,
              });
            },
          });
          if (agent.balance + 1e-9 >= permitTerms.changeOfUseFee) {
            out.push({
              identity: ['w3-permit-apply-change-use', parcel.parcelId],
              snapshot: [permitTerms.changeOfUseFee, maxArea],
              label: `申请变更用途并开发许可（地块 ${parcel.parcelId}，改用途费 ${yuanText(permitTerms.changeOfUseFee)}）：quantity=建筑面积(㎡，默认 ${defaultArea}，可自填 ${Math.min(40, maxArea)}–${maxArea}㎡)，text=目标用途（住宅/商业/综合/工业）`,
              asks: ['text'],
              call: ({ quantity, text }) => {
                const use = PARSE_USE[(text ?? '').trim()] ?? ((text ?? '').trim() as LandUseClass);
                if (!(LAND_USE_CLASSES as readonly string[]).includes(use))
                  throw new ToolRefusal('permit-use-invalid', {
                    allowed: '住宅 / 商业 / 综合 / 工业 / 公共',
                  });
                const area = quantity === 1 ? defaultArea : Math.min(quantity, maxArea);
                const floors = Math.max(1, Math.ceil(area / Math.max(1, parcel.areaSqm)));
                const heightM = Math.min(permitTerms.maximumHeightM, floors * 4);
                return feature('permit.apply', {
                  parcelId: parcel.parcelId,
                  workKind: 'change-of-use',
                  use,
                  floorAreaSqm: area,
                  heightM,
                });
              },
            });
          }
        }

        // Competent office holder decides pending permits.
        if (holdsOffice(w, c.actorId, permitTerms.authorityOfficeIds)) {
          for (const permit of Object.values(permits)
            .filter((entry) => entry.status === 'applied' && entry.applicantId !== c.actorId)
            .sort((a, b) => a.permitId.localeCompare(b.permitId, 'en'))) {
            const fee = permit.workKind === 'change-of-use' ? permitTerms.changeOfUseFee : 0;
            const applicantCash = w.agents[permit.applicantId]?.balance ?? 0;
            if (fee === 0 || applicantCash + 1e-9 >= fee) {
              out.push({
                identity: ['w3-permit-grant', permit.permitId],
                snapshot: [permit.status],
                label: `批准开发许可 ${permit.permitId}（${nameOf(c, permit.applicantId)}，地块 ${permit.parcelId}，${permit.workKind === 'change-of-use' ? `改用途→${USE_LABEL[permit.use]}，收改用途费 ${yuanText(fee)}` : `新建 ${USE_LABEL[permit.use]}`}，${permit.floorAreaSqm}㎡）`,
                call: () =>
                  feature('permit.decide', { permitId: permit.permitId, decision: 'grant' }),
              });
            }
            out.push({
              identity: ['w3-permit-refuse', permit.permitId],
              snapshot: [permit.status],
              label: `驳回开发许可 ${permit.permitId}（${nameOf(c, permit.applicantId)}，地块 ${permit.parcelId}）：text=驳回理由`,
              asks: ['text'],
              call: ({ text }) =>
                feature('permit.decide', {
                  permitId: permit.permitId,
                  decision: 'refuse',
                  reason: text ?? '不符合规划要求',
                }),
            });
          }
        }
      }
      return out;
    },

    组织: (c) => {
      if (!hasW3(c, 'development-permit-v1')) return [];
      const w = c.state.world;
      const agent = w.agents[c.actorId];
      const def = c.manifest.townDefinition;
      const law = def?.w2?.builtStock;
      const permitTerms = def?.w3?.permits;
      if (agent === undefined || law === undefined || def?.w3?.constructionLedger === undefined)
        return [];
      const out: Affordance[] = [];
      const state = w3PropertyStateOf(w);
      const now = w.clock.now;

      // 1. Start construction on granted, unused permits when the builder holds the required materials.
      const usedPermits = state.construction?.usedPermits ?? {};
      for (const permit of Object.values(state.permits ?? {})
        .filter(
          (entry) =>
            entry.status === 'granted' &&
            entry.applicantId === c.actorId &&
            usedPermits[entry.permitId] === undefined,
        )
        .sort((a, b) => a.permitId.localeCompare(b.permitId, 'en'))) {
        // A spec the builder holds all materials for is offered as it is; when no spec is covered,
        // the first one is still offered with what is short, so a resident who holds a permit
        // reads what to buy (市集 / 外地) instead of finding the next step missing.
        let offered = false;
        let firstShort: { spec: (typeof law.specs)[number]; area: number } | undefined;
        for (const spec of law.specs) {
          const maxSpecArea = spec.maxFloorAreaM2 * spec.maxFloors;
          const area = Math.min(permit.floorAreaSqm, maxSpecArea);
          if (area <= 0) continue;
          if (
            !permitCovers(permit, {
              parcelId: permit.parcelId,
              applicantId: c.actorId,
              floorAreaSqm: area,
              at: now,
              ...(permitTerms?.permitValidityMs === undefined
                ? {}
                : { validityMs: permitTerms.permitValidityMs }),
            })
          )
            continue;
          const useSpace = industryUseSpaceConfigOf(def?.industry);
          const materials = nominalConstructionMaterials({
            spec,
            floorAreaSqm: area,
            ...(useSpace === undefined ? {} : { useSpace }),
          });
          const hasAll = resolveConstructionMaterials({
            spec,
            floorAreaSqm: area,
            inventory: agent.inventory,
            ...(useSpace === undefined ? {} : { useSpace }),
          }).ok;
          if (!hasAll) {
            firstShort ??= { spec, area };
            continue;
          }
          offered = true;
          const matText = Object.entries(materials)
            .map(([k, v]) => `${k}×${Math.round(v * 100) / 100}`)
            .join('、');
          const buildSets = buildMaterialSets(materials, agent.inventory);
          const floors = floorPlan(area, spec.maxFloorAreaM2, spec.maxFloors, permit.use);
          out.push({
            identity: ['w3-build-start', permit.permitId, spec.specId],
            snapshot: [area, permit.use],
            label: `开工盖房（地块 ${permit.parcelId}，${USE_LABEL[permit.use]} ${area}㎡，规格 ${spec.specId}，耗料 ${matText}；每份料本：${materialCostFacts(c, materials)}；现有库存够做 ${buildSets} 份）：quantity=工期天数（默认 1 天）`,
            call: ({ quantity }) =>
              feature('build.start', {
                parcelId: permit.parcelId,
                permitId: permit.permitId,
                specId: spec.specId,
                floors,
                durationDays: Math.max(1, Math.floor(quantity)),
                laborHours: Math.max(8, Math.floor(quantity) * 8),
              }),
          });
        }
        if (!offered && firstShort !== undefined) {
          const { spec, area } = firstShort;
          const useSpace = industryUseSpaceConfigOf(def?.industry);
          const materials = nominalConstructionMaterials({
            spec,
            floorAreaSqm: area,
            ...(useSpace === undefined ? {} : { useSpace }),
          });
          const shortEntries = Object.entries(materials)
            .map(([k, v]) => [k, Math.ceil((v - (agent.inventory[k] ?? 0)) * 100) / 100] as const)
            .filter(([, lack]) => lack > 1e-9);
          const short = shortEntries.map(([k, lack]) => `${k}×${lack}`).join('、');
          const facts = shortEntries
            .map(([good, lack]) => `${good}×${lack}（${compactSourcingFacts(c, good)}）`)
            .join('；');
          const buildSets = buildMaterialSets(materials, agent.inventory);
          out.push({
            identity: ['w3-build-start-short', permit.permitId, spec.specId],
            snapshot: [area, short],
            label: `开工盖房（地块 ${permit.parcelId}，${USE_LABEL[permit.use]} ${area}㎡，规格 ${spec.specId}）：建材还不够，还缺 ${facts}；合计料本：${materialCostFacts(c, materials, { compact: true })}；现有库存够做 ${buildSets} 份`,
            call: () => {
              throw new ToolRefusal('construction-materials-short', {
                short,
                where: '市集 / 外地',
              });
            },
          });
        }
      }

      // 2. Complete finished construction processes.
      for (const open of Object.values(state.construction?.open ?? {})
        .filter((entry) => entry.builderId === c.actorId && now - entry.at >= entry.durationMs)
        .sort((a, b) => a.processId.localeCompare(b.processId, 'en'))) {
        out.push({
          identity: ['w3-build-complete', open.processId],
          snapshot: [open.parcelId],
          label: `竣工验收并领取产权（地块 ${open.parcelId}，工程 ${open.processId}）`,
          call: () => feature('build.complete', { processId: open.processId }),
        });
      }
      return out;
    },
  },
};
