/**
 * Deterministic end-to-end gen2 loops for commons (P1-7), standing crops (P2-2), and outwork.
 *
 * Every loop drives scripted residents strictly through generation-2 menus and tools (`look`,
 * `do`, `go`, `say`, `propose`, `respond`, `give`, `appeal`, `habit`, `note`, `wait`) and asserts
 * physical and accounting conservation.
 */
import {
  OUTWORK_VERSION,
  readLeisureState,
  readOutworkByAgent,
  readStandingCrops,
  readW2bProjection,
} from '@aivilization/world';
import { balanceOfPaymentsOfTown, createEconomicCompositionPayload } from '@aivilization/worker';
import type { Gen2LoopDefinition } from './gen2LoopAudit';
import { advanceUntil, electOffice, ensureFundsViaGive } from './gen2W3Loops';

const DAY_MS = 86_400_000;

export const GEN2_COMMONS_OUTWORK_LOOPS: readonly Gen2LoopDefinition[] = [
  {
    id: 'commons.harvest-regenerate-deplete-and-rules',
    domain: '公地资源',
    title: '林地渔场采集、定时再生、枯竭与镇上定限额收费（P1-7）',
    role: '普通居民 + 镇长',
    run: async (h) => {
      const adults = h.adultIds();
      const harvester = adults[0]!;
      const mayor = adults[1]!;
      // A scripted resident who is asleep when the next trip is requested is only free when the
      // sleep ends; wait that out first so the trip's own clock window is not eaten by sleep.
      const waitUntilFree = (actorId: string) => {
        const availableAt =
          h.runtime.state.world.activityTimeByAgent?.[actorId]?.availableAt ??
          h.runtime.state.world.clock.now;
        if (availableAt > h.runtime.state.world.clock.now) advanceUntil(h, availableAt + 60_000);
      };

      // 1. Walk to 北坡林地 (county-woodlot), survey and harvest in open mode.
      const toWood = await h.goAndArrive(harvester, 'county-woodlot');
      if (!toWood.ok)
        return { ok: false, step: '前往北坡林地', reason: toWood.reason ?? 'go-failed' };

      const surveyWood1 = await h.pickAndDo(harvester, {
        step: '勘查北坡林地原木余量',
        match: /^勘查此地原木余量/u,
      });
      if (!surveyWood1.ok) return { ok: false, step: '勘查林地', reason: 'survey-woodlot-failed' };

      const woodBefore = h.agent(harvester).inventory['原木'] ?? 0;
      const stockBefore = readW2bProjection(h.runtime.state.world)?.commons?.stock[
        'parcel-commons-woodlot/原木'
      ]?.stock;
      if (stockBefore === undefined || stockBefore < 300)
        return { ok: false, step: '核对林地开局余量', reason: `stock=${String(stockBefore)}` };

      const chop = await h.pickAndDo(harvester, {
        step: '开放模式下砍伐原木（20 工份）',
        match: /^在此砍伐原木/u,
        quantity: '20',
      });
      if (!chop.ok) return { ok: false, step: '砍伐原木', reason: 'harvest-woodlot-failed' };

      const woodAfter = h.agent(harvester).inventory['原木'] ?? 0;
      const stockAfterChop = readW2bProjection(h.runtime.state.world)?.commons?.stock[
        'parcel-commons-woodlot/原木'
      ]?.stock;
      const harvestedWood = woodAfter - woodBefore;
      if (
        !(harvestedWood > 0) ||
        stockAfterChop === undefined ||
        Math.abs(stockBefore - stockAfterChop - harvestedWood) > 1e-6
      )
        return {
          ok: false,
          step: '核对林地采集守恒',
          reason: `before=${stockBefore}, after=${String(stockAfterChop)}, invDelta=${harvestedWood}`,
        };
      h.record(
        '林地开放采集且实物守恒',
        true,
        `砍得原木 ${harvestedWood.toFixed(2)}，余量 ${stockBefore.toFixed(1)} -> ${stockAfterChop.toFixed(1)}`,
      );

      // 2. Advance across midnight and verify automatic timed regeneration.
      const nextMidnight =
        (Math.floor(h.runtime.state.world.clock.now / DAY_MS) + 1) * DAY_MS + 60_000;
      advanceUntil(h, nextMidnight);
      const surveyWood2 = await h.pickAndDo(harvester, {
        step: '次日勘查林地验证定时再生',
        match: /^勘查此地原木余量/u,
      });
      if (!surveyWood2.ok)
        return { ok: false, step: '次日勘查林地', reason: 'survey-regen-failed' };
      const stockAfterRegen = readW2bProjection(h.runtime.state.world)?.commons?.stock[
        'parcel-commons-woodlot/原木'
      ]?.stock;
      if (stockAfterRegen === undefined || !(stockAfterRegen > stockAfterChop))
        return {
          ok: false,
          step: '核对林地定时再生',
          reason: `afterChop=${stockAfterChop}, afterRegen=${String(stockAfterRegen)}`,
        };
      h.record(
        '林地跨日自动再生',
        true,
        `余量 ${stockAfterChop.toFixed(1)} -> ${stockAfterRegen.toFixed(1)}`,
      );

      // 3. Travel to 河沿鱼塘 (county-fishpond) across town: over an hour on foot, so auto rides the
      // bus from the west district stop to the old town centre and walks the rest.
      waitUntilFree(harvester);
      const toPond = await h.goAndArrive(harvester, 'county-fishpond', 'auto');
      if (!toPond.ok)
        return { ok: false, step: '前往河沿鱼塘', reason: toPond.reason ?? 'go-failed' };

      const fishBefore = h.agent(harvester).inventory['鱼'] ?? 0;
      for (let i = 0; i < 4; i += 1) {
        const fish = await h.pickAndDo(harvester, {
          step: `渔场高强度捕鱼第 ${i + 1} 次`,
          match: /^在此捕鱼/u,
          quantity: '24',
        });
        if (!fish.ok)
          return { ok: false, step: '渔场捕鱼', reason: `fish-harvest-${i + 1}-failed` };
        // Advance 1 minute between repeated calls.
        advanceUntil(h, h.runtime.state.world.clock.now + 60_000);
      }
      const fishAfter = h.agent(harvester).inventory['鱼'] ?? 0;
      const pondDepleted = readW2bProjection(h.runtime.state.world)?.commons?.stock[
        'parcel-commons-fishpond/鱼'
      ]?.stock;
      if (!(fishAfter > fishBefore) || pondDepleted === undefined || !(pondDepleted < 40))
        return {
          ok: false,
          step: '核对渔场过度捕捞跌破临界余量',
          reason: `fishDelta=${fishAfter - fishBefore}, pondStock=${String(pondDepleted)}`,
        };
      h.record(
        '渔场过度捕捞跌破临界值',
        true,
        `捕得鱼 ${(fishAfter - fishBefore).toFixed(2)} 公斤，余量降至 ${pondDepleted.toFixed(2)}（< 40 临界线）`,
      );

      // Advance 2 more days: depleted pond below criticalStock must NOT regenerate.
      advanceUntil(h, h.runtime.state.world.clock.now + 2 * DAY_MS);
      const pondAfterWait = readW2bProjection(h.runtime.state.world)?.commons?.stock[
        'parcel-commons-fishpond/鱼'
      ]?.stock;
      if (pondAfterWait === undefined || Math.abs(pondAfterWait - pondDepleted) > 1e-6)
        return {
          ok: false,
          step: '核对枯竭后停止再生',
          reason: `depleted=${pondDepleted}, after2Days=${String(pondAfterWait)}`,
        };
      h.record(
        '枯竭公地跨日不再再生',
        true,
        `2 天后鱼塘余量仍为 ${pondAfterWait.toFixed(2)}（未恢复）`,
      );

      // 4. Elect mayor and enact metered rule (quota=15, fee=20元, deposit=50元) on woodlot via 政务.
      const elected = await electOffice(h, '镇长', mayor);
      if (!elected.ok)
        return { ok: false, step: '选举镇长', reason: elected.reason ?? 'elect-mayor-failed' };

      const setRule = await h.pickAndDo(mayor, {
        step: '镇长在政务设定林地为持证限额收费',
        app: '政务',
        more: true,
        match: /^设定公地「北坡林地」（原木）为持证限额采集/u,
        amount: '20元',
        quantity: '15',
      });
      if (!setRule.ok)
        return { ok: false, step: '设定林地规则', reason: 'set-commons-rule-failed' };
      // If officeNotice is enabled, wait out the published notice period so the rule takes effect.
      const pendingRuleAct = Object.values(
        h.runtime.state.world.publicGovernance?.authority.offices?.acts ?? {},
      ).find((act) => act.action.kind === 'set-commons-rules' && act.status === 'pending-notice');
      if (pendingRuleAct?.effectiveAt !== undefined)
        advanceUntil(h, pendingRuleAct.effectiveAt + 60_000);

      // 5. Harvester travels back to woodlot (auto rides back across town): cannot harvest without
      // licence, buys licence (fee -> treasury, deposit -> custody), then harvests.
      waitUntilFree(harvester);
      const backToWood = await h.goAndArrive(harvester, 'county-woodlot', 'auto');
      if (!backToWood.ok)
        return { ok: false, step: '返回北坡林地', reason: backToWood.reason ?? 'go-failed' };

      const menuBeforeLicense = await h.look(harvester, { more: true });
      const hasHarvestBeforeLicense = menuBeforeLicense.items.some((item) =>
        /^在此砍伐原木/u.test(item.label),
      );
      if (hasHarvestBeforeLicense)
        return {
          ok: false,
          step: '持证模式下未办证不应列出砍伐',
          reason: 'unlicensed-harvest-shown',
        };
      h.record('持证模式下未领证隐藏采集入口', true, '此地仅显示勘查与办理许可');

      const funded = await ensureFundsViaGive(h, harvester, 10_000);
      if (!funded) return { ok: false, step: '确保办证资金', reason: 'insufficient-funds' };

      const supplyBefore = h.moneySupply();
      const treasuryBefore = h.runtime.state.world.treasury ?? 0;
      const pocketBefore = h.agent(harvester).balance;

      const license = await h.pickAndDo(harvester, {
        step: '办理北坡林地采集许可（交费 20 元、押金 50 元）',
        more: true,
        match: /^办理此地原木采集许可/u,
      });
      if (!license.ok) return { ok: false, step: '办理采集许可', reason: 'license-failed' };

      const supplyAfter = h.moneySupply();
      const treasuryAfter = h.runtime.state.world.treasury ?? 0;
      const pocketAfter = h.agent(harvester).balance;
      if (
        Math.abs(supplyAfter - supplyBefore) > 1e-6 ||
        treasuryAfter - treasuryBefore !== 2_000 ||
        pocketBefore - pocketAfter !== 7_000
      )
        return {
          ok: false,
          step: '核对办证收费与押金守恒',
          reason: `supply:${supplyBefore}->${supplyAfter}, treasury:+${treasuryAfter - treasuryBefore}, pocket:-${pocketBefore - pocketAfter}`,
        };
      h.record(
        '办证收费入国库、押金托管且货币总量守恒',
        true,
        `国库 +20 元，个人 -70 元（含 50 元托管押金），货币总量不变`,
      );

      const licensedChop = await h.pickAndDo(harvester, {
        step: '持证砍伐原木',
        match: /^在此砍伐原木/u,
        quantity: '2',
      });
      if (!licensedChop.ok)
        return { ok: false, step: '持证砍伐原木', reason: 'licensed-harvest-failed' };
      const commonsState = readW2bProjection(h.runtime.state.world)?.commons;
      const totalMeasurements = Object.values(commonsState?.access.measurements ?? {}).reduce(
        (sum, list) => sum + list.length,
        0,
      );
      if (totalMeasurements < 1)
        return { ok: false, step: '核对持证计量记录', reason: 'no-measurement-recorded' };
      h.record('持证采集并写入计量台账', true, `已记 ${totalMeasurements} 条计量记录`);
      return { ok: true };
    },
  },
  {
    id: 'agriculture.standing-crops-harvest-and-spoil',
    domain: '生产者',
    title:
      '开局在田作物落到农田 → 到期设收割工序+排班雇工自动收割入库 → 未收余量逾期烂在地里（P2-2）',
    role: '丰收合作社老板 + 雇工',
    run: async (h) => {
      const farm = h.enterprise('farm-coop');
      const owner = farm.ownerAgentId;
      const worker = farm.employeeAgentIds[0]!;
      const crops = Object.values(readStandingCrops(h.runtime.state.world) ?? {});
      const veg = crops.find(
        (c) =>
          c.enterpriseId === 'farm-coop' &&
          c.commodity === '蔬菜' &&
          c.locationId === 'farm-fields',
      );
      if (veg === undefined)
        return { ok: false, step: '核对开局在田蔬菜落到农田', reason: 'no-opening-veg-crop' };
      h.record(
        '开局在田作物落到丰收合作社农田',
        veg.status === 'growing',
        `${veg.cropId}（${veg.commodity} ${veg.expectedQuantity} 公斤，第 ${veg.readyAt / DAY_MS} 天成熟，第 ${veg.spoilAt / DAY_MS} 天烂在地里）`,
      );
      if (veg.status !== 'growing')
        return { ok: false, step: '开局作物应处于生长中', reason: `status=${veg.status}` };

      // 1. Before maturity: 组织 must NOT offer harvesting 蔬菜 yet.
      const earlyOrg = await h.look(owner, { app: '组织', more: true });
      const earlyOffer = earlyOrg.items.some((item) => /收割在田蔬菜/u.test(item.label));
      if (earlyOffer)
        return { ok: false, step: '未成熟前不应允许设收割工序', reason: 'early-harvest-shown' };
      h.record('未成熟前不能收割', true, '组织菜单显示生长中，无收割句柄');

      // 2. Advance to Day 30 06:00 (after midnight cadence matures the crop at Day 30 00:00).
      advanceUntil(h, veg.readyAt + 6 * 3_600_000);
      const vegReady = readStandingCrops(h.runtime.state.world)?.[veg.cropId];
      if (vegReady?.status !== 'ready')
        return {
          ok: false,
          step: '核对到期自动成熟',
          reason: `status=${String(vegReady?.status)}`,
        };
      h.record(
        '到期自动成熟可收',
        true,
        `${veg.cropId} 状态变为 ready，待收 ${vegReady.remainingQuantity} 公斤`,
      );

      // 3. Owner switches farm-coop's line to harvest standing 蔬菜 and schedules employee shift.
      const setLine = await h.pickAndDo(owner, {
        step: '合作社老板在组织改做「收割在田蔬菜」',
        app: '组织',
        more: true,
        match: new RegExp(`^让${farm.name}改做 收割在田蔬菜`, 'u'),
      });
      if (!setLine.ok)
        return { ok: false, step: '设定收割工序', reason: 'set-harvest-line-failed' };

      const proposeShift = await h.pickAndDo(owner, {
        step: '老板给雇工排班 08:00-12:00 收割',
        app: '组织',
        more: true,
        match: new RegExp(`给 .*（${worker}）排班`, 'u'),
        when: '08:00-12:00',
      });
      const shiftRef = (proposeShift.outcome?.parsed?.data as { proposed?: string } | undefined)
        ?.proposed;
      if (!proposeShift.ok || shiftRef === undefined)
        return { ok: false, step: '给雇工排班', reason: 'shift-propose-failed' };
      const acceptShift = await h.g2(worker, 'respond', { ref: shiftRef, answer: 'accept' });
      if (!acceptShift.ok)
        return { ok: false, step: '雇工答应排班', reason: acceptShift.error ?? 'accept-failed' };

      // Ensure worker is rested and fed on Day 30 before Day 31's 08:00-12:00 shift runs.
      const workerHome = h.agent(worker).residenceLocationId;
      if (workerHome !== undefined && workerHome !== null) {
        const toHome = await h.goAndArrive(worker, workerHome);
        if (!toHome.ok)
          return { ok: false, step: '雇工回住处休息', reason: toHome.reason ?? 'go-home-failed' };
      }
      for (let i = 0; i < 3; i += 1) {
        const menu = await h.look(worker, { more: true });
        const eatItem = menu.items.find((item) => /^吃自己的 /u.test(item.label));
        if (eatItem === undefined) break;
        await h.g2(worker, 'do', { handle: eatItem.handle });
      }
      const sleepMenu = await h.look(worker, { more: true });
      const sleepItem = sleepMenu.items.find((item) => /^在这里睡觉/u.test(item.label));
      if (sleepItem !== undefined) {
        await h.g2(worker, 'do', { handle: sleepItem.handle, quantity: '8' });
        advanceUntil(h, h.runtime.state.world.clock.now + 9 * 3_600_000);
      }

      const invBefore = h.enterprise('farm-coop').inventory['蔬菜'] ?? 0;
      const seqBefore = h.runtime.state.worldSequence;
      const remBefore = readStandingCrops(h.runtime.state.world)![veg.cropId]!.remainingQuantity;
      const wagesBefore = h.enterprise('farm-coop').cumulativeWages;

      // Advance 36 hours so the scheduled shift habit runs automatically and harvests into inventory.
      advanceUntil(h, h.runtime.state.world.clock.now + 36 * 3_600_000);

      const invAfter = h.enterprise('farm-coop').inventory['蔬菜'] ?? 0;
      const remAfter = readStandingCrops(h.runtime.state.world)![veg.cropId]!.remainingQuantity;
      // perishable-loss-v1: vegetables in the farm's stock lose a share each midnight; what spoiled
      // in the window was harvested all the same.
      const harvested =
        invAfter - invBefore + h.spoiledSince(seqBefore, 'enterprise', 'farm-coop', '蔬菜');
      const deducted = remBefore - remAfter;
      const wagesPaid = h.enterprise('farm-coop').cumulativeWages - wagesBefore;

      if (!(harvested > 0) || Math.abs(harvested - deducted) > 1e-6 || !(wagesPaid > 0))
        return {
          ok: false,
          step: '核对排班雇工自动收割入库与工钱',
          reason: `harvested=${harvested}, deducted=${deducted}, wagesPaid=${wagesPaid}`,
        };
      h.record(
        '排班雇工自动收割入库且实物守恒',
        true,
        `蔬菜入库 +${harvested} 公斤，田间余量 ${remBefore} -> ${remAfter}，合作社发工钱 ${wagesPaid / 100} 元`,
      );

      // 4. Switch line back off harvest so remaining standing crop is left unharvested, advance past spoilAt.
      const switchBack = await h.pickAndDo(owner, {
        step: '老板改回常规农活（余下蔬菜不收）',
        app: '组织',
        more: true,
        match: new RegExp(`^让${farm.name}改做 稻谷`, 'u'),
      });
      if (!switchBack.ok)
        return { ok: false, step: '改回常规农活', reason: 'switch-back-line-failed' };

      const invBeforeSpoil = h.enterprise('farm-coop').inventory['蔬菜'] ?? 0;
      const seqBeforeSpoil = h.runtime.state.worldSequence;
      advanceUntil(h, veg.spoilAt + 6 * 3_600_000);
      const vegSpoiled = readStandingCrops(h.runtime.state.world)?.[veg.cropId];
      const invAfterSpoil = h.enterprise('farm-coop').inventory['蔬菜'] ?? 0;
      if (
        vegSpoiled?.status !== 'spoiled' ||
        vegSpoiled.remainingQuantity !== 0 ||
        Math.abs(
          invAfterSpoil +
            h.spoiledSince(seqBeforeSpoil, 'enterprise', 'farm-coop', '蔬菜') -
            invBeforeSpoil,
        ) > 1e-6
      )
        return {
          ok: false,
          step: '核对未收余量逾期烂在地里',
          reason: `status=${String(vegSpoiled?.status)}, rem=${String(vegSpoiled?.remainingQuantity)}, inv:${invBeforeSpoil}->${invAfterSpoil}`,
        };
      h.record(
        '未收余量逾期烂在地里且不入库',
        true,
        `${veg.cropId} 状态变为 spoiled，余量归 0，没有收进库存（库存 ${invBeforeSpoil} -> ${invAfterSpoil} 公斤只是存着的菜每天坏掉的那部分）`,
      );
      return { ok: true };
    },
  },
  {
    id: 'outwork.depart-earn-remit-and-return',
    domain: '劳动力',
    title:
      '本镇失业成年人决定去外地打工（扣路费出镇）→ 离镇期间不在镇上、家人照常过日子 → 外地日结工钱直接进本人账户 → 人在外地用普通转账给家人寄钱 → 到期坐车回镇并恢复镇内生活',
    role: '失业成年居民 + 同户家人',
    run: async (h) => {
      const agreements = h.runtime.state.agreements;
      const hasOpenDebt = (id: string) =>
        Object.values(agreements?.obligations ?? {}).some(
          (obligation) => obligation.debtorId === id && obligation.status === 'open',
        );
      const owners = new Set(
        Object.values(h.runtime.state.world.enterprises).map((firm) => firm.ownerAgentId),
      );
      const adultUnemployed = Object.values(h.runtime.state.world.agents)
        .filter(
          (a) =>
            a.job === null &&
            a.balance >= 3_500 &&
            h.runtime.state.lifeCourse?.residents[a.agentId]?.stage === 'adult' &&
            !hasOpenDebt(a.agentId) &&
            !owners.has(a.agentId),
        )
        .sort((a, b) => a.agentId.localeCompare(b.agentId));

      const hhState = h.runtime.state.households;
      const relatedIdsOf = (actorId: string): string[] => {
        if (hhState === undefined) return [];
        const rel = new Set<string>();
        for (const k of Object.values(hhState.kin))
          if (k.status === 'active' && k.memberIds.includes(actorId))
            for (const id of k.memberIds) if (id !== actorId) rel.add(id);
        for (const p of Object.values(hhState.partnerships))
          if (p.status === 'active' && p.memberIds.includes(actorId))
            for (const id of p.memberIds) if (id !== actorId) rel.add(id);
        return [...rel].sort();
      };
      let migrant: string | undefined;
      let familyMember: string | undefined;
      for (const candidate of adultUnemployed) {
        const kin = relatedIdsOf(candidate.agentId).find(
          (id) =>
            h.runtime.state.world.agents[id] !== undefined &&
            h.runtime.state.lifeCourse?.residents[id]?.stage !== 'infant',
        );
        if (kin !== undefined) {
          migrant = candidate.agentId;
          familyMember = kin;
          break;
        }
      }
      if (migrant === undefined || familyMember === undefined) {
        migrant = adultUnemployed[0]?.agentId;
        familyMember = Object.keys(h.runtime.state.world.agents).find((id) => id !== migrant);
      }
      if (migrant === undefined || familyMember === undefined)
        return { ok: false, step: '寻找失业成年居民与家人', reason: 'no-eligible-migrant' };

      const terms = h.runtime.manifest.townDefinition?.gen2?.outwork;
      const dest = terms?.destinations.find((entry) => entry.id === 'prefecture-factory');
      if (terms === undefined || dest === undefined)
        return { ok: false, step: '读取外出务工条款', reason: 'no-outwork-terms' };
      if (terms.version !== OUTWORK_VERSION)
        return { ok: false, step: '读取外出务工条款', reason: 'expected-outwork-v2' };
      const netDaily = dest.dailyWageCents - dest.dailyLivingCostCents;
      const stayDays = 5;
      if (stayDays < dest.minStayDays || stayDays > dest.maxStayDays)
        return { ok: false, step: '确定外出天数', reason: 'stay-out-of-range' };

      // 0. An eligible unemployed resident sees the outside-work facts in the wake brief without
      // opening 外地 first, in definition order and without ranking/recommendation. v2 has no
      // remittance fee to list.
      const wake = await h.look(migrant, { more: true });
      const allNames = terms.destinations
        .filter((entry) => h.agent(migrant).balance >= entry.oneWayFareCents)
        .map((entry) => entry.name);
      if (
        !wake.raw.includes('外出打工（在「外地」App 菜单里看') ||
        allNames.some((name) => !wake.raw.includes(name)) ||
        wake.raw.includes('汇款费')
      )
        return { ok: false, step: '简报里看到外出打工事实', reason: 'no-outwork-in-wake-brief' };
      h.record(
        '简报里看到外出打工事实（按定义顺序，不推荐，无专门汇款费）',
        true,
        `简报里有外出打工路：${allNames.join('、')}`,
      );

      const migrantStartBal = h.agent(migrant).balance;
      const supplyBeforeDepart = h.runtime.state.world.moneySupply;

      // 1. Migrant opens 外地, picks 地级市电子厂 for 5 days.
      const depart = await h.pickAndDo(migrant, {
        step: '居民在「外地」决定去地级市电子厂打工 5 天',
        app: '外地',
        more: true,
        match: /^去外地打工：地级市电子厂/u,
        quantity: String(stayDays),
      });
      if (!depart.ok) return { ok: false, step: '动身去外地打工', reason: 'depart-failed' };

      const recDeparting = readOutworkByAgent(h.runtime.state.world)?.[migrant];
      const balAfterDepart = h.agent(migrant).balance;
      const supplyAfterDepart = h.runtime.state.world.moneySupply;
      if (
        recDeparting?.phase !== 'departing' ||
        recDeparting.stayDays !== stayDays ||
        recDeparting.version !== OUTWORK_VERSION ||
        recDeparting.outsideBalanceCents !== undefined ||
        migrantStartBal - balAfterDepart !== dest.oneWayFareCents ||
        supplyBeforeDepart - supplyAfterDepart !== dest.oneWayFareCents
      )
        return {
          ok: false,
          step: '核对出镇路费扣款与货币流出守恒',
          reason: `version=${String(recDeparting?.version)}, phase=${String(recDeparting?.phase)}, balDelta=${balAfterDepart - migrantStartBal}, supplyDelta=${supplyAfterDepart - supplyBeforeDepart}`,
        };
      h.record(
        '出镇路费与外部流出账实一致',
        true,
        `${migrant} 付路费 ${dest.oneWayFareCents / 100} 元去地级市电子厂 ${stayDays} 天，镇内货币供应准确 -${dest.oneWayFareCents / 100} 元`,
      );

      // 2. While away: 此地 shows away status with 0 in-town actions; family at home continues normal life.
      const awayHere = await h.look(migrant, { more: true });
      const awayBlocked = await h.g2(migrant, 'go', { to: 'county-square' });
      const familyHere = await h.look(familyMember, { more: true });
      if (awayHere.items.length !== 0 || awayBlocked.ok || familyHere.items.length === 0)
        return {
          ok: false,
          step: '核对离镇隔离与家人照常在镇上生活',
          reason: `awayItems=${awayHere.items.length}, awayMoveOk=${String(awayBlocked.ok)}, familyItems=${familyHere.items.length}`,
        };
      h.record(
        '离镇期间不在镇上活动且家人照常过日子',
        true,
        `${migrant} 此地菜单为空且不能在镇内走动；家人 ${familyMember} 此地有 ${familyHere.items.length} 项正常活动`,
      );

      // 3. Advance 3 days (72h): migrant arrives (+4h) and settles 2 working days (+28h, +52h)
      // straight into the migrant's own account.
      const startNow = h.runtime.state.world.clock.now;
      advanceUntil(h, startNow + 3 * DAY_MS);
      const expectedWages = 2 * netDaily;
      const expectedBal = migrantStartBal + expectedWages - dest.oneWayFareCents;
      const recWorking = readOutworkByAgent(h.runtime.state.world)?.[migrant];
      if (
        recWorking?.phase !== 'working' ||
        recWorking.settledDays !== 2 ||
        recWorking.version !== OUTWORK_VERSION ||
        h.agent(migrant).balance !== expectedBal
      )
        return {
          ok: false,
          step: '核对外地到达并按日结算净工资进本人账户',
          reason: `phase=${String(recWorking?.phase)}, settledDays=${String(recWorking?.settledDays)}, bal=${h.agent(migrant).balance}, expectedBal=${expectedBal}`,
        };
      h.record(
        '外地按日结算净工资直接进本人账户（食宿照实扣）',
        true,
        `已结 ${recWorking.settledDays}/${recWorking.stayDays} 天，每天净 ${netDaily / 100} 元（日薪 ${dest.dailyWageCents / 100} 减食宿 ${dest.dailyLivingCostCents / 100}），本人账户 ${expectedBal / 100} 元，镇内货币供应准确 +${expectedWages / 100} 元`,
      );

      // 4. Away 外地 menu has only early return: money sent home is an ordinary transfer.
      const awayMenu = await h.look(migrant, { app: '外地', more: true });
      const remitHandles = awayMenu.items.filter((item) => /汇钱|汇款|remit/iu.test(item.label));
      const hasReturn = awayMenu.items.some((item) => /^提前动身回镇/u.test(item.label));
      if (!awayMenu.ok || !hasReturn || remitHandles.length > 0)
        return {
          ok: false,
          step: '核对「外地」菜单不再有专门汇款入口',
          reason: `return=${String(hasReturn)}, remitHandles=${remitHandles.length}`,
        };
      h.record(
        '在外地菜单只剩提前回镇，寄钱回家走普通转账',
        true,
        `外地菜单 ${awayMenu.items.length} 项：${awayMenu.items.map((item) => item.label.slice(0, 18)).join('、')}`,
      );

      const balanceNow = h.agent(migrant).balance;
      const transferAmount =
        Math.floor(Math.min(10_000, Math.max(0, balanceNow - dest.oneWayFareCents - 100)) / 100) *
        100;
      if (transferAmount <= 0)
        return { ok: false, step: '确定给家人转账金额', reason: 'no-transfer-amount' };
      const familyBalBefore = h.agent(familyMember).balance;
      const migrantBalBeforeTransfer = h.agent(migrant).balance;
      const supplyBeforeTransfer = h.runtime.state.world.moneySupply;
      const transfer = await h.g2(migrant, 'give', {
        to: familyMember,
        amount: `${transferAmount / 100} 元`,
        note: '打工寄钱回家',
      });
      h.record(
        `在外地用普通转账给 ${familyMember} 寄 ${transferAmount / 100} 元`,
        transfer.ok,
        transfer.ok
          ? `give -> ${transfer.capability ?? 'payment'}`
          : (transfer.error ?? transfer.raw),
      );
      if (!transfer.ok) return { ok: false, step: '外地给家人转账', reason: 'transfer-failed' };
      const familyBalAfter = h.agent(familyMember).balance;
      const supplyAfterTransfer = h.runtime.state.world.moneySupply;
      const recAfterTransfer = readOutworkByAgent(h.runtime.state.world)?.[migrant];
      if (
        familyBalAfter - familyBalBefore !== transferAmount ||
        h.agent(migrant).balance - migrantBalBeforeTransfer !== -transferAmount ||
        supplyAfterTransfer !== supplyBeforeTransfer ||
        recAfterTransfer === undefined
      )
        return {
          ok: false,
          step: '核对普通转账到家人且镇内货币总量不变',
          reason: `familyDelta=${familyBalAfter - familyBalBefore}, migrantDelta=${h.agent(migrant).balance - migrantBalBeforeTransfer}, supplyDelta=${supplyAfterTransfer - supplyBeforeTransfer}`,
        };
      h.record(
        '家人收到打工转账，只是镇内居民间转账不改变货币总量',
        true,
        `家人 ${familyMember} +${transferAmount / 100} 元，${migrant} -${transferAmount / 100} 元，镇内货币供应不变（仍 ${supplyAfterTransfer / 100} 元，不重复记外来收入）`,
      );

      // 5. Advance past plannedReturnDepartAt + return travel -> pays the return fare from the
      // migrant's own account and returns to county-gate.
      const recBeforeReturn = readOutworkByAgent(h.runtime.state.world)?.[migrant];
      if (recBeforeReturn === undefined)
        return { ok: false, step: '读取返程条款', reason: 'missing-outwork-record' };
      const remainingNet = (stayDays - recBeforeReturn.settledDays) * netDaily;
      const migrantBalBeforeReturn = h.agent(migrant).balance;
      advanceUntil(
        h,
        recBeforeReturn.plannedReturnDepartAt + recBeforeReturn.oneWayTravelMs + 3_600_000,
      );
      const recAfterReturn = readOutworkByAgent(h.runtime.state.world)?.[migrant];
      const migrantAfter = h.agent(migrant);
      const balanceDelta = migrantAfter.balance - migrantBalBeforeReturn;
      const supplyAfterReturn = h.runtime.state.world.moneySupply;
      const expectedBalanceDelta = remainingNet - dest.oneWayFareCents;
      const backHere = await h.look(migrant, { more: true });
      if (
        recAfterReturn !== undefined ||
        migrantAfter.locationId !== 'county-gate' ||
        balanceDelta !== expectedBalanceDelta ||
        backHere.items.length === 0
      )
        return {
          ok: false,
          step: '核对到期坐车回镇、回程路费实扣并恢复镇内生活',
          reason: `stillAway=${String(recAfterReturn !== undefined)}, loc=${String(migrantAfter.locationId)}, balanceDelta=${balanceDelta}, expected=${expectedBalanceDelta}, hereItems=${backHere.items.length}`,
        };
      const totalSupplyDelta = supplyAfterReturn - supplyBeforeDepart;
      const expectedTotalSupplyDelta = stayDays * netDaily - 2 * dest.oneWayFareCents;
      const outworkWageEvents = h.runtime.journal
        .readCommits(1, h.runtime.journal.commitCount)
        .flatMap((commit) => commit.worldEvents ?? [])
        .filter(
          (event) =>
            event.type === 'ResidentOutworkWageSettled' && event.payload.agentId === migrant,
        );
      if (outworkWageEvents.length !== stayDays)
        return {
          ok: false,
          step: '核对外出打工按日结薪事件数',
          reason: `wageEvents=${outworkWageEvents.length}, expected=${stayDays}`,
        };
      h.record(
        '到期坐车回镇口、回程路费从本人账户实扣并恢复镇内活动',
        true,
        `${migrant} 回到镇口（county-gate），后段结薪并扣回程路费后账户变化 ${balanceDelta / 100} 元（${stayDays} 天净攒 ${(stayDays * netDaily) / 100} 元 − 去程 ${dest.oneWayFareCents / 100} 元 − 回程 ${dest.oneWayFareCents / 100} 元 − 已转给家人 ${transferAmount / 100} 元；本趟应贡献货币净变化 ${expectedTotalSupplyDelta / 100} 元，全镇同期实际净变化 ${totalSupplyDelta / 100} 元）`,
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
      const balanced =
        domesticMoney === h.moneySupply() &&
        bop.reconciliation.reconciled &&
        bop.reconciliation.residual === 0 &&
        bop.unclassified.count === 0;
      h.record(
        '整趟外出打工钱账守恒、对外收支对平且无未分类流水',
        balanced,
        `国内账户合计=${domesticMoney / 100}元 货币总量=${h.moneySupply() / 100}元 对外残差=${bop.reconciliation.residual} 未分类=${bop.unclassified.count}`,
      );
      const replay = h.replayIsExact();
      h.record('重放一致', replay, String(replay));
      return balanced && replay
        ? { ok: true }
        : {
            ok: false,
            step: '核对钱账守恒/对外收支对平与重放一致',
            reason: `balanced=${String(balanced)}, replay=${String(replay)}`,
          };
    },
  },
  {
    id: 'outwork.seasonal-homecoming-and-remittance',
    domain: '劳动力',
    title:
      '在外地打工的居民节前用普通转账寄钱并捎信回家 → 离家在外的本人和留守家人都能在简报看到对方客观近况、寄钱/来信事实与节令历法 → 从「外地」菜单花路费临时回家探亲（工位保留）→ 回镇后恢复正常镇内菜单与日常往来 → 从「外地」菜单选择回去上工，结清余下工钱后按期回镇，钱账守恒、对外收支对平、重放一致',
    role: '在外地打工的成年居民 + 同户家人',
    run: async (h) => {
      const state = () => h.runtime.state;
      const agreements = state().agreements;
      const hasOpenDebt = (id: string) =>
        Object.values(agreements?.obligations ?? {}).some(
          (obligation) => obligation.debtorId === id && obligation.status === 'open',
        );
      const owners = new Set(
        Object.values(state().world.enterprises).map((firm) => firm.ownerAgentId),
      );
      const adultUnemployed = Object.values(state().world.agents)
        .filter(
          (agent) =>
            agent.job === null &&
            agent.balance >= 3_500 &&
            state().lifeCourse?.residents[agent.agentId]?.stage === 'adult' &&
            !hasOpenDebt(agent.agentId) &&
            !owners.has(agent.agentId),
        )
        .sort((a, b) => a.agentId.localeCompare(b.agentId));
      const relatedIdsOf = (actorId: string): string[] => {
        const households = state().households;
        if (households === undefined) return [];
        const related = new Set<string>();
        for (const kin of Object.values(households.kin))
          if (kin.status === 'active' && kin.memberIds.includes(actorId))
            for (const id of kin.memberIds) if (id !== actorId) related.add(id);
        for (const partnership of Object.values(households.partnerships))
          if (partnership.status === 'active' && partnership.memberIds.includes(actorId))
            for (const id of partnership.memberIds) if (id !== actorId) related.add(id);
        return [...related].sort();
      };
      const hasContact = (from: string, to: string) =>
        h.contactEntries().some((entry) => entry.ownerId === from && entry.contactId === to);
      let migrant: string | undefined;
      let familyMember: string | undefined;
      for (const candidate of adultUnemployed) {
        const kin = relatedIdsOf(candidate.agentId).find(
          (id) =>
            state().world.agents[id] !== undefined &&
            state().residents[id]?.deceased === undefined &&
            state().lifeCourse?.residents[id]?.stage !== 'infant' &&
            hasContact(candidate.agentId, id),
        );
        if (kin !== undefined) {
          migrant = candidate.agentId;
          familyMember = kin;
          break;
        }
      }
      if (migrant === undefined || familyMember === undefined)
        return { ok: false, step: '寻找失业成年居民与同户家人', reason: 'no-migrant-family' };

      const terms = h.runtime.manifest.townDefinition?.gen2?.outwork;
      const dest = terms?.destinations.find((entry) => entry.id === 'prefecture-factory');
      if (terms === undefined || dest === undefined)
        return { ok: false, step: '读取外出务工条款', reason: 'no-outwork-terms' };
      if (terms.version !== OUTWORK_VERSION)
        return { ok: false, step: '读取外出务工条款', reason: 'expected-outwork-v2' };
      const netDaily = dest.dailyWageCents - dest.dailyLivingCostCents;
      const stayDays = 5;
      const migrantStartBalance = h.agent(migrant).balance;
      const supplyBeforeDepart = h.moneySupply();

      // 1. Depart through the 外地 menu for 5 days, paying the real outbound fare.
      const depart = await h.pickAndDo(migrant, {
        step: '居民在「外地」菜单决定去地级市电子厂打工 5 天',
        app: '外地',
        more: true,
        match: /^去外地打工：地级市电子厂/u,
        quantity: String(stayDays),
      });
      if (!depart.ok) return { ok: false, step: '动身去外地打工', reason: 'depart-failed' };
      const departed = readOutworkByAgent(state().world)?.[migrant];
      if (
        departed?.phase !== 'departing' ||
        departed.stayDays !== stayDays ||
        h.moneySupply() !== supplyBeforeDepart - dest.oneWayFareCents
      )
        return { ok: false, step: '核对出镇路费与货币流出', reason: 'depart-fare-mismatch' };

      // 2. Three days later: arrived and two daily net wages paid straight into the account.
      const startNow = state().world.clock.now;
      advanceUntil(h, startNow + 3 * DAY_MS);
      const working = readOutworkByAgent(state().world)?.[migrant];
      if (
        working?.phase !== 'working' ||
        working.settledDays !== 2 ||
        h.agent(migrant).balance !== migrantStartBalance - dest.oneWayFareCents + 2 * netDaily
      )
        return {
          ok: false,
          step: '核对外地到达与按日净工资进账户',
          reason: `phase=${String(working?.phase)}, settledDays=${String(working?.settledDays)}`,
        };

      // 3. Both sides see objective facts: the away migrant sees festival calendar and basic
      // household status; the 外地 menu offers temporary home leave plus early return, no remit.
      const awayMenu = await h.look(migrant, { app: '外地', more: true });
      const hasLeave = awayMenu.items.some((item) => /^临时回家探亲/u.test(item.label));
      const hasReturn = awayMenu.items.some((item) => /^提前动身回镇/u.test(item.label));
      const remitHandles = awayMenu.items.filter((item) => /汇钱|汇款|remit/iu.test(item.label));
      const awayWake = await h.look(migrant, { more: true });
      const awaySeesCalendar = /今天农历|节令：/u.test(awayWake.raw);
      const awaySeesFamily = awayWake.raw.includes('你离家在外，家里亲人的情况：');
      if (
        !awayMenu.ok ||
        !hasLeave ||
        !hasReturn ||
        remitHandles.length > 0 ||
        !awaySeesCalendar ||
        !awaySeesFamily
      )
        return {
          ok: false,
          step: '核对在外地看到的探亲菜单、节令与家人近况',
          reason: `leave=${String(hasLeave)}, return=${String(hasReturn)}, remit=${remitHandles.length}, calendar=${String(awaySeesCalendar)}, family=${String(awaySeesFamily)}`,
        };
      h.record(
        '在外地菜单可临时回家探亲或提前回镇，简报可见节令与留守家人近况',
        true,
        `菜单 ${awayMenu.items.length} 项；无专门汇款入口；简报含节令与家人近况`,
      );

      // 4. Ordinary transfer remittance and a letter home; family sees committed facts.
      const familyBalanceBefore = h.agent(familyMember).balance;
      const supplyBeforeRemit = h.moneySupply();
      const give = await h.g2(migrant, 'give', {
        to: familyMember,
        amount: '50 元',
        note: '打工寄钱回家',
      });
      const letter = await h.g2(migrant, 'say', {
        to: familyMember,
        text: '节前我回来探亲',
      });
      const familyWake = await h.look(familyMember, { more: true });
      const familySeesWork =
        familyWake.raw.includes('家人在外打工：') &&
        familyWake.raw.includes(migrant) &&
        familyWake.raw.includes('已离家') &&
        familyWake.raw.includes(dest.name);
      const familySeesRemit =
        familyWake.raw.includes('最近收到') &&
        familyWake.raw.includes('50') &&
        familyWake.raw.includes('打工寄钱回家');
      const familySeesLetter =
        familyWake.raw.includes('最近收到') && familyWake.raw.includes('节前我回来探亲');
      const familySeesCalendar = /今天农历|节令：/u.test(familyWake.raw);
      if (
        !give.ok ||
        !letter.ok ||
        h.agent(familyMember).balance - familyBalanceBefore !== 5_000 ||
        h.moneySupply() !== supplyBeforeRemit ||
        !familySeesWork ||
        !familySeesRemit ||
        !familySeesLetter ||
        !familySeesCalendar
      )
        return {
          ok: false,
          step: '核对寄钱捎信守恒与留守家人看到的客观事实',
          reason: `give=${String(give.ok)}, letter=${String(letter.ok)}, work=${String(familySeesWork)}, remit=${String(familySeesRemit)}, letterFact=${String(familySeesLetter)}, calendar=${String(familySeesCalendar)}`,
        };
      h.record(
        '在外地用普通转账寄 50 元并捎信回家，镇内货币守恒；留守家人简报看到打工、寄钱、来信与节令事实',
        true,
        `家人 +50 元，货币总量不变；家人简报含家人在外打工/最近收到/节令`,
      );

      // 5. Start temporary home leave from the 外地 menu: pay homebound fare, arrive in town with
      // the outside job record paused and kept open.
      const balanceBeforeLeave = h.agent(migrant).balance;
      const supplyBeforeLeave = h.moneySupply();
      const leave = await h.pickAndDo(migrant, {
        step: `居民在「外地」菜单临时回家探亲`,
        app: '外地',
        more: true,
        match: /^临时回家探亲/u,
      });
      const leaving = readOutworkByAgent(state().world)?.[migrant];
      if (
        !leave.ok ||
        leaving?.phase !== 'homeward' ||
        h.agent(migrant).balance !== balanceBeforeLeave - dest.oneWayFareCents ||
        h.moneySupply() !== supplyBeforeLeave - dest.oneWayFareCents
      )
        return {
          ok: false,
          step: '核对探亲路费实扣与保留外地工位',
          reason: `phase=${String(leaving?.phase)}, balanceDelta=${h.agent(migrant).balance - balanceBeforeLeave}`,
        };
      advanceUntil(h, state().world.clock.now + 5 * 3_600_000);
      const onLeave = readOutworkByAgent(state().world)?.[migrant];
      const inTownMenu = await h.look(migrant, { more: true });
      if (
        onLeave?.phase !== 'on-leave' ||
        h.agent(migrant).locationId !== terms.gatewayLocationId ||
        inTownMenu.items.length === 0 ||
        !inTownMenu.raw.includes('你正在镇上临时探亲') ||
        inTownMenu.raw.includes('"here":"外地·')
      )
        return {
          ok: false,
          step: '核对回镇后恢复镇内菜单且外地工位仍保留',
          reason: `phase=${String(onLeave?.phase)}, loc=${String(h.agent(migrant).locationId)}, items=${inTownMenu.items.length}`,
        };

      // Reuse normal in-town social life while on leave (opening a gathering when optional
      // `gathering-v1` is enabled; the ordinary domestic transfer below always runs).
      if (h.runtime.manifest.townDefinition?.gen2?.activities !== undefined) {
        const activity = await h.pickAndDo(migrant, {
          step: '回镇探亲期间从本地菜单办一场免费活动',
          more: true,
          match: /^在这里办免费活动/u,
          text: '回镇探亲叙旧',
        });
        const openedGathering = Object.values(
          readLeisureState(state().world)?.gatherings ?? {},
        ).some((gathering) => gathering.hostId === migrant && gathering.title === '回镇探亲叙旧');
        if (!activity.ok || !openedGathering)
          return {
            ok: false,
            step: '核对回镇后能复用镇内活动菜单',
            reason: `activity=${String(activity.ok)}, gathering=${String(openedGathering)}`,
          };
      }

      // Reuse an ordinary in-town payment to family while on leave; money stays domestic.
      const supplyBeforeTownGive = h.moneySupply();
      const familyBeforeTownGive = h.agent(familyMember).balance;
      const townGive = await h.g2(migrant, 'give', {
        to: familyMember,
        amount: '1 元',
        note: '回镇一起赶节',
      });
      if (
        !townGive.ok ||
        h.agent(familyMember).balance - familyBeforeTownGive !== 100 ||
        h.moneySupply() !== supplyBeforeTownGive
      )
        return { ok: false, step: '核对回镇后普通家庭往来', reason: 'town-give-failed' };
      h.record(
        '回镇后恢复正常镇内菜单与普通家庭往来，外地工位保留',
        true,
        `${migrant} 回镇（${terms.gatewayLocationId}），此地菜单 ${inTownMenu.items.length} 项，给家人 1 元货币守恒`,
      );

      // Opening an immediate activity makes the host an attendee, so leave it first to free the
      // time for the trip back to the outside job (when `gathering-v1` is enabled).
      if (h.runtime.manifest.townDefinition?.gen2?.activities !== undefined) {
        const leftActivity = await h.pickAndDo(migrant, {
          step: '办完活动先退出，释放回外地继续打工的时间',
          more: true,
          match: /^退出活动「回镇探亲叙旧」/u,
        });
        if (!leftActivity.ok)
          return { ok: false, step: '核对退出活动释放时间', reason: 'leave-failed' };
      }

      // 6. From the 外地 menu, return to work: pay the fare again, resume the 3 remaining days.
      const balanceBeforeReturnToWork = h.agent(migrant).balance;
      const supplyBeforeReturnToWork = h.moneySupply();
      const returnToWork = await h.pickAndDo(migrant, {
        step: '居民在「外地」菜单动身回外地继续打工',
        app: '外地',
        more: true,
        match: /^动身回外地「地级市电子厂」继续打工/u,
      });
      const returningToWork = readOutworkByAgent(state().world)?.[migrant];
      if (
        !returnToWork.ok ||
        returningToWork?.phase !== 'returning-to-work' ||
        h.agent(migrant).balance !== balanceBeforeReturnToWork - dest.oneWayFareCents ||
        h.moneySupply() !== supplyBeforeReturnToWork - dest.oneWayFareCents
      )
        return {
          ok: false,
          step: '核对回去上工路费实扣',
          reason: `phase=${String(returningToWork?.phase)}, balanceDelta=${h.agent(migrant).balance - balanceBeforeReturnToWork}`,
        };
      advanceUntil(h, state().world.clock.now + 5 * 3_600_000);
      const resumed = readOutworkByAgent(state().world)?.[migrant];
      if (
        resumed?.phase !== 'working' ||
        resumed.settledDays !== 2 ||
        resumed.settledDaysBeforeSegment !== 2 ||
        resumed.workSegmentStartedAt !== resumed.returnsToWorkAt
      )
        return {
          ok: false,
          step: '核对回到外地后按剩余天数续上工作段',
          reason: `phase=${String(resumed?.phase)}, settled=${String(resumed?.settledDays)}, base=${String(resumed?.settledDaysBeforeSegment)}`,
        };

      // 7. Finish the remaining 3 days and planned return; check accounts, BoP, replay.
      advanceUntil(h, resumed.plannedReturnDepartAt + dest.oneWayTravelMs + 3_600_000);
      const afterFinish = readOutworkByAgent(state().world)?.[migrant];
      const expectedBalanceDelta = stayDays * netDaily - 4 * dest.oneWayFareCents - 5_100;
      if (
        afterFinish !== undefined ||
        h.agent(migrant).locationId !== terms.gatewayLocationId ||
        h.agent(migrant).balance - migrantStartBalance !== expectedBalanceDelta
      )
        return {
          ok: false,
          step: '核对探亲回岗后按期回镇与账户收支',
          reason: `stillAway=${String(afterFinish !== undefined)}, balanceDelta=${h.agent(migrant).balance - migrantStartBalance}, expected=${expectedBalanceDelta}`,
        };
      const events = h.runtime.journal
        .readCommits(1, h.runtime.journal.commitCount)
        .flatMap((commit) => commit.worldEvents ?? []);
      const wageEvents = events.filter(
        (event) => event.type === 'ResidentOutworkWageSettled' && event.payload.agentId === migrant,
      );
      const eventTypes = new Set<string>(events.map((event) => event.type));
      const expectedEventTypes = [
        'ResidentOutworkHomeLeaveStarted',
        'ResidentOutworkArrivedHome',
        'ResidentOutworkReturnToWorkStarted',
        'ResidentOutworkReturnedToWork',
      ];
      if (
        wageEvents.length !== stayDays ||
        expectedEventTypes.some((type) => !eventTypes.has(type))
      )
        return {
          ok: false,
          step: '核对按日结薪总数与探亲/回岗事件',
          reason: `wageEvents=${wageEvents.length}, missing=${expectedEventTypes.filter((type) => !eventTypes.has(type)).join(',')}`,
        };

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
      const balanced =
        domesticMoney === h.moneySupply() &&
        bop.reconciliation.reconciled &&
        bop.reconciliation.residual === 0 &&
        bop.unclassified.count === 0;
      h.record(
        '探亲往返与寄钱全程钱账守恒、对外收支对平且无未分类流水',
        balanced,
        `国内账户合计=${domesticMoney / 100}元 货币总量=${h.moneySupply() / 100}元 对外残差=${bop.reconciliation.residual} 未分类=${bop.unclassified.count}`,
      );
      const replay = h.replayIsExact();
      h.record('重放一致', replay, String(replay));
      return balanced && replay
        ? { ok: true }
        : {
            ok: false,
            step: '核对钱账守恒/对外收支对平与重放一致',
            reason: `balanced=${String(balanced)}, replay=${String(replay)}`,
          };
    },
  },
];
