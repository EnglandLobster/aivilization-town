/**
 * Deterministic end-to-end gen2 loops for W3 city growth and financial institutions (`county-g2`).
 *
 * Every loop drives scripted residents strictly through generation-2 menus and tools (`look`,
 * `do`, `go`, `say`, `propose`, `respond`, `give`, `appeal`, `habit`, `note`, `wait`) — plus
 * `migrantInvoke` for a migrant's own light session — and asserts money and material conservation.
 */
import {
  landFundBalance,
  propertyRegistryOf,
  readW3CityProjection,
  w3PropertyStateOf,
} from '@aivilization/world';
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

/** Elect a resident to an office (`镇长` or `法官`) strictly through the `政务` app. */
export async function electOffice(
  h: Gen2Harness,
  officeTitle: '镇长' | '法官',
  candidate: string,
): Promise<{ readonly ok: boolean; readonly reason?: string }> {
  const officeId = officeTitle === '镇长' ? 'mayor' : 'judge';
  const current =
    h.runtime.state.world.publicGovernance?.authority.offices?.seats[officeId]?.holder;
  if (current !== undefined && current.until > h.runtime.state.world.clock.now) {
    return { ok: true };
  }
  const stand = await h.pickAndDo(candidate, {
    step: `政务 App 参选${officeTitle}`,
    app: '政务',
    more: true,
    match: new RegExp(`^参选${officeTitle}`, 'u'),
  });
  if (!stand.ok) return { ok: false, reason: `stand-${officeId}-failed` };
  const voters = h
    .adultIds()
    .filter((id) => id !== candidate)
    .slice(0, 6);
  for (const voter of voters) {
    const voted = await h.pickAndDo(voter, {
      step: `${voter} 投${officeTitle}票`,
      app: '政务',
      more: true,
      match: new RegExp(`投票选 .*（${candidate}）当${officeTitle}`, 'u'),
    });
    if (!voted.ok) return { ok: false, reason: `vote-${officeId}-failed` };
  }
  const seat = h.runtime.state.world.publicGovernance?.authority.offices?.seats[officeId];
  if (seat === undefined) return { ok: false, reason: `no-seat:${officeId}` };
  h.advanceTo(seat.electionClosesAt + 60_000);
  const holder =
    h.runtime.state.world.publicGovernance?.authority.offices?.seats[officeId]?.holder?.residentId;
  return holder === candidate ? { ok: true } : { ok: false, reason: `holder-mismatch:${holder}` };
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
    id: 'w3.migrant-naturalization',
    domain: '城市生长',
    title:
      '外来务工者到镇 → 居民雇佣并出租续租房屋 → 未满条件时简报提示未达标并拒绝入籍 → 满条件后简报显示达标并落户（naturalization.claim）→ 钱包 1:1 转入国内现金并以二代居民行动',
    role: '外来务工者（轻量会话）+ 雇主 / 房东',
    // Keep the exact same naturalization engine and objective conditions, with a 2-day residency
    // window in this loop definition so CI completes in seconds instead of simulating 365 days.
    customizeDefinition: (def) => ({
      ...def,
      w3: {
        ...def.w3!,
        naturalization: {
          ...def.w3!.naturalization!,
          minimumResidentDays: 2,
          minimumEmployedDays: 1,
        },
      },
    }),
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

      const pay = await h.pickAndDo(host, {
        step: '雇主发薪入外来者钱包',
        app: '职场',
        more: true,
        match: /^给外来务工的 /u,
        quantity: '5',
      });
      if (!pay.ok) return { ok: false, step: '雇主发薪入外来者钱包', reason: 'pay-failed' };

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

      // Advance past minimumResidentDays (2 days) while housing is lawfully paid through.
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
          match: new RegExp(`^从外地买 ${commodity}，`, 'u'),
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
];
