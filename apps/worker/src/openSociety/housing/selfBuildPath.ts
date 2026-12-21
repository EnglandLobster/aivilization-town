/**
 * The self-build road in the resident's brief (`development-permit-v1`, `built-stock-v1`).
 *
 * Live run 22: no resident ever applied for public land, a permit or construction. The road existed
 * only inside the 政务 menu, and only after the resident already had the land price in cash; the
 * brief showed app counts, never the road's next step. This read model puts the same committed facts
 * where a resident without a home of their own sees them: the next step, its price and the gap from
 * their own cash, and each later step as the committed land grant, permit application, permit and
 * construction move forward. It announces what the rules allow; it does not choose for anyone.
 */
import { landAuctionAsk, parcelRightHolder } from '@aivilization/premises';
import {
  homeTitlesOf,
  landAuctionSettings,
  permitsOf,
  propertyRegistryOf,
  w3PropertyStateOf,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { durationText, yuanText } from '../units/humanUnits';
import { enabledW2aFeaturesOf, enabledW3FeaturesOf } from '../manifestFeatures';

type SelfBuildContext = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
};

const enabled = (features: readonly string[] | undefined, key: string) =>
  features !== undefined && features.includes(key);

const USE_LABEL: Readonly<Record<string, string>> = {
  'mixed-use': '综合',
  residential: '住宅',
  commercial: '商业',
  industrial: '工业',
  civic: '公共',
};

const METHOD_LABEL: Readonly<Record<string, string>> = {
  'judicial-auction': '司法拍卖',
  'listed-floor-price': '挂牌',
  'negotiated-lease': '协议（需镇长同意）',
  'homestead-allocation': '宅基地集体分配（缴少量费用，需镇长审核）',
};

