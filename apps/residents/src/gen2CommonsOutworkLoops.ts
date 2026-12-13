/**
 * Deterministic end-to-end gen2 loops for commons (P1-7), standing crops (P2-2), and outwork.
 *
 * Every loop drives scripted residents strictly through generation-2 menus and tools (`look`,
 * `do`, `go`, `say`, `propose`, `respond`, `give`, `appeal`, `habit`, `note`, `wait`) and asserts
 * physical and accounting conservation.
 */
import { readW2bProjection } from '@aivilization/world';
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

      // 3. Walk to 河沿鱼塘 (county-fishpond), over-harvest below criticalStock (40), verify collapse.
      const toPond = await h.goAndArrive(harvester, 'county-fishpond');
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

      // 5. Harvester walks back to woodlot: cannot harvest without licence, buys licence (fee -> treasury, deposit -> custody), then harvests.
      const backToWood = await h.goAndArrive(harvester, 'county-woodlot');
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
      const crops = Object.values(h.runtime.state.world.standingCrops ?? {});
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
      const vegReady = h.runtime.state.world.standingCrops?.[veg.cropId];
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
      const remBefore = h.runtime.state.world.standingCrops![veg.cropId]!.remainingQuantity;
      const wagesBefore = h.enterprise('farm-coop').cumulativeWages;

      // Advance 36 hours so the scheduled shift habit runs automatically and harvests into inventory.
      advanceUntil(h, h.runtime.state.world.clock.now + 36 * 3_600_000);

      const invAfter = h.enterprise('farm-coop').inventory['蔬菜'] ?? 0;
      const remAfter = h.runtime.state.world.standingCrops![veg.cropId]!.remainingQuantity;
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
      const vegSpoiled = h.runtime.state.world.standingCrops?.[veg.cropId];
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
];
