/**
 * Deterministic end-to-end gen2 loops for W3 city growth and financial institutions (`county-g2`).
 *
 * Every loop drives scripted residents strictly through generation-2 menus and tools (`look`,
 * `do`, `go`, `say`, `propose`, `respond`, `give`, `appeal`, `habit`, `note`, `wait`) — plus
 * `migrantInvoke` for a migrant's own light session — and asserts money and material conservation.
 */
import {
  builtStockLedgerOf,
  commerceFreedomStateOf,
  formatsOf,
  franchiseSignsOf,
  factoryStateOf,
  industryStateOf,
  landFundBalance,
  partnershipProjectionOf,
  partyBalance,
  patentsOf,
  propertyRegistryOf,
  readW3CityProjection,
  readW3InstitutionState,
  serviceStateOf,
  w3PropertyStateOf,
} from '@aivilization/world';
import { balanceOfPaymentsOfTown, createEconomicCompositionPayload } from '@aivilization/worker';
import type { Gen2Harness, Gen2LoopDefinition } from './gen2LoopAudit';

const DAY_MS = 86_400_000;
let largeStepSeq = 0;

/** Advance simulated time until `clock.now >= targetMs` (handles body-boundary stops cleanly). */
export function advanceUntil(h: Gen2Harness, targetMs: number): void {
  while (h.runtime.state.world.clock.now < targetMs) {
    const remaining = targetMs - h.runtime.state.world.clock.now;
    const step = Math.min(DAY_MS, remaining);
    const res = h.runtime.advanceTime(step, `w3-loop-adv-${++largeStepSeq}`);
    if (!res.ok) throw new Error(`advance-failed:${res.error}`);
  }
}

/** The county puts a resident into an office (`镇长` or `法官`): the town has no election. */
export function electOffice(
  h: Gen2Harness,
  officeTitle: '镇长' | '法官',
  candidate: string,
): Promise<{ readonly ok: boolean; readonly reason?: string }> {
  const officeId = officeTitle === '镇长' ? 'mayor' : 'judge';
  // appointed-governance-v1: the county moves the resident into the office; no election.
  const moved = h.runtime.appointByCounty(officeId, candidate);
  return Promise.resolve(
    moved.ok ? { ok: true } : { ok: false, reason: moved.error ?? `appoint-${officeId}-failed` },
  );
}

/** Pool cash into `target` from other adults via Gen2 `give` (zero minting) until `minCents`. */
export async function ensureFundsViaGive(
  h: Gen2Harness,
  target: string,
  minCents: number,
): Promise<boolean> {
  if (h.agent(target).balance >= minCents) return true;
  const donors = h
    .adultAgents()
    .filter((a) => a.agentId !== target)
    .sort((a, b) => b.balance - a.balance);
  for (const donor of donors) {
    const need = minCents - h.agent(target).balance;
    if (need <= 0) break;
    const giveCents = Math.min(need, Math.max(0, donor.balance - 5_000));
    if (giveCents < 100) continue;
    const gave = await h.g2(donor.agentId, 'give', {
      to: target,
      amount: `${giveCents / 100} 元`,
    });
    if (!gave.ok) continue;
  }
  return h.agent(target).balance >= minCents;
}