/** The next step of the self-build road for this resident, or none when they do not need it. */
export function selfBuildPathLines(context: SelfBuildContext): readonly string[] {
  const { state, manifest, policies, actorId } = context;
  const definition = manifest.townDefinition;
  const landTerms = definition?.w3?.landGrant;
  const permitTerms = definition?.w3?.permits;
  const law = definition?.w2?.builtStock;
  if (
    landTerms === undefined ||
    permitTerms === undefined ||
    law === undefined ||
    definition?.w3?.constructionLedger === undefined ||
    !enabledW3FeaturesOf(manifest).includes('development-permit-v1') ||
    !enabledW2aFeaturesOf(manifest).includes('built-stock-v1')
  )
    return [];
  const world = state.world;
  const agent = world.agents[actorId];
  if (agent === undefined || legalCapacityOf(state, actorId) !== 'full') return [];
  const dayMs = policies.calendar?.dayLengthMs ?? 86_400_000;
  const now = world.clock.now;
  const w3 = w3PropertyStateOf(world);
  const used = w3.construction?.usedPermits ?? {};

  const open = Object.values(w3.construction?.open ?? {})
    .filter((process) => process.builderId === actorId)
    .sort((a, b) => a.processId.localeCompare(b.processId, 'en'))[0];
  if (open !== undefined) {
    const left = open.at + open.durationMs - now;
    return [
      left > 0
        ? `你在 ${open.parcelId} 盖房的工程 ${open.processId} 在建，约 ${durationText(left, dayMs)} 后到 组织 App「竣工验收并领取产权」；领到产权后去新房「搬到这里住」。`
        : `你在 ${open.parcelId} 盖房的工程 ${open.processId} 已到期：到 组织 App「竣工验收并领取产权」；领到产权后去新房「搬到这里住」。`,
    ];
  }

  const permits = permitsOf(world);
  const applied = Object.values(permits)
    .filter((permit) => permit.applicantId === actorId && permit.status === 'applied')
    .sort((a, b) => a.permitId.localeCompare(b.permitId, 'en'))[0];
  if (applied !== undefined)
    return [
      `你的开发许可申请 ${applied.permitId}（地块 ${applied.parcelId}，${applied.floorAreaSqm}㎡）已提交，等镇长在 政务 App 审批；批下后买齐建材，到 组织 App「开工盖房」。`,
    ];

  const granted = Object.values(permits)
    .filter(
      (permit) =>
        permit.applicantId === actorId &&
        permit.status === 'granted' &&
        used[permit.permitId] === undefined,
    )
    .sort((a, b) => a.permitId.localeCompare(b.permitId, 'en'))[0];
  if (granted !== undefined) {
    // With agreements on, the brief's waiting list already carries this approved next step once.
    if (state.agreements !== undefined) return [];
    return [
      `你在 ${granted.parcelId} 的开发许可已批准：备齐建材后到 组织 App「开工盖房」，竣工验收领产权后搬进去住。`,
    ];
  }

  const registry = propertyRegistryOf(world);
  const openPermitParcels = new Set(
    Object.values(permits)
      .filter((permit) => permit.status === 'applied' || permit.status === 'granted')
      .map((permit) => permit.parcelId),
  );
  const builtParcels = new Set(
    Object.values(registry.records)
      .filter((record) => record.rightKind === 'building-title')
      .map((record) => record.parcelId),
  );
  const held = (landTerms.parcels ?? []).find(
    (parcel) =>
      parcelRightHolder(registry, parcel.parcelId, 'use-right') === actorId &&
      !openPermitParcels.has(parcel.parcelId) &&
      !builtParcels.has(parcel.parcelId),
  );
  if (held !== undefined)
    return [
      `你持有 ${held.parcelId}（${held.areaSqm}㎡，${USE_LABEL[held.use] ?? held.use}）的使用权：到 政务 App「申请建房开发许可」（写明建筑面积，例如 ${permitTerms.defaultFloorAreaSqm ?? 20}㎡）；批下后买齐建材，再到 组织 App「开工盖房」、竣工验收，领到产权后搬进去住。`,
    ];

  const pendingLand = Object.values(state.agreements?.agreements ?? {})
    .filter(
      (agreement) =>
        agreement.status === 'open' &&
        agreement.legs.some(
          (leg) =>
            leg.kind === 'act' &&
            leg.operation === 'land.grant' &&
            agreement.proposerId === actorId,
        ),
    )
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))[0];
  if (pendingLand !== undefined) {
    const leg = pendingLand.legs.find(
      (entry) => entry.kind === 'act' && entry.operation === 'land.grant',
    );
    const parcelId =
      leg?.kind === 'act' && typeof leg.payload['parcelId'] === 'string'
        ? leg.payload['parcelId']
        : '公地';
    const offer =
      leg?.kind === 'act' && typeof leg.payload['offer'] === 'number'
        ? leg.payload['offer']
        : undefined;
    const parcel = (landTerms.parcels ?? []).find((entry) => entry.parcelId === parcelId);
    const homestead = parcel?.method === 'homestead-allocation';
    return [
      `你申请的${homestead ? '宅基地' : '公地'} ${parcelId}${offer === undefined ? '' : `（${homestead ? '分配费' : '报价'} ${yuanText(offer)}）`}在等镇长${homestead ? '审核同意' : '同意'}；批下后到 政务 App 申请建房开发许可。`,
    ];
  }

  const terms = policies.residentialAssignment?.permit;
  const ownsTitle =
    terms === undefined
      ? Object.values(registry.records).some(
          (record) => record.rightKind === 'building-title' && record.holderId === actorId,
        )
      : homeTitlesOf(world, terms, actorId).length > 0;
  if (ownsTitle) return [];

  const settings = landAuctionSettings(landTerms);
  const candidates = (landTerms.parcels ?? [])
    .filter(
      (parcel) =>
        landTerms.methods.includes(parcel.method) && w3.landGrants?.[parcel.parcelId] === undefined,
    )
    .map((parcel) => ({
      parcel,
      price:
        parcel.method === 'judicial-auction'
          ? landAuctionAsk(parcel, settings, now)
          : parcel.floorPrice,
    }))
    .sort((a, b) => a.price - b.price || a.parcel.parcelId.localeCompare(b.parcel.parcelId, 'en'));
  if (candidates.length === 0) return [];
  const chosen = candidates.find((entry) => entry.parcel.use === 'residential') ?? candidates[0]!;
  const gap = chosen.price - agent.balance;
  const cash =
    gap > 1e-9
      ? `你现有现金 ${yuanText(agent.balance)}，还差 ${yuanText(gap)}`
      : `你现有现金 ${yuanText(agent.balance)}`;
  const homestead = chosen.parcel.method === 'homestead-allocation';
  const priceLabel = homestead ? '宅基地分配费' : '底价';
  return [
    `你名下没有自己的房子：想自己盖房，先到 政务 App ${homestead ? '申请宅基地' : '申请公地'}（${chosen.parcel.parcelId}，${USE_LABEL[chosen.parcel.use] ?? chosen.parcel.use}，${METHOD_LABEL[chosen.parcel.method] ?? chosen.parcel.method}，${priceLabel} ${yuanText(chosen.price)}；${cash}）；拿到使用权后申请建房开发许可、买齐建材，再到 组织 App「开工盖房」、竣工验收，领到产权后搬进去住。`,
  ];
}