export const GEN2_W3_LOOPS: readonly Gen2LoopDefinition[] = [
  {
    id: 'external.migrant-multiple-room-offers-pick-one',
    domain: '外部',
    title:
      '两个房东先后向外来务工者出月租报价 → 过了一整天（下一次醒来）两条报价仍开着 → 外来者在简报看到所有还开着的租房报价 → 挑其中一家接受并住进去（房租进所选房东账户、货币守恒）',
    role: '两个房东 + 外来务工者（轻量会话）',
    run: async (h) => {
      const cohort = h.runtime.townDefinition.w3?.migrantLabor;
      if (cohort === undefined) return { ok: false, step: '外来务工条款', reason: 'no-cohort' };
      const visitor = `${cohort.cohortId}-0001`;
      const city = () => readW3CityProjection(h.runtime.state.world);
      const came = h.runtime.migrantInvoke(visitor, {
        requestId: 'multi-room-come',
        operation: 'migrant.consider',
        payload: JSON.stringify({ decision: 'come' }),
      });
      h.record('外来务工者到镇', came.ok, came.ok ? visitor : `${came.error}`);
      if (!came.ok) return { ok: false, step: '外来务工者到镇', reason: `${came.error}` };

      const candidates = h
        .adultAgents()
        .filter(
          (agent) => agent.residenceLocationId !== undefined && agent.residenceLocationId !== null,
        )
        .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'));
      const landlords: { readonly id: string; readonly home: string }[] = [];
      const usedHomes = new Set<string>();
      for (const agent of candidates) {
        const home = agent.residenceLocationId!;
        if (usedHomes.has(home)) continue;
        usedHomes.add(home);
        landlords.push({ id: agent.agentId, home });
        if (landlords.length === 2) break;
      }
      if (landlords.length < 2) {
        for (const agent of candidates) {
          if (landlords.some((entry) => entry.id === agent.agentId)) continue;
          landlords.push({ id: agent.agentId, home: agent.residenceLocationId! });
          if (landlords.length === 2) break;
        }
      }
      if (landlords.length < 2)
        return { ok: false, step: '找两个房东', reason: 'not-enough-landlords' };

      const rents = [20, 30];
      for (const [index, landlord] of landlords.entries()) {
        await h.goAndArrive(landlord.id, landlord.home);
        const offer = await h.pickAndDo(landlord.id, {
          step: `房东 ${landlord.id} 在家把屋子租给 ${visitor}`,
          more: true,
          match: new RegExp(`^把你家（这里）的一间屋租给外来务工的 ${visitor}`, 'u'),
          amount: `${rents[index]} 元`,
        });
        if (!offer.ok)
          return { ok: false, step: '房东向外来务工者报房租', reason: 'rent-offer-failed' };
      }
      const roomAgreements = () =>
        Object.values(h.runtime.state.agreements?.agreements ?? {})
          .filter(
            (agreement) =>
              agreement.status === 'open' &&
              agreement.counterpartyId === visitor &&
              agreement.legs.some((leg) => leg.kind === 'act' && leg.operation === 'migrant.rent'),
          )
          .sort((a, b) => a.id.localeCompare(b.id, 'en'));
      const offeredAt = h.runtime.state.world.clock.now;
      const before = roomAgreements();
      const validLongEnough =
        before.length === 2 &&
        before.every((agreement) => agreement.expiresAt > offeredAt + DAY_MS);
      h.record(
        '两个房东各出一份租房报价，有效期超过一整天（至少撑到下一次醒来）',
        validLongEnough,
        before.map((a) => `${a.id} 到 ${new Date(a.expiresAt).toISOString()} 止`).join('；'),
      );
      if (!validLongEnough)
        return { ok: false, step: '核对租房报价有效期', reason: 'offer-expires-too-soon' };

      advanceUntil(h, offeredAt + DAY_MS + 60_000);
      const afterDay = roomAgreements();
      const stillOpen =
        afterDay.length === before.length &&
        afterDay.every((agreement) => agreement.expiresAt > h.runtime.state.world.clock.now);
      h.record(
        '过了一整天到下一次醒来，两条报价仍开着',
        stillOpen,
        `仍开着 ${afterDay.length}/${before.length}`,
      );
      if (!stillOpen)
        return { ok: false, step: '下一次醒来租房报价还在', reason: 'room-offer-expired' };

      const briefRes = h.runtime.migrantInvoke(visitor, {
        requestId: 'multi-room-brief',
        operation: 'migrant.brief',
      });
      const briefOffers =
        (
          briefRes.data as
            | {
                offers?: readonly {
                  agreementId: string;
                  from: string;
                  accept: { operation: string; payload: Readonly<Record<string, unknown>> };
                }[];
              }
            | undefined
        )?.offers ?? [];
      const roomOffers = briefOffers.filter((offer) => offer.accept.operation === 'migrant.rent');
      const seesAll =
        briefRes.ok &&
        roomOffers.length === afterDay.length &&
        afterDay.every((agreement) =>
          roomOffers.some((offer) => offer.agreementId === agreement.id),
        );
      h.record(
        '外来者下一次醒来的简报看得到所有还开着的租房报价',
        seesAll,
        `简报里 ${roomOffers.length}/${afterDay.length} 条`,
      );
      if (!seesAll)
        return { ok: false, step: '简报列出所有开着的租房报价', reason: 'offers-not-all-visible' };

      const chosen = roomOffers.find((offer) => offer.from === landlords[1]!.id) ?? roomOffers[0]!;
      const chosenIndex = landlords.findIndex((entry) => entry.id === chosen.from);
      const expectedRent = rents[chosenIndex >= 0 ? chosenIndex : 1]! * 100;
      const walletBefore = city()?.migrants?.[visitor]?.walletBalance ?? 0;
      const landlordBefore = h.agent(chosen.from).balance;
      const otherLandlord = landlords.find((entry) => entry.id !== chosen.from);
      const otherBefore = otherLandlord === undefined ? 0 : h.agent(otherLandlord.id).balance;
      const accept = h.runtime.migrantInvoke(visitor, {
        requestId: 'multi-room-accept',
        operation: chosen.accept.operation,
        payload: JSON.stringify(chosen.accept.payload),
      });
      const walletAfter = city()?.migrants?.[visitor]?.walletBalance ?? 0;
      const landlordAfter = h.agent(chosen.from).balance;
      const otherAfter = otherLandlord === undefined ? 0 : h.agent(otherLandlord.id).balance;
      const housing = city()?.migrants?.[visitor]?.housing;
      const paid = walletBefore - walletAfter;
      const got = landlordAfter - landlordBefore;
      const chosenPlace =
        typeof chosen.accept.payload['placeId'] === 'string'
          ? chosen.accept.payload['placeId']
          : undefined;
      const accepted = h.runtime.state.agreements?.agreements[chosen.agreementId]?.status;
      const housed =
        accept.ok &&
        paid === expectedRent &&
        got === expectedRent &&
        otherAfter === otherBefore &&
        accepted === 'accepted' &&
        housing?.landlordId === chosen.from &&
        chosenPlace !== undefined &&
        housing?.placeId === chosenPlace;
      h.record(
        '外来者从几家里挑一家接受并住进去，房租从钱包进所选房东账户',
        housed,
        accept.ok
          ? `选 ${chosen.from}（${chosen.agreementId}）月租 ${expectedRent / 100} 元；钱包付 ${paid / 100} 元，房东收 ${got / 100} 元，住址 ${housing?.placeId ?? '无'}`
          : `${accept.error ?? 'accept-failed'}`,
      );
      if (!housed)
        return { ok: false, step: '外来者选一家接受并住进去', reason: 'rent-choice-mismatch' };
      const replay = h.replayIsExact();
      h.record('重放一致', replay, String(replay));
      return replay ? { ok: true } : { ok: false, step: '重放一致', reason: 'replay-mismatch' };
    },
  },
  {
    id: 'w3.migrant-naturalization',
    domain: '城市生长',
    title:
      '外来务工者到镇 → 居民雇佣并出租续租房屋 → 未满条件时简报提示未达标并拒绝入籍 → 满条件后简报显示达标并落户（naturalization.claim）→ 钱包 1:1 转入国内现金并以二代居民行动',
    role: '外来务工者（轻量会话）+ 雇主 / 房东',
    // Runs on the g2 definition's own clock (3 days of residence, 2 of work: `growthClock.ts`), so
    // the road a migrant walks in a real 2–7 day run is the road this loop proves.
    run: async (h) => {
      const cohort = h.runtime.townDefinition.w3?.migrantLabor;
      const nat = h.runtime.townDefinition.w3?.naturalization;
      if (cohort === undefined || nat === undefined)
        return { ok: false, step: '读取外来与入籍条款', reason: 'no-migrant-or-nat-terms' };
      const visitor = `${cohort.cohortId}-0001`;
      const came = h.runtime.migrantInvoke(visitor, {
        requestId: 'nat-come',
        operation: 'migrant.consider',
        payload: JSON.stringify({ decision: 'come' }),
      });
      h.record('外来务工者决定来镇', came.ok, came.ok ? visitor : `${came.error}`);
      if (!came.ok) return { ok: false, step: '外来务工者决定来镇', reason: `${came.error}` };

      const host = h.adultAgents().sort((a, b) => b.balance - a.balance)[0]!.agentId;
      const hire = await h.pickAndDo(host, {
        step: '职场雇佣外来务工者',
        app: '职场',
        more: true,
        match: /^请外来务工的 /u,
        amount: '100 元',
      });
      if (!hire.ok) return { ok: false, step: '职场雇佣外来务工者', reason: 'hire-offer-failed' };
      const hired = h.runtime.migrantInvoke(visitor, {
        requestId: 'nat-hire-accept',
        operation: 'migrant.hire',
        payload: JSON.stringify({ visitorId: visitor, employerId: host, wagePerDay: 100 }),
      });
      h.record('外来务工者答应雇佣', hired.ok, hired.ok ? '已受雇' : `${hired.error}`);
      if (!hired.ok) return { ok: false, step: '外来务工者答应雇佣', reason: `${hired.error}` };

      // The day wage now settles automatically each day from the pay-every agreement leg.
      const wage = Object.values(h.runtime.state.agreements?.agreements ?? {}).find(
        (a) => a.status === 'accepted' && a.counterpartyId === visitor,
      );
      const wageLeg = wage?.legs.find((leg) => leg.kind === 'pay-every');
      const firstWage =
        wage === undefined || wageLeg === undefined
          ? undefined
          : h.runtime.state.agreements?.obligations[
              `${wage.id}.${wage.legs.indexOf(wageLeg) + 1}.1`
            ];
      if (firstWage === undefined)
        return { ok: false, step: '雇主按天付工钱约定', reason: 'no-wage-obligation' };
      h.advanceTo(firstWage.dueAt + 60_000);

      const home = h.agent(host).residenceLocationId;
      if (home === null || home === undefined)
        return { ok: false, step: '房东回家', reason: 'no-home' };
      await h.goAndArrive(host, home);

      // Rent initially, then test renewal offer from the landlord's home menu.
      const offerRent = await h.pickAndDo(host, {
        step: '房东出租房屋给外来者',
        more: true,
        match: /^把你家（这里）的一间屋租给外来务工的 /u,
        amount: '100 元',
      });
      if (!offerRent.ok) return { ok: false, step: '初次租房要约', reason: 'rent-offer-failed' };
      const acceptRent = h.runtime.migrantInvoke(visitor, {
        requestId: 'nat-rent-0',
        operation: 'migrant.rent',
        payload: JSON.stringify({
          visitorId: visitor,
          landlordId: host,
          placeId: home,
          monthlyRent: 100,
          floorAreaM2: 12,
        }),
      });
      if (!acceptRent.ok)
        return { ok: false, step: '外来者答应租房', reason: `${acceptRent.error}` };

      // Check early refusal before meeting minimumResidentDays.
      const earlyBrief = h.runtime.migrantInvoke(visitor, {
        requestId: 'nat-brief-early',
        operation: 'migrant.brief',
      });
      const earlyNat = (earlyBrief.data as { naturalization?: { eligible?: boolean } } | undefined)
        ?.naturalization;
      const earlyClaim = h.runtime.migrantInvoke(visitor, {
        requestId: 'nat-claim-early',
        operation: 'naturalization.claim',
        payload: JSON.stringify({}),
      });
      const earlyRefused = earlyNat?.eligible === false && !earlyClaim.ok;
      h.record(
        '未满居住天数时简报提示未达标且拒绝入籍',
        earlyRefused,
        `eligible=${String(earlyNat?.eligible)} error=${earlyClaim.error ?? 'none'}`,
      );
      if (!earlyRefused)
        return { ok: false, step: '未满天数拒绝入籍', reason: 'early-claim-not-refused' };

      // Advance 1 day and test the landlord's rent renewal handle at home.
      advanceUntil(h, h.runtime.state.world.clock.now + DAY_MS);
      const renewOffer = await h.pickAndDo(host, {
        step: '房东在家给外来者续租',
        more: true,
        match: /^给住在这里的外来务工的 .*续租/u,
        amount: '100 元',
      });
      if (!renewOffer.ok) return { ok: false, step: '续租要约', reason: 'renew-offer-failed' };
      const renewAccept = h.runtime.migrantInvoke(visitor, {
        requestId: 'nat-rent-1',
        operation: 'migrant.rent',
        payload: JSON.stringify({
          visitorId: visitor,
          landlordId: host,
          placeId: home,
          monthlyRent: 100,
          floorAreaM2: 12,
        }),
      });
      h.record(
        '外来者答应续租',
        renewAccept.ok,
        renewAccept.ok ? '已续租 1 个月' : `${renewAccept.error}`,
      );
      if (!renewAccept.ok)
        return { ok: false, step: '外来者答应续租', reason: `${renewAccept.error}` };

      // Advance past minimumResidentDays while housing is lawfully paid through.
      const arrivedAt =
        readW3CityProjection(h.runtime.state.world)?.migrants?.[visitor]?.arrivedAt ?? 0;
      advanceUntil(h, arrivedAt + (nat.minimumResidentDays + 1) * DAY_MS);

      const brief = h.runtime.migrantInvoke(visitor, {
        requestId: 'nat-brief-check',
        operation: 'migrant.brief',
      });
      const briefNat = (
        brief.data as { naturalization?: { eligible?: boolean; residentDays?: number } } | undefined
      )?.naturalization;
      const eligible = briefNat?.eligible === true;
      h.record(
        '外来者简报显示满足入籍条件',
        eligible,
        `eligible=${String(eligible)} residentDays=${String(briefNat?.residentDays)}`,
      );
      if (!eligible)
        return { ok: false, step: '外来者简报显示满足入籍条件', reason: JSON.stringify(briefNat) };

      const walletBefore =
        readW3CityProjection(h.runtime.state.world)?.migrants?.[visitor]?.walletBalance ?? 0;
      const moneyBefore = h.moneySupply();
      const claim = h.runtime.migrantInvoke(visitor, {
        requestId: 'nat-claim',
        operation: 'naturalization.claim',
        payload: JSON.stringify({}),
      });
      h.record('外来者申请入籍落户', claim.ok, claim.ok ? '已登记为正式居民' : `${claim.error}`);
      if (!claim.ok) return { ok: false, step: '外来者申请入籍落户', reason: `${claim.error}` };

      const domesticBalance = h.agent(visitor).balance;
      const supplyDelta = h.moneySupply() - moneyBefore;
      const conserved = domesticBalance === walletBefore && supplyDelta === walletBefore;
      h.record(
        '核对入籍钱包转入国内现金与货币总量',
        conserved,
        `钱包=${walletBefore / 100}元 新居民现金=${domesticBalance / 100}元 流通增量=${supplyDelta / 100}元`,
      );
      if (!conserved)
        return { ok: false, step: '核对入籍钱包转入国内现金与货币总量', reason: 'money-mismatch' };

      // The newly naturalized resident can now use normal Gen2 tools.
      const menu = await h.look(visitor, { more: true });
      h.record('新入籍居民使用二代 look 工具', menu.ok, `可见 ${menu.items.length} 项`);
      return menu.ok
        ? { ok: true }
        : { ok: false, step: '新入籍居民使用二代 look 工具', reason: 'g2-look-failed' };
    },
  },
  {
    id: 'housing.self-build-home-for-a-resident-without-a-title',
    domain: '城市生长',
    title:
      '150 人镇：名下无房的居民在简报看到盖房路 → 政务 App 申请宅基地（集体分配、只收少量分配费、镇长在待办里答应、费用进土地基金、货币守恒）→ 政务 App 按默认自建房面积申请建房开发许可、镇长批准 → 外地买料 → 组织 App 开工 → 竣工验收领产权（建材守恒）→ 搬进新家（重放一致）',
    role: '名下无房的居民（建房人）+ 镇长',
    count: 150,
    run: async (h) => {
      const registryBefore = propertyRegistryOf(h.runtime.state.world);
      const titleHolders = new Set(
        Object.values(registryBefore.records)
          .filter((record) => record.rightKind === 'building-title')
          .map((record) => record.holderId),
      );
      const adults = h.adultIds();
      const builder = adults.find((id) => !titleHolders.has(id));
      const mayor = adults.find((id) => id !== builder);
      if (builder === undefined || mayor === undefined)
        return { ok: false, step: '找名下无房的成年居民和镇长', reason: 'no-unhoused-builder' };

      const elected = await electOffice(h, '镇长', mayor);
      h.record('选出镇长负责规划和批地', elected.ok, elected.ok ? mayor : `${elected.reason}`);
      if (!elected.ok) return { ok: false, step: '选出镇长', reason: `${elected.reason}` };

      const briefBeforeFunds = h.runtime.context(builder) as {
        placeMenu?: { lines?: readonly string[] };
      };
      const roadLine = (briefBeforeFunds.placeMenu?.lines ?? []).find(
        (line) =>
          /名下没有自己的房子/u.test(line) &&
          /盖房/u.test(line) &&
          /parcel-grant-west-1/u.test(line),
      );
      h.record(
        '名下无房的居民简报里看得到盖房这条路和要多少钱',
        roadLine !== undefined && /现有现金/u.test(roadLine),
        roadLine?.slice(0, 160) ?? '未在简报看到盖房路',
      );
      if (roadLine === undefined)
        return { ok: false, step: '简报显示盖房路', reason: 'self-build-road-not-in-brief' };

      const funded = await ensureFundsViaGive(h, builder, 18_000_000);
      h.record(
        '筹集自家积蓄、借款或几家合起来的建房资金（真实转账）',
        funded,
        `余额=${h.agent(builder).balance / 100}元`,
      );
      if (!funded) return { ok: false, step: '筹集资金', reason: 'insufficient-town-cash' };

      const landTerms = h.runtime.townDefinition.w3!.landGrant!;
      const westParcel = landTerms.parcels?.find(
        (parcel) => parcel.parcelId === 'parcel-grant-west-1',
      );
      if (westParcel === undefined)
        return { ok: false, step: '找住宅公地', reason: 'no-residential-parcel' };
      const expectedLandPrice = westParcel.floorPrice;
      const landFundBefore = landFundBalance(h.runtime.state.world, landTerms);
      const moneyBeforeGrant = h.moneySupply();
      const builderBeforeGrant = h.agent(builder).balance;

      const appliedLand = await h.pickAndDo(builder, {
        step: '政务 App 申请宅基地 parcel-grant-west-1',
        app: '政务',
        more: true,
        match: /^申请宅基地 parcel-grant-west-1/u,
      });
      if (!appliedLand.ok)
        return { ok: false, step: '申请宅基地', reason: 'land-grant-proposal-failed' };

      const landProposal = Object.values(h.runtime.state.agreements?.agreements ?? {}).find(
        (agreement) =>
          agreement.status === 'open' &&
          agreement.proposerId === builder &&
          agreement.counterpartyId === mayor &&
          agreement.legs.some((leg) => leg.kind === 'act' && leg.operation === 'land.grant'),
      );
      const mayorBrief = h.runtime.context(mayor) as {
        pendingRequests?: { lines?: readonly string[] };
      };
      const mayorSeesLand = (mayorBrief.pendingRequests?.lines ?? []).some(
        (line) =>
          landProposal !== undefined &&
          line.includes(landProposal.id) &&
          /申请宅基地/u.test(line) &&
          /答应/u.test(line),
      );
      h.record(
        '镇长在待办里收到这份宅基地申请（可答应）',
        mayorSeesLand,
        landProposal === undefined
          ? '未生成宅基地约定'
          : `${landProposal.id}：${(mayorBrief.pendingRequests?.lines ?? []).find((line) => line.includes(landProposal.id))?.slice(0, 120) ?? '无'}`,
      );
      if (!mayorSeesLand || landProposal === undefined)
        return {
          ok: false,
          step: '镇长收到宅基地申请',
          reason: 'land-proposal-not-in-mayor-brief',
        };

      const approvedLand = await h.pickAndDo(mayor, {
        step: '镇长在待办里答应宅基地分配',
        more: true,
        match: new RegExp(`^答应 ${landProposal.id}`, 'u'),
      });
      if (!approvedLand.ok)
        return { ok: false, step: '镇长答应宅基地分配', reason: 'land-grant-accept-failed' };

      const registryAfterGrant = propertyRegistryOf(h.runtime.state.world);
      const useRight = Object.values(registryAfterGrant.records).find(
        (record) =>
          record.parcelId === 'parcel-grant-west-1' &&
          record.rightKind === 'use-right' &&
          record.holderId === builder,
      );
      const landFundGain = landFundBalance(h.runtime.state.world, landTerms) - landFundBefore;
      const paidForLand = builderBeforeGrant - h.agent(builder).balance;
      const grantOk =
        useRight !== undefined &&
        landFundGain === expectedLandPrice &&
        paidForLand === expectedLandPrice &&
        h.moneySupply() === moneyBeforeGrant;
      h.record(
        '宅基地分配费全额进土地基金、拿使用权、流通总量守恒',
        grantOk,
        `支付=${paidForLand / 100}元 土地基金+${landFundGain / 100}元 使用权=${useRight?.propertyId ?? '无'}`,
      );
      if (!grantOk)
        return { ok: false, step: '核对批地结果', reason: 'land-grant-invariant-failed' };

      const permitTerms = h.runtime.townDefinition.w3!.permits!;
      const buildArea = permitTerms.defaultFloorAreaSqm ?? 100;
      const applyPermit = await h.pickAndDo(builder, {
        step: `政务 App 申请建房开发许可（不写面积，按默认 ${buildArea}㎡）`,
        app: '政务',
        more: true,
        match: /^申请建房开发许可（地块 parcel-grant-west-1/u,
      });
      const filedPermit = Object.values(
        w3PropertyStateOf(h.runtime.state.world).permits ?? {},
      ).find(
        (permit) => permit.applicantId === builder && permit.parcelId === 'parcel-grant-west-1',
      );
      h.record(
        '不写面积按默认自建房面积申请许可',
        applyPermit.ok && filedPermit?.floorAreaSqm === buildArea,
        `许可面积=${filedPermit?.floorAreaSqm ?? '无'} 默认=${buildArea}`,
      );
      if (!applyPermit.ok || filedPermit?.floorAreaSqm !== buildArea)
        return { ok: false, step: '申请建房许可', reason: 'permit-apply-failed' };

      const builderAppliedBrief = h.runtime.context(builder) as {
        placeMenu?: { lines?: readonly string[] };
      };
      const seesApplied = (builderAppliedBrief.placeMenu?.lines ?? []).some((line) =>
        /开发许可申请 .*已提交/u.test(line),
      );
      h.record('建房人简报显示许可已提交、等镇长批', seesApplied, String(seesApplied));

      const mayorPermitBrief = h.runtime.context(mayor) as {
        pendingRequests?: { lines?: readonly string[] };
      };
      const mayorSeesPermit = (mayorPermitBrief.pendingRequests?.lines ?? []).some(
        (line) => /等你批/u.test(line) && /parcel-grant-west-1/u.test(line),
      );
      h.record(
        '镇长的待办里看到建房许可申请',
        mayorSeesPermit,
        `${mayorPermitBrief.pendingRequests?.lines?.length ?? 0} 条`,
      );
      if (!mayorSeesPermit)
        return { ok: false, step: '镇长看到许可申请', reason: 'permit-not-in-mayor-brief' };

      const treasuryBeforePermit = h.runtime.state.world.treasury ?? 0;
      const decidePermit = await h.pickAndDo(mayor, {
        step: '镇长批准建房开发许可',
        app: '政务',
        more: true,
        match: /^批准开发许可 .*地块 parcel-grant-west-1/u,
      });
      if (!decidePermit.ok)
        return { ok: false, step: '镇长批准许可', reason: 'permit-decide-failed' };
      h.record(
        '住宅新建许可不收费（国库不变）',
        (h.runtime.state.world.treasury ?? 0) === treasuryBeforePermit,
        `国库变化=${(h.runtime.state.world.treasury ?? 0) - treasuryBeforePermit}`,
      );

      const shortMenu = await h.look(builder, { app: '组织', more: true });
      const sawShort = shortMenu.lines.some((line) =>
        /^.{0,12}开工盖房.*建材还不够，还缺/u.test(line),
      );
      const builderBrief = h.runtime.context(builder) as {
        pendingRequests?: { lines?: readonly string[] };
      };
      const sawGranted = (builderBrief.pendingRequests?.lines ?? []).some((line) =>
        /开发许可已批准/u.test(line),
      );
      h.record(
        '批后缺料：组织菜单写明还缺什么、待办提示许可已批',
        sawShort && sawGranted,
        `缺料行=${sawShort} 许可提示=${sawGranted}`,
      );
      if (!(sawShort && sawGranted))
        return { ok: false, step: '批后下一步可见', reason: 'next-step-not-visible' };

      const spec = h.runtime.townDefinition.w2!.builtStock.specs.find(
        (entry) => entry.specId === 'old-brick',
      )!;
      for (const [commodity, perSqm] of Object.entries(spec.materialCosts)) {
        const need = Math.ceil(perSqm * buildArea);
        const have = h.agent(builder).inventory[commodity] ?? 0;
        if (have >= need) continue;
        const buy = await h.pickAndDo(builder, {
          step: `外地买建材 ${commodity}×${need - have}`,
          app: '外地',
          more: true,
          match: new RegExp(`^(?:【[^】]+】)?从外地买 ${commodity}，`, 'u'),
          quantity: String(need - have),
        });
        if (!buy.ok)
          return { ok: false, step: `外地买建材 ${commodity}`, reason: 'buy-material-failed' };
      }

      const invBeforeBuild = { ...h.agent(builder).inventory };
      const started = await h.pickAndDo(builder, {
        step: `组织 App 开工盖房（parcel-grant-west-1 old-brick ${buildArea}㎡，工期 1 天）`,
        app: '组织',
        more: true,
        match: /^开工盖房（地块 parcel-grant-west-1.*规格 old-brick/u,
        quantity: '1',
      });
      if (!started.ok) return { ok: false, step: '开工盖房', reason: 'build-start-failed' };

      const openProcesses = Object.values(
        w3PropertyStateOf(h.runtime.state.world).construction?.open ?? {},
      );
      const proc = openProcesses.find((process) => process.parcelId === 'parcel-grant-west-1');
      if (proc === undefined)
        return { ok: false, step: '核对在建工程', reason: 'missing-open-process' };
      const matDeductedOk = Object.entries(proc.materials).every(
        ([commodity, qty]) =>
          Math.abs(
            (invBeforeBuild[commodity] ?? 0) - (h.agent(builder).inventory[commodity] ?? 0) - qty,
          ) < 1e-6,
      );
      h.record('核对建材从建房人库存扣减', matDeductedOk, `工程=${proc.processId}`);
      if (!matDeductedOk)
        return { ok: false, step: '核对建材扣减', reason: 'material-not-deducted' };

      const buildingBrief = h.runtime.context(builder) as {
        placeMenu?: { lines?: readonly string[] };
      };
      const seesBuilding = (buildingBrief.placeMenu?.lines ?? []).some((line) =>
        /盖房的工程 .*在建/u.test(line),
      );
      h.record('在建时简报显示完工后可验收下一步', seesBuilding, String(seesBuilding));

      advanceUntil(h, proc.at + proc.durationMs + 60_000);
      const completed = await h.pickAndDo(builder, {
        step: '组织 App 竣工验收并领取产权',
        app: '组织',
        more: true,
        match: /^竣工验收并领取产权（地块 parcel-grant-west-1/u,
      });
      if (!completed.ok) return { ok: false, step: '竣工验收', reason: 'build-complete-failed' };

      const ledger = w3PropertyStateOf(h.runtime.state.world).construction?.completed[
        proc.processId
      ];
      const title = Object.values(propertyRegistryOf(h.runtime.state.world).records).find(
        (record) =>
          record.parcelId === 'parcel-grant-west-1' &&
          record.rightKind === 'building-title' &&
          record.holderId === builder,
      );
      const builtLocation = Object.values(h.runtime.state.world.locations).find(
        (location) =>
          location.kind === 'residence' &&
          location.source?.startsWith('built-stock:parcel-grant-west-1:'),
      );
      const conserved =
        ledger !== undefined &&
        Object.entries(ledger.materialInByCommodity).every(
          ([commodity, qty]) =>
            Math.abs(
              (ledger.materialToBuiltByCommodity[commodity] ?? 0) +
                (ledger.wasteByCommodity[commodity] ?? 0) -
                qty,
            ) < 1e-6,
        );
      h.record(
        '核对建材守恒、房产证登记与新住宅落图',
        conserved && title !== undefined && builtLocation !== undefined,
        `产权=${title?.propertyId ?? '无'} 地点=${builtLocation?.locationId ?? '无'}`,
      );
      if (!(conserved && title !== undefined && builtLocation !== undefined))
        return { ok: false, step: '核对竣工结果', reason: 'completion-invariant-failed' };

      const arrived = await h.goAndArrive(builder, builtLocation.locationId);
      h.record(
        '步行前往新建住宅',
        arrived.ok,
        arrived.ok ? builtLocation.locationId : `${arrived.reason}`,
      );
      if (!arrived.ok) return { ok: false, step: '步行前往新建住宅', reason: `${arrived.reason}` };

      const movedIn = await h.pickAndDo(builder, {
        step: '此地菜单搬入新建住宅',
        more: true,
        match: /^搬到这里住（这里有你的房子/u,
      });
      if (!movedIn.ok) return { ok: false, step: '搬入新建住宅', reason: 'move-in-failed' };

      const livesThere = h.agent(builder).residenceLocationId === builtLocation.locationId;
      h.record(
        '确认居民已住进新建住宅',
        livesThere,
        `住址=${h.agent(builder).residenceLocationId}`,
      );
      const replay = h.replayIsExact();
      h.record('重放一致', replay, String(replay));
      return livesThere && replay
        ? { ok: true }
        : {
            ok: false,
            step: '核对住址或重放',
            reason: `livesThere=${livesThere},replay=${replay}`,
          };
    },
  },
  {
    id: 'w3.land-grant-build-and-move-in',
    domain: '城市生长',
    title:
      '选出镇长 → 挂牌批地（资金入土地基金）→ 申请改用途并开发许可（镇长批复、收改用途费入国库）→ 买建材开工盖房 → 竣工领产权（建材守恒）→ 步行搬入新房居住',
    role: '居民（批地建房人）+ 民选镇长',
    run: async (h) => {
      const adults = h.adultIds();
      const builder = adults[0]!;
      const mayor = adults[1]!;

      const elected = await electOffice(h, '镇长', mayor);
      h.record('选出镇长负责规划审批', elected.ok, elected.ok ? mayor : `${elected.reason}`);
      if (!elected.ok)
        return { ok: false, step: '选出镇长负责规划审批', reason: `${elected.reason}` };

      // Gather real funds via Gen2 `give` (45,000 元 land + 50 元 change-of-use fee + building materials).
      const funded = await ensureFundsViaGive(h, builder, 10_000_000);
      h.record(
        '筹集批地与建房资金（真实转账）',
        funded,
        `余额=${h.agent(builder).balance / 100}元`,
      );
      if (!funded)
        return { ok: false, step: '筹集批地与建房资金', reason: 'insufficient-town-cash' };

      const landTerms = h.runtime.townDefinition.w3!.landGrant!;
      const permitTerms = h.runtime.townDefinition.w3!.permits!;
      const landFundBefore = landFundBalance(h.runtime.state.world, landTerms);
      const moneyBeforeGrant = h.moneySupply();
      const builderBeforeGrant = h.agent(builder).balance;

      // 1. Grant public parcel `parcel-grant-centre-1` (listed-floor-price, commercial).
      const grant = await h.pickAndDo(builder, {
        step: '政务 App 挂牌申购公地 parcel-grant-centre-1',
        app: '政务',
        more: true,
        match: /^挂牌申购公地 parcel-grant-centre-1/u,
      });
      if (!grant.ok) return { ok: false, step: '挂牌申购公地', reason: 'land-grant-failed' };

      const landFundGain = landFundBalance(h.runtime.state.world, landTerms) - landFundBefore;
      const paidForLand = builderBeforeGrant - h.agent(builder).balance;
      const grantOk =
        landFundGain === 4_500_000 &&
        paidForLand === 4_500_000 &&
        h.moneySupply() === moneyBeforeGrant;
      h.record(
        '核对批地款全额入土地基金且流通总量守恒',
        grantOk,
        `支付=${paidForLand / 100}元 土地基金+${landFundGain / 100}元`,
      );
      if (!grantOk) return { ok: false, step: '核对批地款', reason: 'land-fund-mismatch' };

      // 2. Apply for change-of-use permit (commercial -> residential, 20 sqm) and have mayor grant it.
      const buildArea = 20;
      const applyPermit = await h.pickAndDo(builder, {
        step: `政务 App 申请变更用途并开发许可（改住宅 ${buildArea}㎡）`,
        app: '政务',
        more: true,
        match: /^申请变更用途并开发许可（地块 parcel-grant-centre-1/u,
        quantity: String(buildArea),
        text: '住宅',
      });
      if (!applyPermit.ok)
        return { ok: false, step: '申请改用途许可', reason: 'permit-apply-failed' };

      // The mayor's brief names the application waiting for their decision (nobody else signs it).
      const mayorBrief = h.runtime.context(mayor) as {
        pendingRequests?: { lines: readonly string[] };
      };
      const mayorSees = (mayorBrief.pendingRequests?.lines ?? []).some((l) => /等你批/u.test(l));
      h.record(
        '镇长的待办里看得到这份许可申请',
        mayorSees,
        `${mayorBrief.pendingRequests?.lines.length ?? 0} 条`,
      );
      if (!mayorSees) return { ok: false, step: '镇长看到许可申请', reason: 'permit-not-in-brief' };

      const treasuryBeforePermit = h.runtime.state.world.treasury ?? 0;
      const builderBeforePermit = h.agent(builder).balance;
      const decidePermit = await h.pickAndDo(mayor, {
        step: '镇长批准开发许可并收取改用途费',
        app: '政务',
        more: true,
        match: /^批准开发许可 .*地块 parcel-grant-centre-1/u,
      });
      if (!decidePermit.ok)
        return { ok: false, step: '镇长批准开发许可', reason: 'permit-decide-failed' };

      const feePaid = builderBeforePermit - h.agent(builder).balance;
      const treasuryGain = (h.runtime.state.world.treasury ?? 0) - treasuryBeforePermit;
      const feeOk =
        feePaid === permitTerms.changeOfUseFee && treasuryGain === permitTerms.changeOfUseFee;
      h.record(
        '核对改用途费（changeOfUseFee）入国库',
        feeOk,
        `实扣=${feePaid / 100}元 国库+${treasuryGain / 100}元 约定=${permitTerms.changeOfUseFee / 100}元`,
      );
      if (!feeOk) return { ok: false, step: '核对改用途费', reason: 'change-of-use-fee-mismatch' };

      // The permit is granted and the builder holds no bricks yet: the 组织 menu still names the next
      // step and what is short, and the brief says the permit stands.
      const shortMenu = await h.look(builder, { app: '组织', more: true });
      const sawShort = shortMenu.lines.some((l) => /^.{0,12}开工盖房.*建材还不够，还缺/u.test(l));
      const builderBrief = h.runtime.context(builder) as {
        pendingRequests?: { lines: readonly string[] };
      };
      const sawGranted = (builderBrief.pendingRequests?.lines ?? []).some((l) =>
        /开发许可已批准/u.test(l),
      );
      h.record(
        '批后缺料：组织菜单写明还缺什么、待办提示许可已批',
        sawShort && sawGranted,
        `缺料行=${sawShort} 许可提示=${sawGranted}`,
      );
      if (!(sawShort && sawGranted))
        return { ok: false, step: '批后下一步可见', reason: 'next-step-not-visible' };

      // 3. Buy required construction materials from the outside market (`外地` App) for `old-brick`.
      const spec = h.runtime.townDefinition.w2!.builtStock.specs.find(
        (s) => s.specId === 'old-brick',
      )!;
      for (const [commodity, perSqm] of Object.entries(spec.materialCosts)) {
        const need = Math.ceil(perSqm * buildArea);
        const have = h.agent(builder).inventory[commodity] ?? 0;
        if (have >= need) continue;
        const buy = await h.pickAndDo(builder, {
          step: `外地买建材 ${commodity}×${need - have}`,
          app: '外地',
          more: true,
          match: new RegExp(`^(?:【[^】]+】)?从外地买 ${commodity}，`, 'u'),
          quantity: String(need - have),
        });
        if (!buy.ok)
          return { ok: false, step: `外地买建材 ${commodity}`, reason: 'buy-material-failed' };
      }

      // 4. Start construction via `组织` App.
      const invBeforeBuild = { ...h.agent(builder).inventory };
      const started = await h.pickAndDo(builder, {
        step: '组织 App 开工盖房（old-brick 60㎡，工期 1 天）',
        app: '组织',
        more: true,
        match: /^开工盖房（地块 parcel-grant-centre-1.*规格 old-brick/u,
        quantity: '1',
      });
      if (!started.ok) return { ok: false, step: '开工盖房', reason: 'build-start-failed' };

      // Verify real materials left inventory.
      const openProcesses = Object.values(
        w3PropertyStateOf(h.runtime.state.world).construction?.open ?? {},
      );
      const proc = openProcesses.find((p) => p.parcelId === 'parcel-grant-centre-1');
      if (proc === undefined)
        return { ok: false, step: '核对在建工程', reason: 'missing-open-process' };
      const matDeductedOk = Object.entries(proc.materials).every(
        ([k, qty]) =>
          Math.abs((invBeforeBuild[k] ?? 0) - (h.agent(builder).inventory[k] ?? 0) - qty) < 1e-6,
      );
      h.record('核对建材从建房人库存扣减', matDeductedOk, `工程=${proc.processId}`);
      if (!matDeductedOk)
        return { ok: false, step: '核对建材扣减', reason: 'material-not-deducted' };

      // 5. Advance past the construction duration and complete via `组织` App.
      advanceUntil(h, proc.at + proc.durationMs + 60_000);
      const completed = await h.pickAndDo(builder, {
        step: '组织 App 竣工验收并领取产权',
        app: '组织',
        more: true,
        match: /^竣工验收并领取产权（地块 parcel-grant-centre-1/u,
      });
      if (!completed.ok) return { ok: false, step: '竣工验收', reason: 'build-complete-failed' };

      const ledger = w3PropertyStateOf(h.runtime.state.world).construction?.completed[
        proc.processId
      ];
      const title = Object.values(propertyRegistryOf(h.runtime.state.world).records).find(
        (r) =>
          r.parcelId === 'parcel-grant-centre-1' &&
          r.rightKind === 'building-title' &&
          r.holderId === builder,
      );
      const builtLocation = Object.values(h.runtime.state.world.locations).find(
        (loc) =>
          loc.kind === 'residence' && loc.source?.startsWith('built-stock:parcel-grant-centre-1:'),
      );
      const conserved =
        ledger !== undefined &&
        Object.entries(ledger.materialInByCommodity).every(
          ([k, qty]) =>
            Math.abs(
              (ledger.materialToBuiltByCommodity[k] ?? 0) + (ledger.wasteByCommodity[k] ?? 0) - qty,
            ) < 1e-6,
        );
      h.record(
        '核对建材守恒、房产证登记与新住宅落图',
        conserved && title !== undefined && builtLocation !== undefined,
        `产权=${title?.propertyId ?? '无'} 地点=${builtLocation?.locationId ?? '无'}`,
      );
      if (!(conserved && title !== undefined && builtLocation !== undefined))
        return { ok: false, step: '核对竣工结果', reason: 'completion-invariant-failed' };

      // 6. Walk to the newly built house and move in via `此地` menu (`world.choose_residence`).
      const arrived = await h.goAndArrive(builder, builtLocation.locationId);
      h.record(
        '步行前往新建住宅',
        arrived.ok,
        arrived.ok ? builtLocation.locationId : `${arrived.reason}`,
      );
      if (!arrived.ok) return { ok: false, step: '步行前往新建住宅', reason: `${arrived.reason}` };

      const movedIn = await h.pickAndDo(builder, {
        step: '此地菜单搬入新建住宅',
        more: true,
        match: /^搬到这里住（这里有你的房子/u,
      });
      if (!movedIn.ok) return { ok: false, step: '搬入新建住宅', reason: 'move-in-failed' };

      const livesThere = h.agent(builder).residenceLocationId === builtLocation.locationId;
      h.record(
        '确认居民已住进新建住宅',
        livesThere,
        `住址=${h.agent(builder).residenceLocationId}`,
      );
      return livesThere
        ? { ok: true }
        : { ok: false, step: '确认居民住址', reason: 'residence-not-updated' };
    },
  },
  {
    id: 'w3.market-commercial-build-survives-day-end-depreciation',
    domain: '城市生长',
    title:
      '老城中心挂牌买商业地（100㎡，市集旁）→ 申请建房许可并获批 → 外地买料 → 组织 App 开工 → 竣工领产权（商用楼层、挂在镇菜市 county-market 下、建材守恒）→ 再往后过两天多跨几次午夜全镇结算与按日折旧读账，不崩、建筑还在、钱守恒、重放一致',
    role: '居民（批地建房人）+ 民选镇长',
    count: 150,
    run: async (h) => {
      const adults = h.adultIds();
      const builder = adults[0]!;
      const mayor = adults[1]!;

      const elected = await electOffice(h, '镇长', mayor);
      h.record('选出镇长负责规划和审批', elected.ok, elected.ok ? mayor : `${elected.reason}`);
      if (!elected.ok) return { ok: false, step: '选出镇长', reason: `${elected.reason}` };

      const funded = await ensureFundsViaGive(h, builder, 22_000_000);
      h.record(
        '筹集买地与建房材料资金（真实转账）',
        funded,
        `余额=${h.agent(builder).balance / 100}元`,
      );
      if (!funded) return { ok: false, step: '筹集资金', reason: 'insufficient-town-cash' };

      const landTerms = h.runtime.townDefinition.w3!.landGrant!;
      const landFundBefore = landFundBalance(h.runtime.state.world, landTerms);
      const moneyBeforeGrant = h.moneySupply();
      const builderBeforeGrant = h.agent(builder).balance;
      const grant = await h.pickAndDo(builder, {
        step: '政务 App 挂牌申购公地 parcel-grant-centre-1（老城中心商业地）',
        app: '政务',
        more: true,
        match: /^挂牌申购公地 parcel-grant-centre-1/u,
      });
      if (!grant.ok) return { ok: false, step: '挂牌申购公地', reason: 'land-grant-failed' };
      const parcel = landTerms.parcels!.find(
        (entry) => entry.parcelId === 'parcel-grant-centre-1',
      )!;
      const landFundGain = landFundBalance(h.runtime.state.world, landTerms) - landFundBefore;
      const paidForLand = builderBeforeGrant - h.agent(builder).balance;
      const grantOk =
        landFundGain === parcel.floorPrice &&
        paidForLand === parcel.floorPrice &&
        h.moneySupply() === moneyBeforeGrant;
      h.record(
        '核对商业地价款全额进土地基金且流通总量守恒',
        grantOk,
        `支付=${paidForLand / 100}元 土地基金+${landFundGain / 100}元`,
      );
      if (!grantOk) return { ok: false, step: '核对批地款', reason: 'land-fund-mismatch' };

      const permitTerms = h.runtime.townDefinition.w3!.permits!;
      const buildArea = permitTerms.defaultFloorAreaSqm ?? 100;
      const applyPermit = await h.pickAndDo(builder, {
        step: `政务 App 申请建房开发许可（老城中心默认 ${buildArea}㎡ 商业）`,
        app: '政务',
        more: true,
        match: /^申请建房开发许可（地块 parcel-grant-centre-1/u,
      });
      const filedPermit = Object.values(
        w3PropertyStateOf(h.runtime.state.world).permits ?? {},
      ).find(
        (permit) => permit.applicantId === builder && permit.parcelId === 'parcel-grant-centre-1',
      );
      h.record(
        '按默认面积申请商业建房许可',
        applyPermit.ok &&
          filedPermit?.floorAreaSqm === buildArea &&
          filedPermit?.use === 'commercial',
        `许可面积=${filedPermit?.floorAreaSqm ?? '无'} 用途=${filedPermit?.use ?? '无'}`,
      );
      if (!applyPermit.ok || filedPermit?.use !== 'commercial')
        return { ok: false, step: '申请建房许可', reason: 'permit-apply-failed' };

      const decidePermit = await h.pickAndDo(mayor, {
        step: '镇长批准商业建房开发许可',
        app: '政务',
        more: true,
        match: /^批准开发许可 .*地块 parcel-grant-centre-1/u,
      });
      if (!decidePermit.ok)
        return { ok: false, step: '镇长批准许可', reason: 'permit-decide-failed' };

      const spec = h.runtime.townDefinition.w2!.builtStock.specs.find(
        (entry) => entry.specId === 'old-brick',
      )!;
      for (const [commodity, perSqm] of Object.entries(spec.materialCosts)) {
        const need = Math.ceil(perSqm * buildArea);
        const have = h.agent(builder).inventory[commodity] ?? 0;
        if (have >= need) continue;
        const buy = await h.pickAndDo(builder, {
          step: `外地买建材 ${commodity}×${need - have}`,
          app: '外地',
          more: true,
          match: new RegExp(`^(?:【[^】]+】)?从外地买 ${commodity}，`, 'u'),
          quantity: String(need - have),
        });
        if (!buy.ok)
          return { ok: false, step: `外地买建材 ${commodity}`, reason: 'buy-material-failed' };
      }

      const invBeforeBuild = { ...h.agent(builder).inventory };
      const started = await h.pickAndDo(builder, {
        step: `组织 App 开工盖房（parcel-grant-centre-1 商业 ${buildArea}㎡，工期 1 天）`,
        app: '组织',
        more: true,
        match: /^开工盖房（地块 parcel-grant-centre-1.*规格 old-brick/u,
        quantity: '1',
      });
      if (!started.ok) return { ok: false, step: '开工盖房', reason: 'build-start-failed' };

      const proc = Object.values(
        w3PropertyStateOf(h.runtime.state.world).construction?.open ?? {},
      ).find((entry) => entry.parcelId === 'parcel-grant-centre-1');
      if (proc === undefined)
        return { ok: false, step: '核对在建工程', reason: 'missing-open-process' };
      const matDeductedOk = Object.entries(proc.materials).every(
        ([commodity, qty]) =>
          Math.abs(
            (invBeforeBuild[commodity] ?? 0) - (h.agent(builder).inventory[commodity] ?? 0) - qty,
          ) < 1e-6,
      );
      h.record('核对建材从建房人库存扣减', matDeductedOk, `工程=${proc.processId}`);
      if (!matDeductedOk)
        return { ok: false, step: '核对建材扣减', reason: 'material-not-deducted' };

      advanceUntil(h, proc.at + proc.durationMs + 60_000);
      const completed = await h.pickAndDo(builder, {
        step: '组织 App 竣工验收并领取产权',
        app: '组织',
        more: true,
        match: /^竣工验收并领取产权（地块 parcel-grant-centre-1/u,
      });
      if (!completed.ok) return { ok: false, step: '竣工验收', reason: 'build-complete-failed' };

      const ledger = w3PropertyStateOf(h.runtime.state.world).construction?.completed[
        proc.processId
      ];
      const title = Object.values(propertyRegistryOf(h.runtime.state.world).records).find(
        (record) =>
          record.parcelId === 'parcel-grant-centre-1' &&
          record.rightKind === 'building-title' &&
          record.holderId === builder,
      );
      const builtLocation = Object.values(h.runtime.state.world.locations).find(
        (location) =>
          location.kind === 'production' &&
          location.source?.startsWith('built-stock:parcel-grant-centre-1:'),
      );
      const building = builtStockLedgerOf(h.runtime.state.world)?.buildings[proc.buildingId];
      const conserved =
        ledger !== undefined &&
        Object.entries(ledger.materialInByCommodity).every(
          ([commodity, qty]) =>
            Math.abs(
              (ledger.materialToBuiltByCommodity[commodity] ?? 0) +
                (ledger.wasteByCommodity[commodity] ?? 0) -
                qty,
            ) < 1e-6,
        );
      const linkedToMarket = (locationId: string) =>
        h.runtime.state.world.locations[locationId]?.connections?.some(
          (connection) => connection.targetLocationId === 'county-market',
        ) === true;
      const commercialUnderMarket =
        building !== undefined &&
        building.floors.length > 0 &&
        building.floors.every((floor) => floor.use === 'commercial') &&
        builtLocation !== undefined &&
        linkedToMarket(builtLocation.locationId);
      h.record(
        '核对建材守恒、商用楼层、房产证、新建筑挂在镇菜市下',
        conserved && title !== undefined && commercialUnderMarket,
        `产权=${title?.propertyId ?? '无'} 地点=${builtLocation?.locationId ?? '无'} 连市集=${builtLocation === undefined ? false : linkedToMarket(builtLocation.locationId)} 楼层用途=${building?.floors.map((floor) => floor.use).join(',') ?? '无'}`,
      );
      if (!(conserved && title !== undefined && commercialUnderMarket))
        return { ok: false, step: '核对竣工结果', reason: 'completion-invariant-failed' };

      const completedAt = h.runtime.state.world.clock.now;
      const moneyBeforeWait = h.moneySupply();
      advanceUntil(h, completedAt + 2 * DAY_MS + 3_600_000);
      const afterWait = builtStockLedgerOf(h.runtime.state.world);
      const buildingAfter = afterWait?.buildings[proc.buildingId];
      const sameLocation = linkedToMarket(builtLocation.locationId);
      const alive =
        buildingAfter !== undefined &&
        buildingAfter.state.conditionUnits > 0 &&
        buildingAfter.state.conditionUnits <= 1_000_000 &&
        sameLocation;
      h.record(
        '过两个午夜（多次全镇结算与按日折旧读账）后建筑仍在、地点仍在市集下、不崩',
        alive,
        `条件=${buildingAfter?.state.conditionUnits ?? '无'} 已结算到=${buildingAfter?.state.settledAt ?? '无'}`,
      );
      const composition = createEconomicCompositionPayload({
        projection: h.runtime.state.world,
        recordedAt: h.runtime.state.world.clock.now,
      }).composition;
      const domesticMoney =
        composition.agents +
        composition.enterprises +
        composition.treasury +
        composition.bank +
        (composition.collectives ?? 0) +
        (composition.estates ?? 0) +
        (composition.publicServices ?? 0);
      const bop = balanceOfPaymentsOfTown(h.dir);
      const moneyConserved =
        domesticMoney === h.moneySupply() &&
        bop.reconciliation.reconciled &&
        bop.reconciliation.residual === 0 &&
        bop.unclassified.count === 0;
      h.record(
        '等待两天多期间钱账守恒（国内账户合计等于货币总量、国际收支无残差、无未分类流水）',
        moneyConserved,
        `等待前=${moneyBeforeWait / 100}元 等待后=${h.moneySupply() / 100}元 账面=${domesticMoney / 100}元 残差=${bop.reconciliation.residual} 未分类=${bop.unclassified.count}`,
      );
      if (!alive || !moneyConserved)
        return {
          ok: false,
          step: '核对跨午夜后的建筑与货币',
          reason: 'post-depreciation-mismatch',
        };

      const replay = h.replayIsExact();
      h.record('重放一致', replay, String(replay));
      return replay ? { ok: true } : { ok: false, step: '重放一致', reason: 'replay-mismatch' };
    },
  },
  {
    id: 'w3.insolvency-and-auction-stepdown',
    domain: '金融制度',
    title:
      '企业破产申请 → 民选法官受理并指派管理人 → 债权人分层申报（工资优先于普通）→ 确认并表决清算 → 挂司法拍卖 → 时间推进触发自动降价（lowerJudicialAuction）→ 买家按降价后现价拍下 → 按优先顺位分配结案且钱物守恒',
    role: '企业主 + 民选法官 + 破产管理人 + 两名不同顺位债权人 + 司法拍卖买家',
    customizeDefinition: (def) => ({
      ...def,
      w3: {
        ...def.w3!,
        custody: {
          ...def.w3!.custody!,
          minimumListingWindowMs: 12 * 3_600_000,
        },
        insolvency: {
          ...def.w3!.insolvency!,
          claimFilingDays: 1,
          votingDays: 1,
        },
      },
    }),
    run: async (h) => {
      const firm = Object.values(h.runtime.state.world.enterprises)
        .filter((e) => e.status === 'active' && Object.values(e.inventory).some((q) => q > 0))
        .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))[0];
      if (firm === undefined)
        return { ok: false, step: '查找有存货的企业', reason: 'no-firm-with-stock' };

      const owner = firm.ownerAgentId;
      const others = h.adultIds().filter((id) => id !== owner);
      const judge = others[0]!;
      const admin = others[1]!;
      const wageCreditor = others[2]!;
      const ordinaryCreditor = others[3]!;
      const buyer = others[4]!;

      const elected = await electOffice(h, '法官', judge);
      h.record('选出法官受理破产案', elected.ok, elected.ok ? judge : `${elected.reason}`);
      if (!elected.ok) return { ok: false, step: '选出法官', reason: `${elected.reason}` };

      const firmCashBefore = h.enterprise(firm.enterpriseId).balance;

      const filed = await h.pickAndDo(owner, {
        step: `企业主为「${firm.name}」提起破产清算申请`,
        app: '政务',
        more: true,
        match: new RegExp(`^为名下企业「${firm.name}」申请破产清算`, 'u'),
      });
      if (!filed.ok) return { ok: false, step: '提起破产申请', reason: 'file-failed' };

      const caseEntry = Object.values(
        readW3InstitutionState(h.runtime.state.world)?.insolvency ?? {},
      ).find((c) => c.record.debtorId === firm.enterpriseId);
      if (caseEntry === undefined)
        return { ok: false, step: '查验立案记录', reason: 'case-missing' };
      const caseId = caseEntry.record.caseId;

      const accepted = await h.pickAndDo(judge, {
        step: '法官受理破产案并指派管理人',
        app: '政务',
        more: true,
        match: new RegExp(`^法官受理破产案 ${caseId}`, 'u'),
        to: admin,
      });
      if (!accepted.ok) return { ok: false, step: '法官受理破产案', reason: 'accept-failed' };

      const afterAccept = readW3InstitutionState(h.runtime.state.world)!.insolvency![caseId]!;
      const custodyId = afterAccept.custodyId!;
      const custodyBalAfterAccept = partyBalance(h.runtime.state.world, custodyId);
      const cashMovedOk =
        custodyBalAfterAccept === firmCashBefore && h.enterprise(firm.enterpriseId).balance === 0;
      h.record(
        '企业账面现金移入司法托管账户',
        cashMovedOk,
        `托管=${custodyBalAfterAccept / 100}元 原企业余额=${h.enterprise(firm.enterpriseId).balance / 100}元`,
      );
      if (!cashMovedOk)
        return { ok: false, step: '企业现金移入托管', reason: 'custody-transfer-mismatch' };

      const estatePlusAuction = custodyBalAfterAccept + 18_000;
      const wageClaimYuan = Math.max(100, Math.floor((estatePlusAuction * 0.7) / 100));
      const ordinaryClaimYuan = Math.max(100, Math.floor((estatePlusAuction * 0.8) / 100));

      const cWage = await h.pickAndDo(wageCreditor, {
        step: `优先工资债权人申报 ${wageClaimYuan} 元`,
        app: '政务',
        more: true,
        match: new RegExp(`^向破产案 ${caseId}.*申报优先工资债权`, 'u'),
        amount: `${wageClaimYuan} 元`,
        text: `wages:${firm.enterpriseId}`,
      });
      if (!cWage.ok) return { ok: false, step: '申报优先工资债权', reason: 'wage-claim-failed' };

      const cOrd = await h.pickAndDo(ordinaryCreditor, {
        step: `普通债权人申报 ${ordinaryClaimYuan} 元`,
        app: '政务',
        more: true,
        match: new RegExp(`^向破产案 ${caseId}.*申报普通债权`, 'u'),
        amount: `${ordinaryClaimYuan} 元`,
        text: `invoice:${firm.enterpriseId}`,
      });
      if (!cOrd.ok) return { ok: false, step: '申报普通债权', reason: 'ordinary-claim-failed' };

      for (let i = 0; i < 2; i += 1) {
        const admit = await h.pickAndDo(admin, {
          step: `破产管理人确认第 ${i + 1} 笔债权`,
          app: '政务',
          more: true,
          match: /^破产管理人确认债权 /u,
        });
        if (!admit.ok) return { ok: false, step: '管理人确认债权', reason: 'admit-failed' };
      }

      advanceUntil(h, afterAccept.claimsCloseAt! + 60_000);
      const plan = await h.pickAndDo(admin, {
        step: '破产管理人提交清算方案',
        app: '政务',
        more: true,
        match: new RegExp(`^破产管理人提交清算方案交债权人表决（案 ${caseId}`, 'u'),
      });
      if (!plan.ok) return { ok: false, step: '提交清算方案', reason: 'plan-failed' };

      for (const voter of [wageCreditor, ordinaryCreditor]) {
        const vote = await h.pickAndDo(voter, {
          step: `${voter} 表决赞成清算方案`,
          app: '政务',
          more: true,
          match: new RegExp(`^破产方案表决（案 ${caseId}.*投赞成票`, 'u'),
        });
        if (!vote.ok) return { ok: false, step: '债权人投票', reason: 'vote-failed' };
      }

      const votingEndsAt = readW3InstitutionState(h.runtime.state.world)!.insolvency![caseId]!
        .votingClosesAt!;
      advanceUntil(h, votingEndsAt + 60_000);
      if (
        readW3InstitutionState(h.runtime.state.world)!.insolvency![caseId]!.record.status ===
        'claims-open'
      ) {
        const tallied = await h.pickAndDo(admin, {
          step: '破产方案计票',
          app: '政务',
          more: true,
          match: new RegExp(`^破产方案投票截止：计票.*（案 ${caseId}）`, 'u'),
        });
        if (!tallied.ok) return { ok: false, step: '方案计票', reason: 'tally-failed' };
      }

      const liq = await h.pickAndDo(admin, {
        step: '挂拍破产存货进入司法拍卖（起拍 200 元）',
        app: '政务',
        more: true,
        match: new RegExp(`^司法拍卖挂拍破产存货（案 ${caseId}`, 'u'),
        amount: '200 元',
      });
      if (!liq.ok) return { ok: false, step: '挂拍破产存货', reason: 'liquidate-failed' };

      const auctionId = readW3InstitutionState(h.runtime.state.world)!.insolvency![caseId]!
        .auctionIds[0]!;
      const initialAuction = readW3InstitutionState(h.runtime.state.world)!.auctions![auctionId]!;
      const initialAsk = initialAuction.reading.askPrice;

      advanceUntil(
        h,
        initialAuction.reading.listedAt + initialAuction.terms.listingWindowMs + 60_000,
      );
      const loweredAuction = readW3InstitutionState(h.runtime.state.world)!.auctions![auctionId]!;
      const steppedDown =
        loweredAuction.reading.status === 'lowered' &&
        loweredAuction.reading.askPrice === Math.floor((initialAsk * 9_000) / 10_000);
      h.record(
        '司法拍卖窗口期满自动降价（lowerJudicialAuction）',
        steppedDown,
        `起拍=${initialAsk / 100}元 → 降价后=${loweredAuction.reading.askPrice / 100}元 status=${loweredAuction.reading.status}`,
      );
      if (!steppedDown)
        return { ok: false, step: '司法拍卖自动降价', reason: 'auction-not-lowered' };

      await ensureFundsViaGive(h, buyer, loweredAuction.reading.askPrice + 5_000);
      const moneyBeforeBuy = h.moneySupply();
      const buyerCashBefore = h.agent(buyer).balance;
      const bought = await h.pickAndDo(buyer, {
        step: '市集 App 按降价后现价拍下司法拍卖品',
        app: '市集',
        more: true,
        match: new RegExp(`^司法拍卖拍下 .*${auctionId}.*已降价至`, 'u'),
      });
      if (!bought.ok) return { ok: false, step: '拍下司法拍卖品', reason: 'auction-buy-failed' };
      const buyerPaid = buyerCashBefore - h.agent(buyer).balance;
      const saleOk =
        buyerPaid === loweredAuction.reading.askPrice && h.moneySupply() === moneyBeforeBuy;
      h.record('核对司法拍卖成交价款入托管', saleOk, `买家实付=${buyerPaid / 100}元`);
      if (!saleOk) return { ok: false, step: '核对司法拍卖价款', reason: 'auction-price-mismatch' };

      const moneyBeforeDist = h.moneySupply();
      const wageBefore = h.agent(wageCreditor).balance;
      const ordBefore = h.agent(ordinaryCreditor).balance;
      const estateBeforeDist = partyBalance(h.runtime.state.world, custodyId);

      const dist = await h.pickAndDo(admin, {
        step: '破产管理人按优先顺位分配并结案',
        app: '政务',
        more: true,
        match: new RegExp(`^按优先顺位分配破产财产并结案（案 ${caseId}`, 'u'),
      });
      if (!dist.ok) return { ok: false, step: '破产分配结案', reason: 'distribute-failed' };

      const wageGot = h.agent(wageCreditor).balance - wageBefore;
      const ordGot = h.agent(ordinaryCreditor).balance - ordBefore;
      const closedCase = readW3InstitutionState(h.runtime.state.world)!.insolvency![caseId]!;
      const custodyAfter = partyBalance(h.runtime.state.world, custodyId);
      const waterfallOk =
        closedCase.record.status === 'closed' &&
        custodyAfter === 0 &&
        wageGot === wageClaimYuan * 100 &&
        ordGot === estateBeforeDist - wageGot &&
        ordGot > 0 &&
        ordGot < ordinaryClaimYuan * 100 &&
        h.moneySupply() === moneyBeforeDist;
      h.record(
        '核对破产受偿顺位（工资全额优先、普通受偿余额）与货币守恒',
        waterfallOk,
        `破产财产=${estateBeforeDist / 100}元 工资受偿=${wageGot / 100}元 普通受偿=${ordGot / 100}元 托管余=${custodyAfter / 100}元`,
      );
      return waterfallOk
        ? { ok: true }
        : { ok: false, step: '核对破产分配与守恒', reason: 'waterfall-or-conservation-mismatch' };
    },
  },
  {
    id: 'w3.public-debt-and-coupon-service',
    domain: '金融制度',
    title:
      '民选镇长提议发行公债 → 镇民投票通过并结票 → 镇长发债 → 居民在「银行」认购 → 定时付息（advanceDebtServiceCadence）→ 债券转让过户（claim.assign）→ 到期还本付息自动转入受让人且账目守恒',
    role: '民选镇长 + 投票镇民 + 公债认购人 + 债券受让人',
    customizeDefinition: (def) => ({
      ...def,
      w3: {
        ...def.w3!,
        higherLaw: {
          ...def.w3!.higherLaw!,
          bounds: { ...def.w3!.higherLaw!.bounds!, minimumNoticeDays: 1 },
        },
        constitution: {
          ...def.w3!.constitution!,
          minimumNoticeDays: 1,
          ...(def.w3!.constitution!.openingComponents === undefined
            ? {}
            : {
                openingComponents: def.w3!.constitution!.openingComponents.map((comp) =>
                  comp.kind === 'procedure' ? { ...comp, publicNoticeDays: 1 } : comp,
                ),
              }),
        },
        publicDebt: {
          ...def.w3!.publicDebt!,
          couponPeriodDays: 1,
        },
      },
    }),
    run: async (h) => {
      const adults = h.adultIds();
      const mayor = adults[0]!;
      // Pick an investor with no opening obligations or firm rent due during the 2-day bond term.
      const openingDebtors = new Set(
        Object.values(h.runtime.state.agreements?.obligations ?? {}).map((o) => o.debtorId),
      );
      const investor =
        adults.find((id) => id !== mayor && !openingDebtors.has(id) && h.agent(id).job === null) ??
        adults.find((id) => id !== mayor && !openingDebtors.has(id)) ??
        adults[1]!;
      const assignee = adults.find((id) => id !== mayor && id !== investor)!;

      const elected = await electOffice(h, '镇长', mayor);
      h.record('选出镇长', elected.ok, elected.ok ? mayor : `${elected.reason}`);
      if (!elected.ok) return { ok: false, step: '选出镇长', reason: `${elected.reason}` };

      const proposed = await h.pickAndDo(mayor, {
        step: '镇长在政务 App 提议发行公债（300 元，2 天，年息 12%）',
        app: '政务',
        more: true,
        match: /^提议发行镇公债/u,
        amount: '300 元',
        quantity: '2',
        text: '1200',
      });
      if (!proposed.ok) return { ok: false, step: '提议发行公债', reason: 'debt-propose-failed' };

      const cState = readW3InstitutionState(h.runtime.state.world)?.constitution;
      const measure = Object.values(cState?.measures ?? {}).find(
        (m) => m.kind === 'debt-resolution',
      );
      if (measure === undefined)
        return { ok: false, step: '查验公债决议', reason: 'measure-missing' };

      for (const voter of adults.slice(0, 8)) {
        const voted = await h.pickAndDo(voter, {
          step: `${voter} 对公债决议投赞成票`,
          app: '政务',
          more: true,
          match: new RegExp(`^对公债决议.*投赞成票（${measure.measureId}）`, 'u'),
        });
        if (!voted.ok) return { ok: false, step: '公债决议投票', reason: 'const-vote-failed' };
      }

      advanceUntil(h, measure.proposedAt + measure.publicNoticeDays * DAY_MS + 60_000);
      const decided = await h.pickAndDo(mayor, {
        step: '公债决议公示期满结票通过',
        app: '政务',
        more: true,
        match: new RegExp(`^公债决议.*公示期满：结票决定是否通过（${measure.measureId}）`, 'u'),
      });
      if (!decided.ok) return { ok: false, step: '公债决议结票', reason: 'const-decide-failed' };

      await electOffice(h, '镇长', mayor);
      const issued = await h.pickAndDo(mayor, {
        step: '镇长依决议正式发行公债',
        app: '政务',
        more: true,
        match: new RegExp(`^依已通过公债决议 ${measure.measureId} 正式发行公债`, 'u'),
      });
      if (!issued.ok) return { ok: false, step: '正式发行公债', reason: 'debt-issue-failed' };

      const issue = Object.values(
        readW3InstitutionState(h.runtime.state.world)?.publicDebt?.issues ?? {},
      )[0];
      if (issue === undefined)
        return { ok: false, step: '查验已发行公债', reason: 'issue-missing' };
      const issuanceId = issue.issuance.issuanceId;

      await ensureFundsViaGive(h, investor, 60_000);
      const moneyBeforeSub = h.moneySupply();
      const invBeforeSub = h.agent(investor).balance;
      const treasuryBeforeSub = h.runtime.state.world.treasury ?? 0;

      const sub = await h.pickAndDo(investor, {
        step: '银行 App 认购镇公债 300 元',
        app: '银行',
        more: true,
        match: new RegExp(`^认购镇公债 ${issuanceId}`, 'u'),
        amount: '300 元',
      });
      if (!sub.ok) return { ok: false, step: '认购镇公债', reason: 'debt-subscribe-failed' };

      const subOk =
        invBeforeSub - h.agent(investor).balance === 30_000 &&
        (h.runtime.state.world.treasury ?? 0) - treasuryBeforeSub === 30_000 &&
        h.moneySupply() === moneyBeforeSub;
      h.record(
        '核对认购资金入国库且流通总量守恒',
        subOk,
        `认购扣款=${(invBeforeSub - h.agent(investor).balance) / 100}元 国库+${((h.runtime.state.world.treasury ?? 0) - treasuryBeforeSub) / 100}元`,
      );
      if (!subOk) return { ok: false, step: '核对认购入账', reason: 'subscribe-mismatch' };

      const paymentEvents = (): readonly {
        readonly issuanceId?: string;
        readonly holderId: string;
        readonly coupon: number;
        readonly principal: number;
        readonly index?: number;
        readonly by?: string;
        readonly transaction?: {
          readonly entries: readonly {
            readonly account: { readonly sector: string; readonly accountId: string };
            readonly amount: number;
          }[];
        };
      }[] =>
        h.runtime.journal.commits
          .flatMap((c) => c.worldEvents ?? [])
          .filter((e) => e.type === 'PublicDebtPaymentMade')
          .map(
            (e) =>
              e.payload as {
                readonly issuanceId?: string;
                readonly holderId: string;
                readonly coupon: number;
                readonly principal: number;
                readonly index?: number;
                readonly by?: string;
                readonly transaction?: {
                  readonly entries: readonly {
                    readonly account: { readonly sector: string; readonly accountId: string };
                    readonly amount: number;
                  }[];
                };
              },
          )
          .filter((p) => p.issuanceId === issuanceId);

      const isBalancedTreasuryPay = (
        ev: ReturnType<typeof paymentEvents>[number] | undefined,
        expectedHolder: string,
      ): boolean => {
        if (ev === undefined || ev.transaction === undefined) return false;
        const total = ev.coupon + ev.principal;
        const sum = ev.transaction.entries.reduce((s, e) => s + e.amount, 0);
        const debit = ev.transaction.entries.find(
          (e) => e.account.sector === 'treasury' && e.amount === -total,
        );
        const credit = ev.transaction.entries.find(
          (e) =>
            e.account.sector === 'agent' &&
            e.account.accountId === `agent:${expectedHolder}` &&
            e.amount === total,
        );
        return sum === 0 && debit !== undefined && credit !== undefined;
      };

      // Step across coupon 1 and verify committed PublicDebtPaymentMade pays the subscriber.
      const due1 = issue.issuance.issuedAt + DAY_MS;
      advanceUntil(h, due1 + 60_000);
      const c1Event = paymentEvents().find((p) => p.index === 0);
      const c1Ok =
        c1Event !== undefined &&
        c1Event.holderId === investor &&
        c1Event.coupon > 0 &&
        c1Event.principal === 0 &&
        c1Event.by === 'treasury' &&
        isBalancedTreasuryPay(c1Event, investor);
      h.record(
        '核对第 1 期定时付息自动到账（国库复式出账 = 持有人实收）',
        c1Ok,
        c1Event === undefined
          ? '未生成付息事件'
          : `收款人=${c1Event.holderId} 利息=${c1Event.coupon / 100}元 本金=${c1Event.principal / 100}元`,
      );
      if (!c1Ok) return { ok: false, step: '核对第 1 期定时付息', reason: 'coupon1-mismatch' };

      // Transfer the bond claim to assignee via `银行` App (`claim.assign` + `agreements-v1`).
      const bondClaim = Object.values(
        readW3InstitutionState(h.runtime.state.world)?.claims?.entries ?? {},
      ).find((cl) => cl.kind === 'bond' && cl.holderId === investor);
      if (bondClaim === undefined)
        return { ok: false, step: '查找可转让债券登记', reason: 'bond-claim-missing' };
      await ensureFundsViaGive(h, assignee, 35_000);
      const invBeforeAssign = h.agent(investor).balance;
      const assBeforeAssign = h.agent(assignee).balance;
      const supplyBeforeAssign = h.moneySupply();

      const proposedAssign = await h.pickAndDo(investor, {
        step: '银行 App 发起债券转让（290 元）',
        app: '银行',
        more: true,
        match: new RegExp(`^转让已登记债权 ${bondClaim.claimId}`, 'u'),
        to: assignee,
        amount: '290 元',
      });
      const assignRef = (
        proposedAssign.outcome?.parsed?.data as { readonly agreement?: string } | undefined
      )?.agreement;
      if (!proposedAssign.ok || assignRef === undefined)
        return { ok: false, step: '发起债券转让', reason: 'claim-assign-propose-failed' };

      const waitingView = await h.look(assignee);
      const seenPending = waitingView.raw.includes(assignRef);
      const acceptedAssign = await h.g2(assignee, 'respond', {
        ref: assignRef,
        answer: 'accept',
      });
      h.record(
        '受让人在待回应列表看到并答应债券转让（付款过户）',
        seenPending && acceptedAssign.ok,
        acceptedAssign.ok ? assignRef : (acceptedAssign.error ?? acceptedAssign.raw),
      );
      if (!(seenPending && acceptedAssign.ok))
        return { ok: false, step: '受让人接受债券转让', reason: 'claim-assign-accept-failed' };

      const transferredHolder = readW3InstitutionState(h.runtime.state.world)?.claims?.entries[
        bondClaim.claimId
      ]?.holderId;
      const assignOk =
        transferredHolder === assignee &&
        h.agent(investor).balance - invBeforeAssign === 29_000 &&
        assBeforeAssign - h.agent(assignee).balance === 29_000 &&
        h.moneySupply() === supplyBeforeAssign;
      h.record(
        '核对债券过户与 290 元交割守恒',
        assignOk,
        `现持有人=${transferredHolder ?? '无'} 转让收款=${(h.agent(investor).balance - invBeforeAssign) / 100}元`,
      );
      if (!assignOk)
        return { ok: false, step: '核对债券过户交割', reason: 'claim-assign-mismatch' };

      // Advance past maturity: coupon 2 + 300 元 principal must automatically pay `assignee`.
      const due2 = issue.issuance.issuedAt + issue.issuance.termDays * DAY_MS;
      advanceUntil(h, due2 + 60_000);

      const finalIssue = readW3InstitutionState(h.runtime.state.world)!.publicDebt!.issues[
        issuanceId
      ]!;
      const matEvent = paymentEvents().find((p) => p.index === 1);
      const serviceOk =
        finalIssue.retired === true &&
        finalIssue.paidCount === 2 &&
        matEvent !== undefined &&
        matEvent.holderId === assignee &&
        matEvent.principal === 30_000 &&
        matEvent.coupon > 0 &&
        isBalancedTreasuryPay(matEvent, assignee);
      h.record(
        '核对到期还本付息自动转入新持有人（受让人）且国库复式守恒',
        serviceOk,
        `retired=${String(finalIssue.retired)} paidCount=${finalIssue.paidCount} 到期收款人=${matEvent?.holderId ?? '无'} 本金=${(matEvent?.principal ?? 0) / 100}元 利息=${(matEvent?.coupon ?? 0) / 100}元`,
      );
      return serviceOk
        ? { ok: true }
        : { ok: false, step: '核对公债到期还本付息', reason: 'debt-service-mismatch' };
    },
  },
  {
    id: 'w3.partnership-form-distribute-dissolve',
    domain: '商业制度',
    title:
      '企业主在「组织」发起转合伙（60/40 分成 + 对方出资 200 元）→ 合伙人答应成立 → 按股分红 100 元 → 双方同意解散并按股结清剩余资金且货币守恒',
    role: '企业主 + 合伙人',
    run: async (h) => {
      const firm = Object.values(h.runtime.state.world.enterprises)
        .filter((e) => e.status === 'active' && e.balance >= 20_000)
        .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))[0];
      if (firm === undefined) return { ok: false, step: '查找活跃企业', reason: 'no-active-firm' };

      const owner = firm.ownerAgentId;
      const partner = h.adultIds().find((id) => id !== owner);
      if (partner === undefined) return { ok: false, step: '查找合伙人', reason: 'no-partner' };

      await ensureFundsViaGive(h, partner, 25_000);
      const firmBal0 = h.enterprise(firm.enterpriseId).balance;
      const partnerBal0 = h.agent(partner).balance;
      const supply0 = h.moneySupply();

      const proposedForm = await h.pickAndDo(owner, {
        step: `组织 App 发起「${firm.name}」转为合伙企业（60%/40%，对方出资 200 元）`,
        app: '组织',
        more: true,
        match: new RegExp(`^将名下企业「${firm.name}」转为合伙企业`, 'u'),
        to: partner,
        amount: '200 元',
        text: '6000',
      });
      const formRef = (
        proposedForm.outcome?.parsed?.data as { readonly agreement?: string } | undefined
      )?.agreement;
      if (!proposedForm.ok || formRef === undefined)
        return { ok: false, step: '发起合伙协议', reason: 'partnership-form-propose-failed' };

      const partnerLook = await h.look(partner);
      const formAccept = await h.g2(partner, 'respond', { ref: formRef, answer: 'accept' });
      h.record(
        '合伙人在待回应中答应合伙并缴付 200 元出资',
        partnerLook.raw.includes(formRef) && formAccept.ok,
        formAccept.ok ? formRef : (formAccept.error ?? formAccept.raw),
      );
      if (!(partnerLook.raw.includes(formRef) && formAccept.ok))
        return { ok: false, step: '合伙人答应成立', reason: 'partnership-form-accept-failed' };

      const pEntry = Object.entries(
        partnershipProjectionOf(h.runtime.state.world)?.partnerships ?? {},
      ).find(([, p]) => p.enterpriseId === firm.enterpriseId && p.dissolvedAt === undefined);
      const formOk =
        pEntry !== undefined &&
        h.enterprise(firm.enterpriseId).balance - firmBal0 === 20_000 &&
        partnerBal0 - h.agent(partner).balance === 20_000 &&
        h.moneySupply() === supply0;
      h.record(
        '核对合伙成立与 200 元出资入账守恒',
        formOk,
        `partnershipId=${pEntry?.[0] ?? '无'} 企业余额+${(h.enterprise(firm.enterpriseId).balance - firmBal0) / 100}元`,
      );
      if (!formOk) return { ok: false, step: '核对合伙出资入账', reason: 'form-balance-mismatch' };

      // 2. Distribute 100 元 surplus (60 元 to owner, 40 元 to partner).
      const ownerBeforeDist = h.agent(owner).balance;
      const partnerBeforeDist = h.agent(partner).balance;
      const firmBeforeDist = h.enterprise(firm.enterpriseId).balance;
      const supplyBeforeDist = h.moneySupply();

      const dist = await h.pickAndDo(owner, {
        step: '组织 App 按股分红 100 元（60 元 / 40 元）',
        app: '组织',
        more: true,
        match: new RegExp(`^合伙企业「${firm.name}」按股分红`, 'u'),
        amount: '100 元',
      });
      if (!dist.ok) return { ok: false, step: '合伙按股分红', reason: 'distribute-failed' };

      const distOk =
        h.agent(owner).balance - ownerBeforeDist === 6_000 &&
        h.agent(partner).balance - partnerBeforeDist === 4_000 &&
        firmBeforeDist - h.enterprise(firm.enterpriseId).balance === 10_000 &&
        h.moneySupply() === supplyBeforeDist;
      h.record(
        '核对按股分红到账（60 元 / 40 元）与货币守恒',
        distOk,
        `主+${(h.agent(owner).balance - ownerBeforeDist) / 100}元 伙+${(h.agent(partner).balance - partnerBeforeDist) / 100}元`,
      );
      if (!distOk) return { ok: false, step: '核对按股分红', reason: 'distribute-mismatch' };

      // 3. Dissolve partnership with mutual consent and verify remaining firm cash split 60%/40%.
      const ownerBeforeDis = h.agent(owner).balance;
      const partnerBeforeDis = h.agent(partner).balance;
      const firmBeforeDis = h.enterprise(firm.enterpriseId).balance;
      const supplyBeforeDis = h.moneySupply();

      const proposedDis = await h.pickAndDo(owner, {
        step: '组织 App 发起解散合伙并结清剩余资金',
        app: '组织',
        more: true,
        match: new RegExp(`^解散合伙企业「${firm.name}」`, 'u'),
      });
      const disRef = (
        proposedDis.outcome?.parsed?.data as { readonly proposed?: string } | undefined
      )?.proposed;
      if (!proposedDis.ok || disRef === undefined)
        return { ok: false, step: '发起解散合伙', reason: 'dissolve-propose-failed' };

      const partnerDisLook = await h.look(partner);
      const disAccept = await h.g2(partner, 'respond', { ref: disRef, answer: 'accept' });
      h.record(
        '合伙人答应解散合伙协议',
        partnerDisLook.raw.includes(disRef) && disAccept.ok,
        disAccept.ok ? disRef : (disAccept.error ?? disAccept.raw),
      );
      if (!(partnerDisLook.raw.includes(disRef) && disAccept.ok))
        return { ok: false, step: '合伙人答应解散', reason: 'dissolve-accept-failed' };

      const dissolved = partnershipProjectionOf(h.runtime.state.world)?.partnerships[pEntry[0]];
      const ownerGain = h.agent(owner).balance - ownerBeforeDis;
      const partnerGain = h.agent(partner).balance - partnerBeforeDis;
      const disOk =
        dissolved?.dissolvedAt !== undefined &&
        h.enterprise(firm.enterpriseId).balance === 0 &&
        ownerGain + partnerGain === firmBeforeDis &&
        Math.abs(ownerGain - Math.round((firmBeforeDis * 6_000) / 10_000)) <= 1 &&
        h.moneySupply() === supplyBeforeDis;
      h.record(
        '核对合伙解散清算分配与货币守恒',
        disOk,
        `结清总额=${firmBeforeDis / 100}元 主+${ownerGain / 100}元 伙+${partnerGain / 100}元 企业余=${h.enterprise(firm.enterpriseId).balance / 100}元`,
      );
      return disOk
        ? { ok: true }
        : { ok: false, step: '核对合伙解散清算', reason: 'dissolve-mismatch' };
    },
  },
  {
    id: 'w3.prepaid-card-and-expiry',
    domain: '商业制度',
    title:
      '商户发布套餐与预付次卡（3 次/2 天有效）→ 顾客购套餐、买次卡并核销 1 次 → 另一顾客买卡后由商户按余次退款 → 时间推进越过有效期触发定时过期（expirePrepaidCard）且钱物守恒',
    role: '商户企业主 + 两名顾客',
    run: async (h) => {
      const firm = Object.values(h.runtime.state.world.enterprises)
        .filter((e) => e.status === 'active' && Object.values(e.inventory).some((q) => q >= 5))
        .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))[0];
      if (firm === undefined)
        return { ok: false, step: '查找有存货的企业', reason: 'no-stocked-firm' };

      const [commodity] = Object.entries(firm.inventory)
        .filter(([, q]) => q >= 5)
        .sort(([a], [b]) => a.localeCompare(b, 'en'))[0]!;
      const owner = firm.ownerAgentId;
      const buyers = h.adultIds().filter((id) => id !== owner);
      const buyerA = buyers[0]!;
      const buyerB = buyers[1]!;

      await ensureFundsViaGive(h, buyerA, 20_000);
      await ensureFundsViaGive(h, buyerB, 20_000);

      // 1. Publish bundle (20 元) + 3-use prepaid card (48 元, valid 2 days).
      const pub = await h.pickAndDo(owner, {
        step: `组织 App 发布「${firm.name}」${commodity}套餐（20 元）与 3 次预付卡（48 元，2 天有效）`,
        app: '组织',
        more: true,
        match: new RegExp(`^发布「${firm.name}」${commodity}套餐与预付次卡`, 'u'),
        amount: '20 元',
        quantity: '3',
        text: '2',
      });
      if (!pub.ok) return { ok: false, step: '发布套餐与预付卡', reason: 'bundle-publish-failed' };

      // 2. Buyer A buys 1 bundle directly (`bundle.buy`).
      const firmBalBeforeBundle = h.enterprise(firm.enterpriseId).balance;
      const firmStockBeforeBundle = h.enterprise(firm.enterpriseId).inventory[commodity] ?? 0;
      const buyerABalBeforeBundle = h.agent(buyerA).balance;
      const buyerAStockBeforeBundle = h.agent(buyerA).inventory[commodity] ?? 0;
      const supplyBeforeBundle = h.moneySupply();

      const boughtBundle = await h.pickAndDo(buyerA, {
        step: `市集 App 购买「${firm.name}」${commodity}套餐 1 份`,
        app: '市集',
        more: true,
        match: new RegExp(`^购买套餐「${firm.name}·${commodity}组合」`, 'u'),
        quantity: '1',
      });
      if (!boughtBundle.ok) return { ok: false, step: '购买套餐', reason: 'bundle-buy-failed' };

      const bundleOk =
        h.enterprise(firm.enterpriseId).balance - firmBalBeforeBundle === 2_000 &&
        buyerABalBeforeBundle - h.agent(buyerA).balance === 2_000 &&
        firmStockBeforeBundle - (h.enterprise(firm.enterpriseId).inventory[commodity] ?? 0) === 1 &&
        (h.agent(buyerA).inventory[commodity] ?? 0) - buyerAStockBeforeBundle === 1 &&
        h.moneySupply() === supplyBeforeBundle;
      h.record(
        '核对套餐成交钱物守恒（20 元 + 1 件货物）',
        bundleOk,
        `企业收款=${(h.enterprise(firm.enterpriseId).balance - firmBalBeforeBundle) / 100}元`,
      );
      if (!bundleOk) return { ok: false, step: '核对套餐成交', reason: 'bundle-mismatch' };

      // 3. Buyer A buys prepaid card #1 (48 元, 3 uses) and redeems 1 use.
      const firmBalBeforeCard1 = h.enterprise(firm.enterpriseId).balance;
      const buyerABalBeforeCard1 = h.agent(buyerA).balance;
      const boughtCard1 = await h.pickAndDo(buyerA, {
        step: '市集 App 购买 3 次预付卡（48 元，有效 2 天）',
        app: '市集',
        more: true,
        match: new RegExp(`^购买预付次卡「${firm.name}·${commodity}组合」`, 'u'),
      });
      if (!boughtCard1.ok) return { ok: false, step: '购买预付卡 #1', reason: 'card1-buy-failed' };

      const card1 = Object.values(
        commerceFreedomStateOf(h.runtime.state.world)?.bundles.cards ?? {},
      ).find((c) => c.buyerId === buyerA);
      if (card1 === undefined) return { ok: false, step: '查验预付卡 #1', reason: 'card1-missing' };

      const card1BuyOk =
        h.enterprise(firm.enterpriseId).balance - firmBalBeforeCard1 === card1.price &&
        buyerABalBeforeCard1 - h.agent(buyerA).balance === card1.price;
      h.record(
        '核对购卡预收款入账',
        card1BuyOk,
        `卡号=${card1.cardId} 购卡价=${card1.price / 100}元`,
      );
      if (!card1BuyOk) return { ok: false, step: '核对购卡入账', reason: 'card1-buy-mismatch' };

      const firmStockBeforeRedeem = h.enterprise(firm.enterpriseId).inventory[commodity] ?? 0;
      const buyerAStockBeforeRedeem = h.agent(buyerA).inventory[commodity] ?? 0;
      const redeemed = await h.pickAndDo(buyerA, {
        step: '市集 App 核销预付卡 1 次',
        app: '市集',
        more: true,
        match: new RegExp(`^核销预付卡 ${card1.cardId}`, 'u'),
        quantity: '1',
      });
      if (!redeemed.ok) return { ok: false, step: '核销预付卡', reason: 'card-redeem-failed' };

      const afterRedeem = commerceFreedomStateOf(h.runtime.state.world)!.bundles.cards[
        card1.cardId
      ]!;
      const redeemOk =
        afterRedeem.remainingUses === 2 &&
        firmStockBeforeRedeem - (h.enterprise(firm.enterpriseId).inventory[commodity] ?? 0) === 1 &&
        (h.agent(buyerA).inventory[commodity] ?? 0) - buyerAStockBeforeRedeem === 1;
      h.record(
        '核对预付卡核销出货与余次扣减（3 → 2）',
        redeemOk,
        `剩余次数=${afterRedeem.remainingUses}`,
      );
      if (!redeemOk) return { ok: false, step: '核对预付卡核销', reason: 'card-redeem-mismatch' };

      // 4. Buyer B buys prepaid card #2, then seller refunds it via `组织` App.
      const boughtCard2 = await h.pickAndDo(buyerB, {
        step: '顾客 B 在市集 App 购买预付卡 #2',
        app: '市集',
        more: true,
        match: new RegExp(`^购买预付次卡「${firm.name}·${commodity}组合」`, 'u'),
      });
      if (!boughtCard2.ok) return { ok: false, step: '购买预付卡 #2', reason: 'card2-buy-failed' };

      const card2 = Object.values(
        commerceFreedomStateOf(h.runtime.state.world)?.bundles.cards ?? {},
      ).find((c) => c.buyerId === buyerB);
      if (card2 === undefined) return { ok: false, step: '查验预付卡 #2', reason: 'card2-missing' };

      const buyerBBalBeforeRefund = h.agent(buyerB).balance;
      const firmBalBeforeRefund = h.enterprise(firm.enterpriseId).balance;
      const supplyBeforeRefund = h.moneySupply();
      const refunded = await h.pickAndDo(owner, {
        step: '组织 App 为顾客 B 全额退卡',
        app: '组织',
        more: true,
        match: new RegExp(`^退还预付卡 ${card2.cardId}`, 'u'),
      });
      if (!refunded.ok) return { ok: false, step: '预付卡退款', reason: 'card-refund-failed' };

      const card2After = commerceFreedomStateOf(h.runtime.state.world)!.bundles.cards[
        card2.cardId
      ]!;
      const refundOk =
        card2After.status === 'refunded' &&
        h.agent(buyerB).balance - buyerBBalBeforeRefund === card2.price &&
        firmBalBeforeRefund - h.enterprise(firm.enterpriseId).balance === card2.price &&
        h.moneySupply() === supplyBeforeRefund;
      h.record(
        '核对预付卡退款守恒与状态变更',
        refundOk,
        `status=${card2After.status} 退款=${(h.agent(buyerB).balance - buyerBBalBeforeRefund) / 100}元`,
      );
      if (!refundOk) return { ok: false, step: '核对预付卡退款', reason: 'card-refund-mismatch' };

      // 5. Advance past card #1's expiry (+1 day to cross midnight cadence) -> PrepaidCardExpired!
      advanceUntil(h, card1.expiresAt + DAY_MS + 60_000);
      const card1Expired = commerceFreedomStateOf(h.runtime.state.world)!.bundles.cards[
        card1.cardId
      ]!;
      const expiryEvent = h.runtime.journal.commits
        .flatMap((c) => c.worldEvents ?? [])
        .find(
          (e) =>
            e.type === 'PrepaidCardExpired' &&
            (e.payload as { readonly cardId?: string }).cardId === card1.cardId,
        );
      const recognised =
        (expiryEvent?.payload as { readonly recognisedRevenue?: number } | undefined)
          ?.recognisedRevenue ?? 0;
      const marketAfterExpiry = await h.look(buyerA, { app: '市集', more: true });
      const stillRedeemable = marketAfterExpiry.items.some((i) =>
        i.label.includes(`核销预付卡 ${card1.cardId}`),
      );
      const expiryOk =
        card1Expired.status === 'expired' &&
        expiryEvent !== undefined &&
        recognised === Math.round((card1.price * 2) / 3) &&
        !stillRedeemable;
      h.record(
        '核对预付卡到期自动过期（expirePrepaidCard）、余值确认为收入且禁止再核销',
        expiryOk,
        `status=${card1Expired.status} 确认收入=${recognised / 100}元 仍可核销=${String(stillRedeemable)}`,
      );
      return expiryOk
        ? { ok: true }
        : { ok: false, step: '核对预付卡定时过期', reason: 'card-expiry-mismatch' };
    },
  },
  {
    id: 'w3.private-carriage',
    domain: '商业制度',
    title:
      '货运司机买柴油、托运人备货 → 托运人在市集 App 用服务订单托运（relocate）→ 承运人答应并入账收运费 → 承运人开始服务订单锁货耗油 → 时间推进至到站 → 承运人交付、收货人实收且钱物守恒',
    role: '货运承运人 + 托运人 + 收货人',
    count: 150,
    run: async (h) => {
      const carriage = readW3CityProjection(h.runtime.state.world)?.carriage;
      const vehicle = Object.values(carriage?.vehicles ?? {}).sort((a, b) =>
        a.vehicleId.localeCompare(b.vehicleId, 'en'),
      )[0];
      if (vehicle === undefined)
        return { ok: false, step: '查找开镇货运车辆', reason: 'no-opening-vehicle' };

      const carrier = vehicle.ownerId;
      const others = h.adultIds().filter((id) => id !== carrier);
      const shipper = others[0]!;
      const consignee = others[1]!;

      await ensureFundsViaGive(h, carrier, 20_000);
      await ensureFundsViaGive(h, shipper, 20_000);

      const buyFuel = await h.pickAndDo(carrier, {
        step: `承运人在外地 App 采购货运燃料 ${vehicle.fuelCommodity}×5`,
        app: '外地',
        more: true,
        match: new RegExp(`^(?:【[^】]+】)?从外地买 ${vehicle.fuelCommodity}，`, 'u'),
        quantity: '5',
      });
      if (!buyFuel.ok) return { ok: false, step: '采购货运燃料', reason: 'fuel-buy-failed' };

      const portGoods = (h.runtime.townDefinition.w1?.port.goods ?? [])
        .filter((g) => g.unitWeightKg > 0 && g.commodity !== vehicle.fuelCommodity)
        .map((g) => g.commodity)
        .sort((a, b) => a.localeCompare(b, 'en'));
      // The service relocate menu names the lexicographically first held port good; choose that
      // one as the cargo so the menu handle names the goods we bought.
      const held = Object.fromEntries(
        Object.entries(h.agent(shipper).inventory).filter(([, qty]) => qty >= 1),
      );
      const cargoCommodity =
        [...new Set([...Object.keys(held), ...portGoods])].sort((a, b) =>
          a.localeCompare(b, 'en'),
        )[0] ??
        portGoods[0] ??
        '粮食';
      const haveCargo = Math.floor(held[cargoCommodity] ?? 0);
      if (haveCargo < 2) {
        const buyCargo = await h.pickAndDo(shipper, {
          step: `托运人在外地 App 备货 ${cargoCommodity}×${2 - haveCargo}`,
          app: '外地',
          more: true,
          match: new RegExp(`^(?:【[^】]+】)?从外地买 ${cargoCommodity}，`, 'u'),
          quantity: String(2 - haveCargo),
        });
        if (!buyCargo.ok) return { ok: false, step: '托运人备货', reason: 'cargo-buy-failed' };
      }

      const shipperBalBefore = h.agent(shipper).balance;
      const carrierBalBefore = h.agent(carrier).balance;
      const shipperCargoBefore = h.agent(shipper).inventory[cargoCommodity] ?? 0;
      const consigneeCargoBefore = h.agent(consignee).inventory[cargoCommodity] ?? 0;
      const supplyBefore = h.moneySupply();

      const consigneeLocation = h.agent(consignee).locationId ?? 'county-market';
      const booked = await h.pickAndDo(shipper, {
        step: `市集 App 用服务订单托运 ${cargoCommodity}×2 给收货人`,
        app: '市集',
        more: true,
        match: /^托运 /u,
        quantity: '2',
        to: consignee,
        text: consigneeLocation,
        amount: '30 元',
      });
      const bookRef = (booked.outcome?.parsed?.data as { readonly agreement?: string } | undefined)
        ?.agreement;
      if (!booked.ok || bookRef === undefined)
        return { ok: false, step: '发起托运服务订单', reason: 'relocate-propose-failed' };

      const carrierLook = await h.look(carrier);
      const bookAccept = await h.g2(carrier, 'respond', { ref: bookRef, answer: 'accept' });
      h.record(
        '承运人答应托运服务订单并收取运费',
        carrierLook.raw.includes(bookRef) && bookAccept.ok,
        bookAccept.ok ? bookRef : (bookAccept.error ?? bookAccept.raw),
      );
      if (!(carrierLook.raw.includes(bookRef) && bookAccept.ok))
        return { ok: false, step: '承运人答应托运', reason: 'relocate-accept-failed' };

      const order = Object.values(serviceStateOf(h.runtime.state.world).orders).find(
        (entry) =>
          entry.agreementId === bookRef &&
          entry.effect.kind === 'relocate' &&
          entry.customerId === shipper &&
          entry.providerId === carrier,
      );
      const freight = order?.priceTerms.priceCents ?? -1;
      const agreeOk =
        order !== undefined &&
        freight === 3_000 &&
        shipperBalBefore - h.agent(shipper).balance === freight &&
        h.agent(carrier).balance - carrierBalBefore === freight &&
        shipperCargoBefore === (h.agent(shipper).inventory[cargoCommodity] ?? 0) &&
        h.moneySupply() === supplyBefore;
      h.record(
        '核对服务订单运费从托运人进承运人、货物尚未离手且货币守恒',
        agreeOk,
        `订单=${order?.orderId ?? '无'} 运费=${freight / 100}元`,
      );
      if (!agreeOk || order === undefined)
        return { ok: false, step: '核对托运服务订单', reason: 'relocate-order-mismatch' };

      const started = await h.pickAndDo(carrier, {
        step: `承运人在组织 App 开始托运服务订单 ${order.orderId}（锁货、耗油）`,
        app: '组织',
        more: true,
        match: new RegExp(`^开始服务订单 ${order.orderId}`, 'u'),
      });
      if (!started.ok)
        return { ok: false, step: '承运人开始托运', reason: 'relocate-start-failed' };
      const shipment = serviceStateOf(h.runtime.state.world).shipments[`${order.orderId}:shipment`];
      if (shipment === undefined)
        return { ok: false, step: '核对托运单', reason: 'shipment-missing' };
      const lockedOk =
        shipperCargoBefore - (h.agent(shipper).inventory[cargoCommodity] ?? 0) === 2 &&
        shipment.status === 'in-transit';
      h.record(
        '开工锁定托运货物、在途不可重卖并扣承运人燃油',
        lockedOk && shipment.fuel.quantity > 0,
        `货物扣减=${shipperCargoBefore - (h.agent(shipper).inventory[cargoCommodity] ?? 0)} 耗油=${shipment.fuel.quantity} 到站=${shipment.arrivalAt}`,
      );
      if (!lockedOk) return { ok: false, step: '核对托运锁货', reason: 'relocate-escrow-mismatch' };

      advanceUntil(h, shipment.arrivalAt + 60_000);
      const supplyBeforeDeliver = h.moneySupply();
      const delivered = await h.pickAndDo(carrier, {
        step: `承运人在组织 App 完成托运服务订单 ${order.orderId}（到站交付）`,
        app: '组织',
        more: true,
        match: new RegExp(`^完成服务订单 ${order.orderId}`, 'u'),
      });
      if (!delivered.ok)
        return { ok: false, step: '完成托运交付', reason: 'relocate-complete-failed' };
      const consigneeGain =
        (h.agent(consignee).inventory[cargoCommodity] ?? 0) - consigneeCargoBefore;
      const finalOrder = serviceStateOf(h.runtime.state.world).orders[order.orderId];
      const deliverOk =
        consigneeGain === 2 &&
        finalOrder?.status === 'fulfilled' &&
        shipment.fuel.quantity > 0 &&
        h.moneySupply() === supplyBeforeDeliver;
      h.record(
        '核对收货人实收货物 2 件、服务订单已履行、运费未增发货币',
        deliverOk,
        `收货+${consigneeGain} 订单=${finalOrder?.status ?? '无'} 运费=${freight / 100}元`,
      );
      return deliverOk
        ? { ok: true }
        : { ok: false, step: '核对货运交付结果', reason: 'relocate-delivery-mismatch' };
    },
  },
  {
    id: 'industry.trial-register-patent-and-transfer',
    domain: '创新与专利',
    title:
      '买原料和工具 → 组织 App 直接列出「你现在就能试的做法」→ 起名字试做（真扣料、占工时、可失败，失败也扣料）→ 登记内容寻址产品定义（名字只是标签）→ 用产品定义申请专利 → 用服务订单开课讲授产品工艺 → 钱货守恒',
    role: '试做居民 + 受教者',
    run: async (h) => {
      const adults = h.adultIds();
      const inventor = adults[1]!;
      const learner = adults[2]!;
      await ensureFundsViaGive(h, inventor, 300_000);
      await ensureFundsViaGive(h, learner, 20_000);
      for (const [good, quantity] of [
        ['稻谷', '10'],
        ['工具', '1'],
      ] as const) {
        const bought = await h.pickAndDo(inventor, {
          step: `外地买试做材料 ${good}×${quantity}`,
          app: '外地',
          more: true,
          match: new RegExp(`^(?:【[^】]+】)?从外地买 ${good}，`, 'u'),
          quantity,
        });
        if (!bought.ok) return { ok: false, step: `采购 ${good}`, reason: 'buy-input-failed' };
      }

      const riceBefore = h.agent(inventor).inventory['稻谷'] ?? 0;
      let trialId: string | undefined;
      for (let attempt = 0; attempt < 6 && trialId === undefined; attempt += 1) {
        const menu = await h.look(inventor, { app: '组织', more: true });
        const suggestionLine = menu.items.find((item) => item.label.startsWith('试做：'));
        h.record(
          '组织菜单直接列出「你现在就能试的做法」（写清用什么、大概做出什么、工时和料钱）',
          suggestionLine !== undefined &&
            suggestionLine.label.includes('用 ') &&
            suggestionLine.label.includes('预计') &&
            suggestionLine.label.includes('小时') &&
            suggestionLine.label.includes('料钱约'),
          suggestionLine?.label ?? '未找到试做建议',
        );
        if (suggestionLine === undefined)
          return { ok: false, step: '查看试做菜单', reason: 'trial-suggestion-missing' };
        const did = await h.pickAndDo(inventor, {
          step: `组织 App 试做（第 ${attempt + 1} 次，起名字就开做）`,
          app: '组织',
          more: true,
          match: /^试做：/u,
          text: '我的试作品',
        });
        if (!did.ok) return { ok: false, step: '试做', reason: 'trial-command-failed' };
        const world = h.runtime.state.world;
        const ownTrials = Object.values(industryStateOf(world).trials)
          .filter((trial) => trial.actorId === inventor)
          .sort(
            (left, right) => left.at - right.at || left.trialId.localeCompare(right.trialId, 'en'),
          );
        const trial = ownTrials[ownTrials.length - 1];
        if (trial === undefined)
          return { ok: false, step: '查验试做事实', reason: 'trial-fact-missing' };
        const consumedRice = trial.evaluation.consumed.reduce(
          (sum, entry) => sum + (entry.definitionId === '稻谷' ? entry.quantity : 0),
          0,
        );
        const riceAfter = h.agent(inventor).inventory['稻谷'] ?? 0;
        const consumedOk =
          trial.evaluation.consumed.length > 0 &&
          Math.abs(riceBefore - riceAfter - consumedRice) < 1e-6 &&
          trial.evaluation.workMs > 0 &&
          trial.evaluation.durationMs >= trial.evaluation.workMs;
        h.record(
          trial.evaluation.outcome === 'failed'
            ? '试做失败也真实扣料、不回退'
            : '核对试做真实扣料与产出批次',
          consumedOk,
          `扣 ${consumedRice} 稻谷 结果=${trial.evaluation.outcome ?? 'success'} 工时=${trial.evaluation.workMs / 60000}分`,
        );
        if (!consumedOk)
          return { ok: false, step: '核对试做扣料', reason: 'trial-consumption-mismatch' };
        if (trial.evaluation.outcome === 'failed') {
          h.advance(2 * 3_600_000);
          continue;
        }
        const busy = (world.activityTimeByAgent[inventor]?.availableAt ?? 0) > world.clock.now;
        h.record(
          '试做占用居民工时（完成后才能做下一件事）',
          busy,
          `忙碌至 ${world.activityTimeByAgent[inventor]?.availableAt ?? '无'}`,
        );
        if (!busy) return { ok: false, step: '核对试做占工时', reason: 'trial-not-busy' };
        const outputBatchId = trial.outputBatchIds[0];
        const outputBatch =
          outputBatchId === undefined ? undefined : industryStateOf(world).batches[outputBatchId];
        const dimensions = new Map(
          (h.runtime.townDefinition.industry?.useSpace.dimensions ?? []).map((dimension) => [
            dimension.id,
            dimension,
          ]),
        );
        const outputOk =
          outputBatch !== undefined &&
          outputBatch.quantity > 0 &&
          outputBatch.provenanceDepth >= 2 &&
          Object.entries(outputBatch.coordinates).every(([dimensionId, value]) => {
            const dimension = dimensions.get(dimensionId);
            return dimension !== undefined && value >= dimension.min && value <= dimension.max;
          });
        h.record(
          '核对试做产出批次带真实画像与深度',
          outputOk,
          `批次=${outputBatchId ?? '无'} 数量=${outputBatch?.quantity ?? 0} 深度=${outputBatch?.provenanceDepth ?? 0}`,
        );
        if (!outputOk) return { ok: false, step: '核对试做产出', reason: 'output-batch-mismatch' };
        trialId = trial.trialId;
        h.advance(2 * 3_600_000);
      }
      if (trialId === undefined)
        return { ok: false, step: '多次试做均失败', reason: 'trial-always-failed' };
      const trial = industryStateOf(h.runtime.state.world).trials[trialId]!;

      const registered = await h.pickAndDo(inventor, {
        step: '组织 App 把成功试做登记为产品定义',
        app: '组织',
        more: true,
        match: /^登记试做成果「我的试作品」为产品定义/u,
      });
      if (!registered.ok)
        return { ok: false, step: '登记产品定义', reason: 'product-register-failed' };
      const product = industryStateOf(h.runtime.state.world).products.definitions[
        trial.definitionId
      ];
      const productOk =
        product !== undefined &&
        product.definitionId.startsWith('pd:') &&
        product.displayName === '我的试作品' &&
        product.definition.sourceTrialFactId === trialId &&
        product.registrantId === inventor;
      h.record(
        '核对产品定义内容寻址、带版本且名字只是标签',
        productOk,
        product === undefined
          ? '无产品定义'
          : `${product.definitionId.slice(0, 18)}… 名称=${product.displayName}`,
      );
      if (!productOk)
        return { ok: false, step: '核对产品定义', reason: 'product-definition-mismatch' };

      const treasuryBefore = h.runtime.state.world.treasury ?? 0;
      const filed = await h.pickAndDo(inventor, {
        step: '组织 App 为登记的产品定义申请专利（30 天）',
        app: '组织',
        more: true,
        match: /^为产品定义「我的试作品」申请专利/u,
        quantity: '30',
      });
      if (!filed.ok) return { ok: false, step: '申请产品专利', reason: 'patent-file-failed' };
      const patentId = patentsOf(h.runtime.state.world).byArtifact[trial.definitionId];
      const fee = h.runtime.townDefinition.w3!.patents!.filingFee;
      const patentOk =
        patentId !== undefined && (h.runtime.state.world.treasury ?? 0) - treasuryBefore === fee;
      h.record(
        '核对专利扩展到产品定义且申请费入国库',
        patentOk,
        `patentId=${patentId ?? '无'} 申请费=${fee / 100}元`,
      );
      if (!patentOk) return { ok: false, step: '核对产品专利', reason: 'patent-mismatch' };

      const invBeforeTeach = h.agent(inventor).balance;
      const lrnBeforeTeach = h.agent(learner).balance;
      const supplyBeforeTeach = h.moneySupply();
      const teach = await h.pickAndDo(inventor, {
        step: '组织 App 发布服务订单讲授产品工艺给受教者（学费 20 元）',
        app: '组织',
        more: true,
        match: /^讲授产品工艺「我的试作品」/u,
        to: learner,
        amount: '20 元',
      });
      const teachRef = (teach.outcome?.parsed?.data as { readonly agreement?: string } | undefined)
        ?.agreement;
      if (!teach.ok || teachRef === undefined)
        return {
          ok: false,
          step: '发起产品工艺讲授订单',
          reason: 'knowledge-class-propose-failed',
        };
      const accepted = await h.g2(learner, 'respond', { ref: teachRef, answer: 'accept' });
      if (!accepted.ok)
        return { ok: false, step: '学员答应授课订单', reason: accepted.error ?? 'accept-failed' };
      const order = Object.values(serviceStateOf(h.runtime.state.world).orders).find(
        (entry) =>
          entry.agreementId === teachRef &&
          entry.effect.kind === 'knowledge-access' &&
          entry.effect.mode === 'class' &&
          entry.providerId === inventor &&
          entry.customerId === learner,
      );
      if (order === undefined)
        return { ok: false, step: '核对授课服务订单', reason: 'knowledge-class-order-missing' };
      const started = await h.pickAndDo(inventor, {
        step: '老师开始授课（占老师与场地时间）',
        app: '组织',
        more: true,
        match: new RegExp(`^开始服务订单 ${order.orderId}`, 'u'),
      });
      if (!started.ok)
        return { ok: false, step: '老师开始授课', reason: 'knowledge-class-start-failed' };
      const occupancy = serviceStateOf(h.runtime.state.world).occupancies[
        `${order.orderId}:occupancy`
      ];
      if (occupancy === undefined)
        return { ok: false, step: '核对课堂占用', reason: 'knowledge-class-occupancy-missing' };
      advanceUntil(h, occupancy.to + 60_000);
      const completed = await h.pickAndDo(inventor, {
        step: '老师到点完成授课并交付学习成果',
        app: '组织',
        more: true,
        match: new RegExp(`^完成服务订单 ${order.orderId}`, 'u'),
      });
      if (!completed.ok)
        return { ok: false, step: '老师完成授课', reason: 'knowledge-class-complete-failed' };
      const confirmed = await h.pickAndDo(learner, {
        step: '学员确认授课服务完成',
        app: '市集',
        more: true,
        match: new RegExp(`^确认服务订单 ${order.orderId}`, 'u'),
      });
      const held =
        industryStateOf(h.runtime.state.world).products.holdings[
          `${learner}/${trial.definitionId}`
        ] !== undefined;
      const finalOrder = serviceStateOf(h.runtime.state.world).orders[order.orderId];
      const teachOk =
        confirmed.ok &&
        held &&
        finalOrder?.status === 'confirmed' &&
        h.agent(inventor).balance - invBeforeTeach === 2_000 &&
        lrnBeforeTeach - h.agent(learner).balance === 2_000 &&
        h.moneySupply() === supplyBeforeTeach;
      h.record(
        '核对授课服务订单持有权、课堂占用与 20 元学费守恒',
        teachOk,
        `受教持有=${String(held)} 订单=${finalOrder?.status ?? '无'} 学费=${(h.agent(inventor).balance - invBeforeTeach) / 100}元`,
      );
      return teachOk
        ? { ok: true }
        : { ok: false, step: '核对产品工艺传授', reason: 'knowledge-teach-mismatch' };
    },
  },
  {
    id: 'industry.trial-shelve-and-buy',
    domain: '创新与专利',
    title:
      '乙用真实材料试做出新产品（带画像进普通库存）→ 到自家/店里把产品摆上柜台 → 丙走到柜台买走 → 货与批次画像转给丙、钱守恒',
    role: '试做并卖货的乙 + 买货的丙',
    run: async (h) => {
      const adults = h.adultIds();
      const maker = adults[1]!;
      const buyer = adults[2]!;
      await ensureFundsViaGive(h, maker, 300_000);
      await ensureFundsViaGive(h, buyer, 100_000);
      for (const [good, quantity] of [
        ['稻谷', '20'],
        ['工具', '1'],
      ] as const) {
        const bought = await h.pickAndDo(maker, {
          step: `乙采购试做材料 ${good}×${quantity}`,
          app: '外地',
          more: true,
          match: new RegExp(`^(?:【[^】]+】)?从外地买 ${good}，`, 'u'),
          quantity,
        });
        if (!bought.ok) return { ok: false, step: `乙采购 ${good}`, reason: 'buy-input-failed' };
      }

      let definitionId: string | undefined;
      let producedCoordinates: Readonly<Record<string, number>> | undefined;
      for (let attempt = 0; attempt < 8 && definitionId === undefined; attempt += 1) {
        const did = await h.pickAndDo(maker, {
          step: `乙在组织 App 试做新产品（第 ${attempt + 1} 次）`,
          app: '组织',
          more: true,
          match: /^试做：/u,
          text: '柜台试作品',
        });
        if (!did.ok) return { ok: false, step: '乙试做', reason: 'trial-command-failed' };
        const world = h.runtime.state.world;
        const ownTrials = Object.values(industryStateOf(world).trials)
          .filter((trial) => trial.actorId === maker)
          .sort(
            (left, right) => left.at - right.at || left.trialId.localeCompare(right.trialId, 'en'),
          );
        const trial = ownTrials[ownTrials.length - 1];
        if (trial === undefined)
          return { ok: false, step: '查验乙试做', reason: 'trial-fact-missing' };
        const held = h.agent(maker).inventory[trial.definitionId] ?? 0;
        if ((trial.evaluation.outcome ?? 'success') === 'failed') {
          h.advance(2 * 3_600_000);
          continue;
        }
        if (held + 1e-9 >= 1) {
          const batchId = trial.outputBatchIds[0];
          const batch = batchId === undefined ? undefined : industryStateOf(world).batches[batchId];
          if (batch !== undefined) {
            definitionId = trial.definitionId;
            producedCoordinates = batch.coordinates;
          }
        }
        h.advance(2 * 3_600_000);
        if (definitionId !== undefined) break;
      }
      const world = h.runtime.state.world;
      const definitionIdResolved = definitionId;
      if (definitionIdResolved === undefined || producedCoordinates === undefined)
        return { ok: false, step: '凑够一件可卖的新产品', reason: 'no-sellable-product-batch' };
      const product = industryStateOf(world).products.definitions[definitionIdResolved];
      if (product === undefined) {
        const registered = await h.pickAndDo(maker, {
          step: '乙在组织 App 把试做成果登记为产品定义',
          app: '组织',
          more: true,
          match: /^登记试做成果「柜台试作品」为产品定义/u,
        });
        if (!registered.ok)
          return { ok: false, step: '登记产品定义', reason: 'product-register-failed' };
      }
      const registeredProduct = industryStateOf(h.runtime.state.world).products.definitions[
        definitionIdResolved
      ];
      if (registeredProduct === undefined)
        return { ok: false, step: '查验产品定义', reason: 'product-definition-missing' };
      const productName = registeredProduct.displayName;
      const makerHeld = h.agent(maker).inventory[definitionIdResolved] ?? 0;
      const makerBatchList = Object.values(industryStateOf(world).batches).filter(
        (batch) => batch.ownerId === maker && batch.definitionId === definitionIdResolved,
      );
      const makerBatches = makerBatchList.reduce((sum, batch) => sum + batch.quantity, 0);
      const makerProfiles = makerBatchList.map((batch) => batch.coordinates);
      const stocked = makerHeld + 1e-9 >= 1 && Math.abs(makerHeld - makerBatches) < 1e-6;
      h.record(
        '核对试做产品带画像进入乙的普通库存',
        stocked,
        `库存=${makerHeld} 批次合计=${makerBatches} 画像维度=${Object.keys(producedCoordinates).length}`,
      );
      if (!stocked)
        return {
          ok: false,
          step: '核对产品进普通库存',
          reason: 'product-inventory-batch-mismatch',
        };

      const home = h.agent(maker).residenceLocationId;
      if (home === null || home === undefined)
        return { ok: false, step: '找乙的住处', reason: 'maker-no-residence' };
      const arrivedHome = await h.goAndArrive(maker, home);
      if (!arrivedHome.ok) return { ok: false, step: '乙回家', reason: 'maker-home-failed' };
      const shelved = await h.pickAndDo(maker, {
        step: `乙在住所的市集菜单把「${productName}」摆上柜台`,
        app: '市集',
        more: true,
        match: new RegExp(`^在这里摆柜台卖你自己的 ${productName}`, 'u'),
        amount: '30 元',
        quantity: '1',
      });
      if (!shelved.ok) return { ok: false, step: '乙把产品摆上柜台', reason: 'shelve-failed' };
      const afterShelf = h.runtime.state.world;
      const offer = Object.values(afterShelf.residentCommerce?.offers ?? {}).find(
        (candidate) =>
          candidate.active &&
          candidate.counter === true &&
          candidate.sellerId === maker &&
          candidate.commodity === definitionIdResolved &&
          (candidate.shelf ?? 0) >= 1,
      );
      const escrowBatches = Object.values(industryStateOf(afterShelf).batches)
        .filter(
          (batch) => batch.ownerKind === 'escrow' && batch.definitionId === definitionIdResolved,
        )
        .reduce((sum, batch) => sum + batch.quantity, 0);
      const shelfOk =
        offer !== undefined &&
        Math.abs((h.agent(maker).inventory[definitionIdResolved] ?? 0) + 1 - makerHeld) < 1e-6 &&
        Math.abs(escrowBatches - 1) < 1e-6;
      h.record(
        '核对柜台货与产业批次一起进入寄售',
        shelfOk,
        `架上=${offer?.shelf ?? 0} 寄售批次=${escrowBatches}`,
      );
      if (!shelfOk) return { ok: false, step: '核对上柜', reason: 'shelf-stock-mismatch' };

      const arrivedBuyer = await h.goAndArrive(buyer, home);
      if (!arrivedBuyer.ok) return { ok: false, step: '丙到柜台', reason: 'buyer-arrive-failed' };
      const makerBefore = h.agent(maker).balance;
      const buyerBefore = h.agent(buyer).balance;
      const supplyBefore = h.moneySupply();
      const bought = await h.pickAndDo(buyer, {
        step: `丙在柜台买走「${productName}」`,
        more: true,
        match: new RegExp(`^(?:【[^】]+】)?买 ${productName}，`, 'u'),
        quantity: '1',
      });
      if (!bought.ok) return { ok: false, step: '丙买产品', reason: 'buy-failed' };
      const afterBuy = h.runtime.state.world;
      const buyerHeld = h.agent(buyer).inventory[definitionIdResolved] ?? 0;
      const buyerBatches = Object.values(industryStateOf(afterBuy).batches).filter(
        (batch) =>
          batch.ownerId === buyer &&
          batch.ownerKind === 'agent' &&
          batch.definitionId === definitionIdResolved,
      );
      const buyerBatchQuantity = buyerBatches.reduce((sum, batch) => sum + batch.quantity, 0);
      const sameProfile =
        buyerBatches.length > 0 &&
        buyerBatches.every((batch) =>
          makerProfiles.some((profile) =>
            Object.entries(profile).every(
              ([dimensionId, value]) =>
                Math.abs((batch.coordinates[dimensionId] ?? 0) - value) < 1e-6,
            ),
          ),
        );
      const paidOk =
        h.agent(maker).balance - makerBefore === 3_000 &&
        buyerBefore - h.agent(buyer).balance === 3_000 &&
        h.moneySupply() === supplyBefore;
      const escrowAfter = Object.values(industryStateOf(afterBuy).batches)
        .filter(
          (batch) => batch.ownerKind === 'escrow' && batch.definitionId === definitionIdResolved,
        )
        .reduce((sum, batch) => sum + batch.quantity, 0);
      const boughtOk =
        Math.abs(buyerHeld - 1) < 1e-6 &&
        Math.abs(buyerBatchQuantity - 1) < 1e-6 &&
        sameProfile &&
        paidOk &&
        escrowAfter === 0;
      h.record(
        '核对丙买走：普通库存与产业批次画像一起转给丙、货款守恒',
        boughtOk,
        `丙库存=${buyerHeld} 同一画像=${String(sameProfile)} 货款=${(h.agent(maker).balance - makerBefore) / 100}元 寄售余=${escrowAfter}`,
      );
      if (!boughtOk)
        return { ok: false, step: '核对柜台成交', reason: 'counter-product-sale-mismatch' };

      // 转手：丙把刚买的产品送给乙，普通库存与批次画像一起随人走，钱不再动。
      const makerBeforeGive = h.agent(maker).inventory[definitionIdResolved] ?? 0;
      const supplyBeforeGive = h.moneySupply();
      const gave = await h.g2(buyer, 'give', {
        to: maker,
        commodity: definitionIdResolved,
        quantity: '1',
        note: '把试作品给回乙看看',
      });
      const afterGive = h.runtime.state.world;
      const makerGave = h.agent(maker).inventory[definitionIdResolved] ?? 0;
      const buyerGave = h.agent(buyer).inventory[definitionIdResolved] ?? 0;
      const makerBatchAfter = Object.values(industryStateOf(afterGive).batches)
        .filter(
          (batch) =>
            batch.ownerId === maker &&
            batch.ownerKind === 'agent' &&
            batch.definitionId === definitionIdResolved,
        )
        .reduce((sum, batch) => sum + batch.quantity, 0);
      const transferOk =
        gave.ok &&
        Math.abs(makerGave - makerBeforeGive - 1) < 1e-6 &&
        Math.abs(buyerGave) < 1e-6 &&
        Math.abs(makerBatchAfter - 1) < 1e-6 &&
        h.moneySupply() === supplyBeforeGive;
      h.record(
        '核对转手：产品普通库存与产业批次一起转给乙、钱守恒',
        transferOk,
        `乙库存=${makerGave} 丙库存=${buyerGave} 乙批次画像合计=${makerBatchAfter} 钱=${(h.moneySupply() - supplyBeforeGive) / 100}元`,
      );
      if (!transferOk)
        return { ok: false, step: '核对产品转手', reason: 'product-transfer-mismatch' };
      const replayExact = h.replayIsExact();
      h.record('核对柜台买卖与转手后的整镇重放一致', replayExact, String(replayExact));
      return replayExact
        ? { ok: true }
        : { ok: false, step: '核对重放一致', reason: 'replay-mismatch' };
    },
  },
  {
    id: 'w3.franchise-venue-and-royalty',
    domain: '创新与专利',
    title:
      '品牌方注册业态模板 → 邀承租户加盟签约并付加盟费 → 加盟商在承租地块开设特色场所并挂加盟招牌 → 顾客预约消费 → 按营收结清特许权使用费 → 协议期满自动撤牌且货币守恒',
    role: '品牌方 + 加盟商（地块承租户）+ 顾客',
    run: async (h) => {
      const leases = h.runtime.state.w1?.leases;
      if (leases === undefined) return { ok: false, step: '读取地块租约', reason: 'no-leases' };

      // Find a resident who holds a leased parcel (directly or via their enterprise) to act as franchisee.
      let franchisee: string | undefined;
      let leasedParcelId: string | undefined;
      for (const [parcelId, leaseId] of Object.entries(leases.currentLeaseByParcel).sort(
        ([a], [b]) => a.localeCompare(b, 'en'),
      )) {
        const lessee = leases.leases[leaseId]?.lesseeId;
        if (lessee === undefined) continue;
        if (h.runtime.state.world.agents[lessee] !== undefined) {
          franchisee = lessee;
          leasedParcelId = parcelId;
          break;
        }
        const ent = h.runtime.state.world.enterprises[lessee];
        if (ent !== undefined && ent.status === 'active') {
          franchisee = ent.ownerAgentId;
          leasedParcelId = parcelId;
          break;
        }
      }
      if (franchisee === undefined || leasedParcelId === undefined)
        return { ok: false, step: '查找持租约加盟商', reason: 'no-lessee-for-venue' };

      const franchisorFirm = Object.values(h.runtime.state.world.enterprises).find(
        (e) => e.status === 'active' && e.ownerAgentId !== franchisee,
      );
      const franchisor = franchisorFirm?.ownerAgentId;
      const customer = h.adultIds().find((id) => id !== franchisor && id !== franchisee);
      if (franchisor === undefined || customer === undefined)
        return { ok: false, step: '分配品牌方与顾客', reason: 'missing-roles' };

      await ensureFundsViaGive(h, franchisee, 30_000);
      await ensureFundsViaGive(h, customer, 10_000);

      // 1. Franchisor registers format template.
      const fmt = await h.pickAndDo(franchisor, {
        step: '组织 App 注册连锁加盟业态模板「古镇茶室」',
        app: '组织',
        more: true,
        match: /^注册连锁加盟业态模板/u,
        amount: '20 元',
        text: '古镇茶室',
      });
      if (!fmt.ok) return { ok: false, step: '注册业态模板', reason: 'format-register-failed' };

      const tpl = Object.values(formatsOf(h.runtime.state.world).templates).find(
        (t) => t.registrantId === franchisor,
      );
      if (tpl === undefined) return { ok: false, step: '查验业态模板', reason: 'template-missing' };

      // 2. Franchisor invites franchisee (100 元 fee, 2-day term, 500 bps = 5% royalty) -> franchisee accepts.
      const franchisorBeforeFee = h.agent(franchisor).balance;
      const franchiseeBeforeFee = h.agent(franchisee).balance;
      const supplyBeforeFee = h.moneySupply();

      const propFr = await h.pickAndDo(franchisor, {
        step: '组织 App 邀请加盟「古镇茶室」（加盟费 100 元，2 天，抽成 5%）',
        app: '组织',
        more: true,
        match: new RegExp(`^邀请加盟业态「${tpl.name}」`, 'u'),
        to: franchisee,
        amount: '100 元',
        quantity: '2',
        text: '500',
      });
      const frRef = (propFr.outcome?.parsed?.data as { readonly agreement?: string } | undefined)
        ?.agreement;
      if (!propFr.ok || frRef === undefined)
        return { ok: false, step: '发起加盟邀约', reason: 'franchise-propose-failed' };

      const frAccept = await h.g2(franchisee, 'respond', { ref: frRef, answer: 'accept' });
      const ag = Object.values(formatsOf(h.runtime.state.world).agreements).find(
        (a) => a.templateId === tpl.templateId && a.franchiseeId === franchisee,
      );
      const feeOk =
        frAccept.ok &&
        ag !== undefined &&
        h.agent(franchisor).balance - franchisorBeforeFee === 10_000 &&
        franchiseeBeforeFee - h.agent(franchisee).balance === 10_000 &&
        h.moneySupply() === supplyBeforeFee;
      h.record(
        '核对加盟签约与 100 元加盟费守恒',
        feeOk,
        `agreementId=${ag?.agreementId ?? '无'} 加盟费=${(h.agent(franchisor).balance - franchisorBeforeFee) / 100}元`,
      );
      if (!feeOk) return { ok: false, step: '核对加盟签约', reason: 'franchise-agree-mismatch' };

      // 3. Franchisee opens custom venue on leased parcel & posts franchise sign.
      const opened = await h.pickAndDo(franchisee, {
        step: `组织 App 在承租地块 ${leasedParcelId} 开设特色场所「古镇茶室分号」（20 元/次）`,
        app: '组织',
        more: true,
        match: new RegExp(`^在承租地块 ${leasedParcelId} 开设特色收费场所`, 'u'),
        amount: '20 元',
        text: '古镇茶室分号',
      });
      if (!opened.ok) return { ok: false, step: '开设特色场所', reason: 'venue-open-failed' };

      const venue = Object.values(
        commerceFreedomStateOf(h.runtime.state.world)?.venues.venues ?? {},
      ).find((v) => v.premisesId === leasedParcelId && v.ownerId === franchisee);
      if (venue === undefined) return { ok: false, step: '查验特色场所', reason: 'venue-missing' };

      const signed = await h.pickAndDo(franchisee, {
        step: '组织 App 在自营场所悬挂加盟招牌',
        app: '组织',
        more: true,
        match: new RegExp(`^在自营场所「${venue.serviceLabel}」.*悬挂加盟招牌`, 'u'),
      });
      if (!signed.ok) return { ok: false, step: '悬挂加盟招牌', reason: 'franchise-sign-failed' };

      // 4. Customer books session at custom venue via `市集` App -> 20 元 revenue.
      const custBeforeBook = h.agent(customer).balance;
      const supplyBeforeBook = h.moneySupply();
      const booked = await h.pickAndDo(customer, {
        step: '顾客在市集 App 预约「古镇茶室分号」体验（20 元）',
        app: '市集',
        more: true,
        match: new RegExp(`^预约场所「${venue.serviceLabel}」`, 'u'),
      });
      const bookOk =
        booked.ok &&
        custBeforeBook - h.agent(customer).balance === 2_000 &&
        h.moneySupply() === supplyBeforeBook;
      h.record(
        '核对场所预约收款 20 元与货币守恒',
        bookOk,
        `顾客实付=${(custBeforeBook - h.agent(customer).balance) / 100}元`,
      );
      if (!bookOk) return { ok: false, step: '核对场所预约', reason: 'venue-book-mismatch' };

      // 5. Settle franchise royalty (5% of 20 元 = 1 元).
      const franchisorBeforeRoy = h.agent(franchisor).balance;
      const franchiseeBeforeRoy = h.agent(franchisee).balance;
      const supplyBeforeRoy = h.moneySupply();
      const roy = await h.pickAndDo(franchisee, {
        step: '组织 App 结算加盟特许权使用费（20 元 × 5% = 1 元）',
        app: '组织',
        more: true,
        match: new RegExp(`^结算加盟特许权使用费（协议 ${ag.agreementId}`, 'u'),
      });
      const royOk =
        roy.ok &&
        h.agent(franchisor).balance - franchisorBeforeRoy === 100 &&
        franchiseeBeforeRoy - h.agent(franchisee).balance === 100 &&
        h.moneySupply() === supplyBeforeRoy;
      h.record(
        '核对加盟特许权使用费 1 元结算与货币守恒',
        royOk,
        `实付抽成=${(h.agent(franchisor).balance - franchisorBeforeRoy) / 100}元`,
      );
      if (!royOk) return { ok: false, step: '核对特许权使用费', reason: 'royalty-mismatch' };

      // 6. Advance past franchise term end -> cadence automatically withdraws franchise sign!
      advanceUntil(h, ag.endsAt + DAY_MS + 60_000);
      const signAfter = Object.values(franchiseSignsOf(h.runtime.state.world).signs).find(
        (s) => s.agreementId === ag.agreementId && s.outletId === venue.venueId,
      );
      const withdrawnOk = signAfter?.withdrawnAt !== undefined;
      h.record(
        '核对加盟期满自动撤牌（franchiseSignWithdrawalFacts）',
        withdrawnOk,
        `signId=${signAfter?.signId ?? '无'} withdrawnAt=${signAfter?.withdrawnAt ?? '无'}`,
      );
      return withdrawnOk
        ? { ok: true }
        : { ok: false, step: '核对加盟期满撤牌', reason: 'sign-not-withdrawn' };
    },
  },
  {
    id: 'industry.factory-line-employ-batch',
    domain: '工厂产线',
    title:
      '老板买试做料和工具 → 组织 App 试做带副产物和工具磨损的「提炼」工序 → 登记产品定义 → 把定义开成豆腐坊产线 → 招工 → 雇工到产线上班出一批定义产品 → 核对批次、副产品、工具磨损、容量/工具排他、工资与货币守恒',
    role: '豆香豆腐坊老板 + 新雇工人',
    run: async (h) => {
      const HOUR_MS = 3_600_000;
      const firm = h.enterprise('tofu');
      const owner = firm.ownerAgentId;
      await ensureFundsViaGive(h, owner, 100_000);
      const arrivedOwner = await h.goAndArrive(owner, 'county-tofu');
      if (!arrivedOwner.ok)
        return { ok: false, step: '老板到豆腐坊', reason: `${arrivedOwner.reason}` };

      // 1. Buy trial material and a tool in the owner's own name.
      for (const [good, quantity] of [
        ['稻谷', '12'],
        ['工具', '1'],
      ] as const) {
        const bought = await h.pickAndDo(owner, {
          step: `外地买试做材料 ${good}×${quantity}`,
          app: '外地',
          more: true,
          match: new RegExp(`^(?:【[^】]+】)?从外地买 ${good}，`, 'u'),
          quantity,
        });
        if (!bought.ok) return { ok: false, step: `采购 ${good}`, reason: 'buy-input-failed' };
      }

      // 2. Run a refine trial with a byproduct and real tool wear until one succeeds.
      let trialId: string | undefined;
      for (let attempt = 0; attempt < 6 && trialId === undefined; attempt += 1) {
        const menu = await h.look(owner, { app: '组织', more: true });
        const suggestion = menu.items.find((item) => /^试做：.*提炼/u.test(item.label));
        h.record(
          '组织 App 直接列出带副产物与工具磨损的「提炼」试做建议',
          suggestion !== undefined &&
            suggestion.label.includes('用 ') &&
            suggestion.label.includes('预计') &&
            (suggestion.label.includes('小时') || suggestion.label.includes('分钟')),
          suggestion?.label ?? '未找到提炼试做建议',
        );
        if (suggestion === undefined)
          return { ok: false, step: '查看提炼试做菜单', reason: 'refine-suggestion-missing' };
        const did = await h.pickAndDo(owner, {
          step: `组织 App 试做提炼（第 ${attempt + 1} 次）`,
          app: '组织',
          more: true,
          match: /^试做：.*提炼/u,
          text: '我的试作品',
        });
        if (!did.ok) return { ok: false, step: '试做提炼', reason: 'trial-command-failed' };
        const world = h.runtime.state.world;
        const trial = Object.values(industryStateOf(world).trials)
          .filter((entry) => entry.actorId === owner && entry.family === 'refine')
          .sort(
            (left, right) => left.at - right.at || left.trialId.localeCompare(right.trialId, 'en'),
          )
          .at(-1);
        if (trial === undefined)
          return { ok: false, step: '查验提炼试做事实', reason: 'trial-fact-missing' };
        const hasByproduct = trial.evaluation.byproducts.some(
          (entry) => entry.byproductId === 'residue' && entry.quantity > 0,
        );
        const hasToolWear = trial.evaluation.toolWear.some((entry) => entry.wear > 0);
        h.record(
          '提炼试做带副产物（渣）并真实磨损工具',
          hasByproduct && hasToolWear,
          `副产物=${trial.evaluation.byproducts.map((b) => `${b.byproductId}×${b.quantity}`).join(',')} 工具磨损=${trial.evaluation.toolWear.map((w) => `${w.batchId}:${w.wear}`).join(',')}`,
        );
        if (!(hasByproduct && hasToolWear))
          return { ok: false, step: '核对提炼副产物与工具磨损', reason: 'refine-shape-mismatch' };
        if (trial.evaluation.outcome === 'failed') {
          h.advanceTo(world.clock.now + 2 * HOUR_MS + 60_000);
          continue;
        }
        trialId = trial.trialId;
        h.advanceTo(world.clock.now + 2 * HOUR_MS + 60_000);
      }
      if (trialId === undefined)
        return { ok: false, step: '多次试做提炼均失败', reason: 'refine-always-failed' };
      const trial = industryStateOf(h.runtime.state.world).trials[trialId]!;

      // 3. Register the successful trial as a product definition.
      const registered = await h.pickAndDo(owner, {
        step: '组织 App 把成功试做登记为产品定义',
        app: '组织',
        more: true,
        match: /^登记试做成果「我的试作品」为产品定义/u,
      });
      if (!registered.ok)
        return { ok: false, step: '登记产品定义', reason: 'product-register-failed' };
      const definitionId = trial.definitionId;
      const definition = industryStateOf(h.runtime.state.world).products.definitions[definitionId];
      if (definition === undefined)
        return { ok: false, step: '核对产品定义', reason: 'product-definition-missing' };

      // 4. Adopt the held definition as a production line on the tofu firm.
      const added = await h.pickAndDo(owner, {
        step: '组织 App 把「我的试作品」开成豆香豆腐坊的产线',
        app: '组织',
        more: true,
        match: /把「我的试作品」开成豆香豆腐坊的产线/u,
      });
      if (!added.ok) return { ok: false, step: '开产品定义产线', reason: 'line-add-failed' };
      const line = (h.enterprise('tofu').productionLines ?? []).find(
        (entry) => entry.source === 'definition' && entry.definitionId === definitionId,
      );
      const lineOk =
        line !== undefined &&
        line.active &&
        line.sitePlaceId === 'county-tofu' &&
        line.facilityKind === 'workplace';
      h.record(
        '企业新增一条采用持有产品定义的活跃产线',
        lineOk,
        line === undefined
          ? '未找到定义产线'
          : `lineId=${line.lineId} site=${line.sitePlaceId} facility=${line.facilityKind} active=${line.active}`,
      );
      if (!lineOk || line === undefined)
        return { ok: false, step: '核对产品定义产线', reason: 'definition-line-missing' };

      // 5. Hire a worker and have them work the new line for four hours.
      const worker = h.findUnemployed(10_000);
      const post = await h.pickAndDo(owner, {
        step: '豆腐坊贴招工启事（日薪 120 元）',
        app: '组织',
        more: true,
        match: new RegExp(`${firm.name} 贴招工启事`, 'u'),
        amount: '120 元',
      });
      if (!post.ok) return { ok: false, step: '贴招工启事', reason: 'post-job-failed' };
      const hired = await h.applyAndAnswer(
        worker,
        new RegExp(`应聘 ${firm.name}`, 'u'),
        owner,
        'accept',
      );
      const onRoster =
        hired && (h.enterprise('tofu').employeeAgentIds as readonly string[]).includes(worker);
      h.record('新工人被豆腐坊雇上', onRoster, `${worker}`);
      if (!onRoster) return { ok: false, step: '应聘豆腐坊', reason: 'join-failed' };

      const arrivedWorker = await h.goAndArrive(worker, 'county-tofu');
      if (!arrivedWorker.ok)
        return { ok: false, step: '工人到豆腐坊', reason: `${arrivedWorker.reason}` };
      const before = h.enterprise('tofu');
      const soyBefore = before.inventory['大豆'] ?? 0;
      const outputBefore = before.inventory[definitionId] ?? 0;
      const byproductKey = `${definitionId}:byproduct:residue`;
      const byproductBefore = before.inventory[byproductKey] ?? 0;
      const toolBatchId = `inv:tofu:工具`;
      const toolDurability = () =>
        industryStateOf(h.runtime.state.world).toolDurability[toolBatchId] ?? 0.8;
      const toolBefore = toolDurability();
      const workerCashBefore = h.agent(worker).balance;
      const firmCashBefore = h.enterprise('tofu').balance;
      const moneyBefore = h.moneySupply();

      const work = await h.pickAndDo(worker, {
        step: '雇工在产线上班 4 小时做「我的试作品」',
        more: true,
        match: /做「我的试作品」/u,
        quantity: '4',
      });
      if (!work.ok) return { ok: false, step: '雇工在产线上班', reason: 'work-failed' };

      const worldAfterStart = h.runtime.state.world;
      const active = Object.values(factoryStateOf(worldAfterStart).sessions)
        .filter(
          (session) =>
            session.enterpriseId === firm.enterpriseId &&
            session.workerId === worker &&
            session.status === 'active',
        )
        .sort(
          (left, right) =>
            left.startedAt - right.startedAt || left.sessionId.localeCompare(right.sessionId, 'en'),
        )
        .at(-1);
      const soyAfterStart = h.enterprise('tofu').inventory['大豆'] ?? 0;
      const toolAfterStart = toolDurability();
      const bookedOk =
        active !== undefined &&
        active.lineId === line.lineId &&
        active.source.kind === 'definition' &&
        active.stationId === 'county-tofu' &&
        active.siteSlot >= 0 &&
        active.slots >= 1 &&
        active.siteSlot + active.slots <= active.facilitySlots &&
        active.startedAt === worldAfterStart.clock.now &&
        active.endsAt > active.startedAt;
      h.record(
        '开工即占工人/工位时段并扣企业原料和工具磨损',
        bookedOk && soyAfterStart < soyBefore && toolAfterStart < toolBefore,
        active === undefined
          ? '无活跃批次'
          : `批次=${active.sessionId.slice(0, 18)}… 工位=${active.stationId} 时段=${active.siteSlot}+${active.slots}/${active.facilitySlots} 大豆 ${soyBefore}->${soyAfterStart} 工具耐久 ${toolBefore}->${toolAfterStart}`,
      );
      if (!bookedOk || active === undefined)
        return { ok: false, step: '核对开工占用与扣料', reason: 'factory-start-mismatch' };

      // A second concurrent worker using the same enterprise tool must be refused.
      const overlapping = h.invokeResult(owner, 'world.work', {
        occupationName: h.agent(owner).job ?? firm.occupationName,
        laborSeconds: 3600,
        enterpriseId: firm.enterpriseId,
        recipeId: line.lineId,
      });
      const excluded =
        overlapping.ok === false &&
        /process-(tool-busy|actor-busy|station-slot-taken)/u.test(overlapping.error ?? '');
      h.record(
        '同一时段共用工具/工位的开工被容量与工具排他拒绝',
        excluded,
        overlapping.ok === false ? (overlapping.error ?? '') : '意外被接受',
      );
      if (!excluded)
        return { ok: false, step: '核对工具与工位排他', reason: 'overlap-not-excluded' };

      h.advanceTo(active.startedAt + 4 * HOUR_MS + 60_000);
      const after = h.enterprise('tofu');
      const outputMade = (after.inventory[definitionId] ?? 0) - outputBefore;
      const byproductMade = (after.inventory[byproductKey] ?? 0) - byproductBefore;
      const toolAfter = toolDurability();
      const worldAfter = h.runtime.state.world;
      const completed = factoryStateOf(worldAfter).sessions[active.sessionId];
      const outputBatches = Object.values(industryStateOf(worldAfter).batches).filter(
        (batch) =>
          batch.ownerKind === 'enterprise' &&
          batch.ownerId === firm.enterpriseId &&
          batch.definitionId === definitionId &&
          batch.producedAt >= active.startedAt,
      );
      const byproductBatch = Object.values(industryStateOf(worldAfter).batches).find(
        (batch) =>
          batch.ownerKind === 'enterprise' &&
          batch.ownerId === firm.enterpriseId &&
          batch.byproductId === 'residue' &&
          batch.producedAt >= active.startedAt,
      );
      const batchOk =
        completed?.status === 'completed' &&
        completed.completedAt === active.endsAt &&
        outputMade > 0 &&
        byproductMade > 0 &&
        outputBatches.some((batch) => batch.quantity > 0) &&
        byproductBatch !== undefined &&
        byproductBatch.quantity > 0 &&
        (completed.outputBatchIds?.length ?? 0) > 0 &&
        (completed.byproductBatchIds?.length ?? 0) > 0;
      h.record(
        '到点完成批次：定义产物与副产品入企业库存/产业批次台账',
        batchOk,
        `完成=${completed?.status} 产物 +${outputMade} 副产品 +${byproductMade} 批次=${outputBatches.length}/${byproductBatch?.quantity ?? 0}`,
      );
      if (!batchOk)
        return { ok: false, step: '核对批次产物与副产品', reason: 'batch-output-mismatch' };
      const wearOk = toolAfter < toolBefore && Math.abs(toolAfter - toolAfterStart) < 1e-9;
      h.record(
        '工具磨损按批次真实记录且开工后不再重复扣',
        wearOk,
        `工具耐久 ${toolBefore} -> 开工 ${toolAfterStart} -> 完成 ${toolAfter}`,
      );
      if (!wearOk) return { ok: false, step: '核对工具磨损', reason: 'tool-wear-mismatch' };

      const workerCashAfter = h.agent(worker).balance;
      const firmCashAfter = h.enterprise('tofu').balance;
      const moneyAfter = h.moneySupply();
      const wage = workerCashAfter - workerCashBefore;
      const firmPaid = firmCashBefore - firmCashAfter;
      const payrollOk = wage > 0 && firmPaid >= wage && moneyAfter === moneyBefore;
      h.record(
        '雇工拿到工钱、企业付薪且全镇货币守恒',
        payrollOk,
        `雇工 +${wage / 100} 元 企业 -${firmPaid / 100} 元 货币总量 ${moneyBefore / 100} -> ${moneyAfter / 100} 元`,
      );
      return payrollOk
        ? { ok: true }
        : { ok: false, step: '核对工资与货币守恒', reason: 'payroll-not-conserved' };
    },
  },
  {
    id: 'w3.market-facts-visible-150-seven-days',
    domain: '城市生长',
    title:
      '150 人镇过 7 天：房东、租客、外来人、盖房人和店主在对应菜单与简报看到所在及相邻片区的挂牌/成交行情和生活开支（带日期、片区、面积、样本数，无数据写近期没有成交）；不改任何价格，钱守恒，重放一致',
    role: '房东 + 租客 + 名下无房居民 + 外来务工者 + 店主',
    count: 150,
    withoutLife: true,
    run: async (h) => {
      const state = () => h.runtime.state;
      const definition = h.runtime.townDefinition;
      const city = () => readW3CityProjection(state().world);
      const HOUR_MS = 3_600_000;
      const atHomeAdults = h.adultIds().filter((id) => {
        const location = h.agent(id).locationId;
        return location !== null && state().world.locations[location]?.kind === 'residence';
      });
      const registry = propertyRegistryOf(state().world);
      const titleHolders = new Set(
        Object.values(registry.records)
          .filter((record) => record.rightKind === 'building-title')
          .map((record) => record.holderId),
      );
      const landlord = atHomeAdults.find((id) => titleHolders.has(id));
      const nonTitle = atHomeAdults.filter((id) => !titleHolders.has(id));
      if (landlord === undefined || nonTitle.length === 0)
        return { ok: false, step: '找房东、租客和盖房人', reason: 'no-household-roles' };
      const tenant = nonTitle[0]!;
      const buyer = nonTitle[1] ?? nonTitle[0]!;
      const openingPrices = Object.fromEntries(
        Object.entries(city()?.rents ?? {})
          .filter(([, fact]) => fact.source === 'opening-slice')
          .map(([id, fact]) => [id, `${fact.monthlyRent}|${fact.floorAreaM2}|${fact.districtId}`]),
      );
      const landPriceSnapshot = JSON.stringify(
        (definition.w3?.landGrant?.parcels ?? []).map(
          (parcel) => `${parcel.parcelId}:${parcel.floorPrice}:${parcel.areaSqm}`,
        ),
      );
      const moneyBefore = h.moneySupply();

      const linesOf = (actorId: string) =>
        (
          h.runtime.context(actorId) as {
            readonly placeMenu?: { readonly lines?: readonly string[] };
          }
        ).placeMenu?.lines ?? [];

      const landlordLines = linesOf(landlord);
      const landlordLook = await h.look(landlord, { more: true });
      const landlordSees =
        landlordLines.some((line) => /住房行情/.test(line) && /住房租金/.test(line)) &&
        landlordLook.raw.includes('住房行情') &&
        landlordLines.some((line) => /近 7 天|近期没有成交/.test(line));
      h.record(
        '房东定租金时在菜单和简报看到所在及相邻片区的住房行情',
        landlordSees,
        landlordLines.find((line) => /住房行情/.test(line))?.slice(0, 180) ?? '未看到住房行情',
      );
      if (!landlordSees)
        return { ok: false, step: '房东看住房行情', reason: 'landlord-market-facts-missing' };

      const tenantLines = linesOf(tenant);
      const tenantSees = tenantLines.some(
        (line) => /住房行情/.test(line) && /住房租金/.test(line) && /㎡/.test(line),
      );
      h.record(
        '租客找房时在菜单和简报看到所在及相邻片区的住房租金行情',
        tenantSees,
        tenantLines.find((line) => /住房行情/.test(line))?.slice(0, 180) ?? '未看到住房行情',
      );
      if (!tenantSees)
        return { ok: false, step: '租客看住房行情', reason: 'tenant-market-facts-missing' };

      const buyerLines = linesOf(buyer);
      const buyerLook = await h.look(buyer, { app: '政务', more: true });
      const buyerSees =
        buyerLines.some(
          (line) =>
            /地块行情/.test(line) &&
            /宅基地/.test(line) &&
            /商用地/.test(line) &&
            /挂牌/.test(line) &&
            /近 7 天|近期没有成交/.test(line),
        ) &&
        buyerLook.raw.includes('地块行情') &&
        buyerLook.raw.includes('宅基地');
      h.record(
        '买房盖房时在简报和政务菜单看到宅基地、商用地挂牌/成交行情与房屋买卖',
        buyerSees,
        buyerLines.find((line) => /地块行情/.test(line))?.slice(0, 220) ?? '未看到地块行情',
      );
      if (!buyerSees)
        return { ok: false, step: '盖房人看地块行情', reason: 'buyer-market-facts-missing' };

      const owner = Object.values(state().world.enterprises)
        .filter((enterprise) => enterprise.status === 'active')
        .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))[0]?.ownerAgentId;
      if (owner !== undefined) {
        const ownerLook = await h.look(owner, { app: '组织', more: true });
        const ownerSees = ownerLook.raw.includes('铺面行情') && ownerLook.raw.includes('铺面租金');
        h.record(
          '店主在组织菜单看到所在及相邻片区的铺面租金行情',
          ownerSees,
          ownerSees ? '看到铺面行情' : ownerLook.raw.slice(0, 180),
        );
        if (!ownerSees)
          return { ok: false, step: '店主看铺面行情', reason: 'owner-market-facts-missing' };
      }

      const cohort = definition.w3?.migrantLabor;
      if (cohort === undefined)
        return { ok: false, step: '外来务工条款', reason: 'no-migrant-cohort' };
      const visitor = `${cohort.cohortId}-0001`;
      const brief = h.runtime.migrantInvoke(visitor, {
        requestId: 'market-facts-150-brief',
        operation: 'migrant.brief',
      });
      const briefData = (brief.data ?? {}) as {
        readonly marketFacts?: readonly string[];
        readonly livingCost?: readonly string[];
      };
      const marketText = (briefData.marketFacts ?? []).join('\n');
      const livingText = (briefData.livingCost ?? []).join('\n');
      const outsiderSees =
        brief.ok &&
        /住房租金/.test(marketText) &&
        /铺面租金/.test(marketText) &&
        /宅基地/.test(marketText) &&
        /商用地/.test(marketText) &&
        /挂牌/.test(marketText) &&
        /(近 7 天|近期没有成交)/.test(marketText) &&
        /生活开支/.test(livingText) &&
        /吃/.test(livingText) &&
        /住/.test(livingText) &&
        /水电/.test(livingText) &&
        /交通/.test(livingText) &&
        !/建议价|生活水平分|排名/.test(`${marketText}\n${livingText}`);
      h.record(
        '外来人考虑落脚时在简报看到所在及相邻片区的住房/铺面/地块行情和生活开支事实',
        outsiderSees,
        outsiderSees
          ? `${(briefData.marketFacts ?? []).length} 行行情 + 生活开支`
          : `${marketText}\n${livingText}`.slice(0, 240),
      );
      if (!outsiderSees)
        return {
          ok: false,
          step: '外来人看行情与生活开支',
          reason: 'migrant-market-facts-missing',
        };

      // Seven simulated days: the town runs its ordinary cadences without changing any price.
      for (let step = 0; step < 28; step += 1) h.advance(6 * HOUR_MS);
      const elapsedDays = state().world.clock.now / DAY_MS;
      const openingAfter = Object.fromEntries(
        Object.entries(city()?.rents ?? {})
          .filter(([id]) => openingPrices[id] !== undefined)
          .map(([id, fact]) => [id, `${fact.monthlyRent}|${fact.floorAreaM2}|${fact.districtId}`]),
      );
      const landPriceAfter = JSON.stringify(
        (definition.w3?.landGrant?.parcels ?? []).map(
          (parcel) => `${parcel.parcelId}:${parcel.floorPrice}:${parcel.areaSqm}`,
        ),
      );
      const pricesUnchanged =
        JSON.stringify(openingAfter) === JSON.stringify(openingPrices) &&
        landPriceAfter === landPriceSnapshot;
      h.record(
        '过 7 天：开局已提交的租金事实和各挂牌地价保持原价',
        pricesUnchanged && elapsedDays >= 6.99,
        `天数=${elapsedDays.toFixed(2)} 价格未改=${pricesUnchanged}`,
      );
      const composition = createEconomicCompositionPayload({
        projection: state().world,
        recordedAt: state().world.clock.now,
      }).composition;
      const domesticMoney =
        composition.agents +
        composition.enterprises +
        composition.treasury +
        composition.bank +
        (composition.collectives ?? 0) +
        (composition.estates ?? 0) +
        (composition.publicServices ?? 0);
      const bop = balanceOfPaymentsOfTown(h.dir);
      const moneyConserved =
        domesticMoney === h.moneySupply() &&
        bop.reconciliation.reconciled &&
        bop.reconciliation.residual === 0 &&
        bop.unclassified.count === 0;
      h.record(
        '过 7 天：国内账户合计等于货币总量、国际收支无残差且无未分类流水',
        moneyConserved,
        `之前=${moneyBefore / 100} 元 之后=${h.moneySupply() / 100} 元 账面=${domesticMoney / 100} 元 残差=${bop.reconciliation.residual} 未分类=${bop.unclassified.count}`,
      );
      const replay = h.replayIsExact();
      h.record('重放一致', replay, String(replay));
      return pricesUnchanged && moneyConserved && replay
        ? { ok: true }
        : {
            ok: false,
            step: '核对价格、货币守恒与重放',
            reason: `prices=${pricesUnchanged},money=${moneyConserved},replay=${replay}`,
          };
    },
  },
];
