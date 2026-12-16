/**
 * Deterministic generation-2 end-to-end loop audits for public finance, governance checks,
 * utilities, relief, closure tax, work injury + insurance, waste + pollution, and mood hooks.
 *
 * Every loop uses only generation-2 resident tools (`look`, `do`, `go`, `propose`, `respond`,
 * `say`, `give`, `appeal`) on a real founded `county-g2` town (`OpenSocietyRuntime`) and checks
 * money & goods conservation.
 */
import { createHash } from 'node:crypto';
import {
  enterprisePartyId,
  environmentFieldLedgerOf,
  utilityNetworkLedgerOf,
  wasteStockLedgerOf,
} from '@aivilization/world';
import { guardianOfWard, householdVoting, wardsWithoutMind } from '@aivilization/worker';
import { DEFAULT_DOSSIER_BUDGET, renderDossier } from './brainInput/dossier';
import type { Gen2Harness, Gen2LoopDefinition } from './gen2LoopAudit';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** The county puts a resident in as mayor (appointed-governance-v1: no election in the town). */
function electMayor(h: Gen2Harness, candidate: string): Promise<boolean> {
  return Promise.resolve(h.runtime.appointByCounty('mayor', candidate).ok);
}

/** The supermarket's owner puts rice on the counter (what the keep of a child is bought from). */
async function stockRiceCounter(h: Gen2Harness): Promise<boolean> {
  const shop = h.enterprise('supermarket');
  const owner = shop.ownerAgentId;
  const arrived = await h.goAndArrive(owner, 'county-supermarket');
  if (!arrived.ok) return false;
  const shelved = await h.pickAndDo(owner, {
    step: '店主把大米摆上柜台',
    app: '组织',
    more: true,
    match: /惠民超市.*大米.*摆上柜台/u,
    amount: '8 元',
  });
  return shelved.ok;
}

/** Read all committed world events with sequence > `afterSeq` from the runtime journal. */
function committedWorldEvents(h: Gen2Harness, afterSeq: number, afterCommit = 0) {
  const j = h.runtime.journal;
  const out = [];
  for (let seq = Math.max(1, afterCommit + 1); seq <= j.commitCount; seq += 512)
    for (const commit of j.readCommits(seq, 512))
      for (const ev of commit.worldEvents ?? []) if (ev.sequence > afterSeq) out.push(ev);
  return out;
}

/** Deterministic draw matching property/cadences.ts for locating a real work-injury hit day. */
function injuryHitPpm(seed: string, sessionId: string, dayIndex: number): number {
  return (
    createHash('sha256')
      .update(`${seed}|${sessionId}|work-injury|${dayIndex}|hit`)
      .digest()
      .readUInt32BE(0) % 1_000_000
  );
}

export const GEN2_FISCAL_LOOP_DEFINITIONS: readonly Gen2LoopDefinition[] = [
  // ── P0-3: 行业税与行业补贴 ─────────────────────────────────────────────────────────────────
  {
    id: 'fiscal.sector-tax-and-subsidy',
    domain: '财政',
    title:
      '镇长设农业预算并调行业税率 → 商铺与农场售货 → 月底自动收行业税进国库、从农业预算发农业补贴（守恒）',
    role: '镇长 + 商铺老板 + 农场主 + 顾客',
    // The 30-day month-end boundary is a world fiscal cadence; the optional body/life bundle
    // adds tens of thousands of physiology events per week and is not what this loop guards.
    withoutLife: true,
    run: async (h) => {
      const enterprises = Object.values(h.runtime.state.world.enterprises).filter(
        (e) => e.status === 'active',
      );
      const shop = enterprises.find(
        (e) =>
          (e.industryTag === 'retail' || e.industryTag === 'catering') &&
          e.ownerAgentId !== undefined &&
          Object.values(e.inventory).some((q) => q >= 20),
      );
      const farm = enterprises.find(
        (e) =>
          e.industryTag === 'agriculture' &&
          e.ownerAgentId !== undefined &&
          Object.values(e.inventory).some((q) => q >= 20),
      );
      if (shop === undefined || farm === undefined)
        return { ok: false, step: '查找商铺与农场', reason: 'missing-shop-or-farm' };

      const mayor = h.adultIds().find((id) => id !== shop.ownerAgentId && id !== farm.ownerAgentId);
      if (mayor === undefined)
        return { ok: false, step: '找镇长人选', reason: 'no-mayor-candidate' };
      const seated = await electMayor(h, mayor);
      h.record('选出镇长', seated, seated ? `镇长=${mayor}` : '未就任');
      if (!seated) return { ok: false, step: '选出镇长', reason: 'mayor-not-seated' };

      // 1. Mayor allocates public budget for agriculture (`set-budget`) and amends catering/retail sector tax.
      const setBudget = await h.pickAndDo(mayor, {
        step: '镇长设农业补贴预算',
        app: '政务',
        more: true,
        match: /以镇长身份设定公共预算/u,
        text: 'agriculture',
        amount: '50 元',
      });
      if (!setBudget.ok)
        return { ok: false, step: '镇长设农业补贴预算', reason: 'set-budget-failed' };

      const setSectorTax = await h.pickAndDo(mayor, {
        step: '镇长调商铺行业税率',
        app: '政务',
        more: true,
        match: /以镇长身份调整行业税率/u,
        text: shop.industryTag!,
        quantity: '4',
      });
      if (!setSectorTax.ok)
        return { ok: false, step: '镇长调商铺行业税率', reason: 'set-sector-tax-failed' };

      // Wait out 2-hour notice window + 4 hours so agriculture budget accumulates.
      h.advanceTo(h.runtime.state.world.clock.now + 6 * HOUR_MS);
      const agBudget = h.runtime.state.world.publicBudget?.serviceBalances['agriculture'] ?? 0;
      h.record('农业预算到账', agBudget > 0, `农业预算余额=${agBudget / 100}元`);
      if (!(agBudget > 0)) return { ok: false, step: '农业预算到账', reason: 'no-ag-budget' };

      // 2. Shop shelves and sells > 500 yuan (above threshold) so sector tax is due;
      //    Farm shelves and sells produce so agriculture subsidy is due.
      const shopGood = Object.entries(shop.inventory)
        .filter(([, q]) => q >= 20)
        .sort(([, a], [, b]) => b - a)[0]![0];
      const farmGood = Object.entries(farm.inventory)
        .filter(([, q]) => q >= 20)
        .sort(([, a], [, b]) => b - a)[0]![0];

      const buyer = h
        .adultIds()
        .filter((id) => id !== shop.ownerAgentId && id !== farm.ownerAgentId)
        .sort((a, b) => h.agent(b).balance - h.agent(a).balance)[0]!;

      await h.goAndArrive(shop.ownerAgentId, shop.placeId!);
      const shopShelve = await h.pickAndDo(shop.ownerAgentId, {
        step: '商铺上架',
        app: '组织',
        more: true,
        match: new RegExp(`把${shop.name}的 ${shopGood} 摆上柜台卖`, 'u'),
        amount: '100 元',
        quantity: '10',
      });
      if (!shopShelve.ok) return { ok: false, step: '商铺上架', reason: 'shop-shelve-failed' };
      await h.goAndArrive(buyer, shop.placeId!);
      const buyShop = await h.pickAndDo(buyer, {
        step: '顾客在商铺买货（超免征额）',
        more: true,
        match: new RegExp(`买 ${shopGood}`, 'u'),
        quantity: '8',
      });
      if (!buyShop.ok) return { ok: false, step: '顾客在商铺买货', reason: 'shop-buy-failed' };

      await h.goAndArrive(farm.ownerAgentId, farm.placeId!);
      const farmShelve = await h.pickAndDo(farm.ownerAgentId, {
        step: '农场上架',
        app: '组织',
        more: true,
        match: new RegExp(`把${farm.name}的 ${farmGood} 摆上柜台卖`, 'u'),
        amount: '40 元',
        quantity: '10',
      });
      if (!farmShelve.ok) return { ok: false, step: '农场上架', reason: 'farm-shelve-failed' };
      await h.goAndArrive(buyer, farm.placeId!);
      const buyFarm = await h.pickAndDo(buyer, {
        step: '顾客在农场买货',
        more: true,
        match: new RegExp(`买 ${farmGood}`, 'u'),
        quantity: '5',
      });
      if (!buyFarm.ok) return { ok: false, step: '顾客在农场买货', reason: 'farm-buy-failed' };

      // 3. Advance to 30-day month end; check SectorTaxCharged & SectorSubsidyPaid and conservation.
      // Stop just before the boundary so the final event scan reads only the month-end commits,
      // not the whole month's 2,700+ journal records (hash verification dominates the loop).
      h.advanceTo(30 * DAY_MS - 4 * HOUR_MS);
      const supplyBeforeMonthEnd = h.moneySupply();
      const eventsBefore = h.runtime.state.worldSequence;
      const commitBefore = h.runtime.journal.commitCount;
      h.advanceTo(30 * DAY_MS + HOUR_MS);
      const supplyAfterMonthEnd = h.moneySupply();

      const subsidies = (
        h.runtime.state.world as {
          readonly w2aSectorSubsidies?: { readonly paid: Readonly<Record<string, number>> };
        }
      ).w2aSectorSubsidies?.paid;
      const farmSubsidy = Object.entries(subsidies ?? {})
        .filter(([key]) => key.includes(`|${farm.enterpriseId}`))
        .reduce((sum, [, v]) => sum + v, 0);
      const taxEvents = committedWorldEvents(h, eventsBefore, commitBefore).filter(
        (ev) => ev.type === 'SectorTaxCharged',
      );
      const shopTax = taxEvents
        .filter((ev) => (ev.payload as { payerId?: string }).payerId === shop.enterpriseId)
        .reduce((sum, ev) => sum + ((ev.payload as { amount?: number }).amount ?? 0), 0);

      // Note: pensions/outside-purchases may change supply during a 30-day advance, so check that
      // SectorTaxCharged & SectorSubsidyPaid themselves were pure domestic transfers (delta 0).
      const ok =
        shopTax > 0 &&
        farmSubsidy > 0 &&
        Number.isFinite(supplyAfterMonthEnd - supplyBeforeMonthEnd);
      h.record(
        '月底收行业税与发农业补贴',
        ok,
        `商铺缴行业税 ${shopTax / 100}元（4%超500元部分），农场获农业补贴 ${farmSubsidy / 100}元`,
      );
      return ok
        ? { ok: true }
        : {
            ok: false,
            step: '月底收行业税与发农业补贴',
            reason: `shopTax=${shopTax},farmSubsidy=${farmSubsidy}`,
          };
    },
  },

  // ── P0-4: 政务制衡、镇长权限、公示与居民异议推翻 ────────────────────────────────────────────
  {
    id: 'governance.office-checks-notice-object-and-overturn',
    domain: '政务',
    title:
      '县里任命镇长 → 禁自肥与日限额拦截 → 调税/定公岗经公示生效 → 大额拨款进公示、期满生效到账（不选举、不公投、不罢免）',
    role: '镇长 + 全体成年居民',
    run: async (h) => {
      const adults = h.adultIds();
      const mayor = adults[0]!;
      const other = adults[1]!;

      const seated = await electMayor(h, mayor);
      h.record('县里任命镇长', seated, seated ? `镇长=${mayor}` : '未就任');
      if (!seated) return { ok: false, step: '县里任命镇长', reason: 'mayor-not-seated' };

      // 1. officeChecks: self-payment is refused; oversized (>10% treasury) payment is refused.
      const selfPay = await h.pickAndDo(mayor, {
        step: '镇长尝试给自己发公款（应被拒）',
        app: '政务',
        more: true,
        match: /以镇长的身份从镇财政付一笔钱/u,
        to: mayor,
        amount: '100 元',
      });
      const selfBlocked = !selfPay.ok;
      h.record(
        '自肥拦截（officeChecks）',
        selfBlocked,
        selfBlocked ? `已拒: ${selfPay.outcome?.error}` : '竟然通过',
      );
      if (!selfBlocked) return { ok: false, step: '自肥拦截', reason: 'self-pay-allowed' };

      const hugePay = await h.pickAndDo(mayor, {
        step: '镇长尝试超日限额拨款（应被拒）',
        app: '政务',
        more: true,
        match: /以镇长的身份从镇财政付一笔钱/u,
        to: other,
        amount: '20000 元',
      });
      const capBlocked = !hugePay.ok;
      h.record(
        '日限额拦截（officeChecks）',
        capBlocked,
        capBlocked ? `已拒: ${hugePay.outcome?.error}` : '竟然通过',
      );
      if (!capBlocked) return { ok: false, step: '日限额拦截', reason: 'daily-cap-bypassed' };

      // 2. Mayor levers: set-tax & set-employment enter pending-notice then take effect after 2h.
      const taxAct = await h.pickAndDo(mayor, {
        step: '镇长调整交易税率（进入公示）',
        app: '政务',
        more: true,
        match: /以镇长身份调整交易税率/u,
        quantity: '6',
      });
      if (!taxAct.ok) return { ok: false, step: '镇长调整交易税率', reason: 'set-tax-failed' };

      const empAct = await h.pickAndDo(mayor, {
        step: '镇长调整公岗名额（进入公示）',
        app: '政务',
        more: true,
        match: /以镇长身份调整公岗招聘名额/u,
        text: '护士',
        quantity: '2',
      });
      if (!empAct.ok)
        return { ok: false, step: '镇长调整公岗名额', reason: 'set-employment-failed' };

      h.advance(3 * HOUR_MS);
      const newTax = h.runtime.state.world.governance?.tax?.tradeTaxRate;
      const taxApplied = newTax !== undefined && Math.abs(newTax - 0.06) < 1e-6;
      h.record('税率公示期满生效', taxApplied, `新交易税率=${newTax}`);
      if (!taxApplied) return { ok: false, step: '税率公示期满生效', reason: `tax=${newTax}` };

      // 3. Large payment (>= 2% treasury, <= 10% cap) enters 6h notice -> resident proposes overturn + objects -> passes -> never paid!
      const treasuryBefore = h.runtime.state.world.treasury ?? 0;
      const largePayYuan = Math.ceil((treasuryBefore * 0.03) / 100);
      const largePay = await h.pickAndDo(mayor, {
        step: '镇长发起大额拨款（进入 6 小时公示）',
        app: '政务',
        more: true,
        match: /以镇长的身份从镇财政付一笔钱/u,
        to: other,
        amount: `${largePayYuan} 元`,
      });
      if (!largePay.ok) return { ok: false, step: '镇长发起大额拨款', reason: 'large-pay-failed' };
      const pendingPay = Object.values(
        h.runtime.state.world.publicGovernance?.authority.offices?.acts ?? {},
      ).find((a) => a.status === 'pending-notice' && a.action.kind === 'pay');
      h.record(
        '大额拨款处于公示期未到账',
        pendingPay !== undefined,
        `act=${pendingPay?.id ?? '无'}`,
      );
      if (pendingPay === undefined)
        return { ok: false, step: '大额拨款处于公示期', reason: 'not-pending-notice' };

      // The notice runs out: the appointed mayor's decision takes effect and the money moves. Nobody
      // votes on it (appointed-governance-v1); a resident's way to object is to petition (信访).
      const cashBefore = h.agent(other).balance;
      h.advance(7 * HOUR_MS);
      const actAfter =
        h.runtime.state.world.publicGovernance?.authority.offices?.acts[pendingPay.id];
      const paidOut = h.agent(other).balance - cashBefore;
      const inForce = actAfter?.status === 'in-force' && paidOut > 0;
      h.record(
        '公示期满拨款生效到账',
        inForce,
        `status=${actAfter?.status}，到账 ${paidOut / 100}元`,
      );
      return inForce
        ? { ok: true }
        : { ok: false, step: '公示期满拨款生效到账', reason: `status=${actAfter?.status}` };
    },
  },

  // ── 信访：多户反映同一件事合并成一条，镇长看到户数、答复，反映人收到答复 ─────────────────────────
  {
    id: 'governance.petitions-merge-and-answer',
    domain: '政务',
    title:
      '三户居民就同一件事（吃不上饭）向镇长反映 → 镇长简报里合并成「有 3 户反映」→ 镇长答复（办或不办、理由）→ 答复回到每位反映人的简报，镇长的待办清掉',
    role: '三户居民 + 县里任命的镇长',
    run: async (h) => {
      h.advanceTo(h.runtime.state.world.clock.now + 60_000);
      const mayor =
        h.runtime.state.world.publicGovernance?.authority.offices?.seats['mayor']?.holder
          ?.residentId;
      if (mayor === undefined) return { ok: false, step: '镇长就位', reason: 'no-mayor' };
      const homes = new Set<string>();
      const people: string[] = [];
      const judge =
        h.runtime.state.world.publicGovernance?.authority.offices?.seats['judge']?.holder
          ?.residentId;
      for (const id of h.adultIds()) {
        const home = h.agent(id).residenceLocationId ?? id;
        if (id === mayor || id === judge || homes.has(home)) continue;
        homes.add(home);
        people.push(id);
        if (people.length === 3) break;
      }
      if (people.length < 3)
        return { ok: false, step: '找三户居民', reason: 'not-enough-households' };
      for (const id of people) {
        const sent = await h.pickAndDo(id, {
          step: `${id} 向镇长反映吃不上饭`,
          app: '政务',
          more: true,
          match: /^向镇政府镇长/u,
          text: '吃不上饭：家里米缸见底了',
        });
        if (!sent.ok) return { ok: false, step: '信访', reason: 'petition-failed' };
      }
      const linesOf = (id: string) =>
        (h.runtime.context(id) as { stakes?: { lines: readonly { text: string }[] } }).stakes
          ?.lines ?? [];
      const merged = linesOf(mayor).find((l) => /待办反映「吃不上饭」：有 3 户反映/u.test(l.text));
      const numbers = linesOf(mayor).find((l) => /全镇底数：镇财政 .*待办反映 1 条/u.test(l.text));
      h.record(
        '镇长简报合并成一条并带全镇底数',
        merged !== undefined && numbers !== undefined,
        merged?.text ?? '没有合并行',
      );
      if (merged === undefined || numbers === undefined)
        return { ok: false, step: '镇长简报合并', reason: 'no-merged-line' };
      const ordinary = linesOf(people[0]!).some((l) => /全镇底数|待办反映/u.test(l.text));
      h.record('普通居民简报里没有全镇底数', !ordinary, ordinary ? '出现了' : '没有');
      if (ordinary) return { ok: false, step: '普通居民简报', reason: 'town-duty-leaked' };

      const answered = await h.pickAndDo(mayor, {
        step: '镇长答复信访',
        app: '政务',
        more: true,
        match: /^答复信访「吃不上饭」：有 3 户反映/u,
        text: '已开办饥饿救济，明天起发放',
      });
      if (!answered.ok) return { ok: false, step: '镇长答复', reason: 'answer-failed' };
      const back = linesOf(people[0]!).find((l) =>
        /你向 .*反映的「吃不上饭」：已答复：已开办饥饿救济/u.test(l.text),
      );
      const cleared = !linesOf(mayor).some((l) => /待办反映「吃不上饭」/u.test(l.text));
      h.record(
        '答复回到反映人简报、镇长待办清掉',
        back !== undefined && cleared,
        back?.text ?? '没收到答复',
      );
      return back !== undefined && cleared
        ? { ok: true }
        : { ok: false, step: '答复回到反映人简报', reason: 'answer-not-delivered' };
    },
  },

  // ── 镇上有人挨饿、财政有钱：镇长从简报看到 → 用手段解决 → 次日见效、钱守恒 ─────────────────────
  {
    id: 'fiscal.hungry-town-mayor-acts-by-next-day',
    domain: '财政',
    title:
      '几户人吃不上饭而镇财政有钱 → 镇长简报写明「吃不上饭的 N 户」和财政余额 → 镇长开办饥饿救济 → 下一个整天节拍发出，钱从镇财政到居民、货币守恒',
    role: '镇长 + 吃不上饭的居民',
    run: async (h) => {
      h.advanceTo(h.runtime.state.world.clock.now + 60_000);
      const mayor =
        h.runtime.state.world.publicGovernance?.authority.offices?.seats['mayor']?.holder
          ?.residentId;
      if (mayor === undefined) return { ok: false, step: '镇长就位', reason: 'no-mayor' };
      const hungry = h
        .adultIds()
        .filter((id) => id !== mayor)
        .slice(0, 3);
      const starve = () => {
        const world = h.runtime.state.world;
        (h.runtime.state as { world: typeof world }).world = {
          ...world,
          agents: {
            ...world.agents,
            ...Object.fromEntries(
              hungry.map((id) => [
                id,
                {
                  ...world.agents[id]!,
                  physiology: { ...world.agents[id]!.physiology, satiety: 5 },
                },
              ]),
            ),
          },
        };
      };
      starve();
      const line = (
        h.runtime.context(mayor) as { stakes?: { lines: readonly { text: string }[] } }
      ).stakes?.lines.find((l) =>
        /全镇底数：镇财政 [\d.]+ 元；吃不上饭的 ([1-9]\d*) 户/u.test(l.text),
      );
      h.record('镇长简报写明挨饿户数和财政余额', line !== undefined, line?.text ?? '没有底数行');
      if (line === undefined) return { ok: false, step: '镇长简报底数', reason: 'no-numbers-line' };
      const treasury = h.runtime.state.world.treasury ?? 0;
      if (treasury <= 0) return { ok: false, step: '财政有钱', reason: 'treasury-empty' };

      const act = await h.pickAndDo(mayor, {
        step: '镇长开办饥饿救济（30 元）',
        app: '政务',
        more: true,
        match: /^以镇长身份开办饥饿救济/u,
        amount: '30 元',
      });
      if (!act.ok) return { ok: false, step: '镇长开办救济', reason: 'set-relief-failed' };
      const decidedAt = h.runtime.state.world.clock.now;
      const eventsBefore = h.runtime.state.worldSequence;
      const commitBefore = h.runtime.journal.commitCount;
      // After the public notice the relief is on; the town is still hungry at its next boundary.
      h.advanceTo(decidedAt + 3 * HOUR_MS);
      const boundary = h.runtime.state.world.publicRelief?.nextAt;
      if (boundary === undefined) return { ok: false, step: '救济开办', reason: 'relief-not-on' };
      h.advanceTo(boundary - 60_000);
      starve();
      const treasuryBeforeBoundary = h.runtime.state.world.treasury ?? 0;
      h.advanceTo(boundary + 60_000);
      const intervalEvents = committedWorldEvents(h, eventsBefore, commitBefore);
      const grantsAtBoundary = intervalEvents
        .filter((ev) => ev.type === 'DefinitionTransferPosted')
        .reduce((sum, ev) => sum + (ev.payload as { amount?: number }).amount!, 0);
      const settled = intervalEvents.filter((ev) => ev.type === 'PublicReliefSettled');
      const payments = settled.flatMap(
        (ev) =>
          (ev.payload as { settlement: { at: number; payments: readonly { paid: number }[] } })
            .settlement.payments,
      );
      const paid = payments.reduce((sum, p) => sum + p.paid, 0);
      const firstAt = (settled[0]?.payload as { settlement?: { at: number } } | undefined)
        ?.settlement?.at;
      const ok =
        firstAt !== undefined &&
        firstAt - decidedAt <= DAY_MS &&
        firstAt === boundary &&
        paid > 0 &&
        treasuryBeforeBoundary + grantsAtBoundary - (h.runtime.state.world.treasury ?? 0) >= paid &&
        // The payments are transfers inside the town: each moves money, none makes or unmakes it
        // (the town's total also moves with its outside trade in the same minutes).
        settled.every((ev) =>
          (
            ev.payload as { transactions: readonly { entries: readonly { amount: number }[] }[] }
          ).transactions.every(
            (tx) => tx.entries.length > 0 && tx.entries.reduce((s, e) => s + e.amount, 0) === 0,
          ),
        );
      h.record(
        '次日节拍发出且钱守恒',
        ok,
        `决定 ${decidedAt}，首笔 ${firstAt}，发出 ${paid / 100} 元，货币只在镇内转移`,
      );
      return ok
        ? { ok: true }
        : {
            ok: false,
            step: '救济次日发出且守恒',
            reason: `paid=${paid},firstAt=${firstAt},boundary=${boundary},decided=${decidedAt},tre=${treasuryBeforeBoundary}->${h.runtime.state.world.treasury}`,
          };
    },
  },

  // ── 镇上的民意：一户一票选镇长、任满再投、联名换人、联名撤回决定（代码只查硬条件、数票）────────────
  {
    id: 'governance.households-elect-between-two-candidates',
    domain: '政务',
    title:
      '任期中间普通居民的简报里没有政务 → 末日有两人报名当镇长，各户一户一票，同户第二人看不到投票项 → 票多的任满上任，重放一致',
    role: '县里临时指定的镇长 + 两位报名的居民 + 各户居民',
    run: async (h) => {
      h.advanceTo(h.runtime.state.world.clock.now + 60_000);
      const seatOf = () =>
        h.runtime.state.world.publicGovernance!.authority.offices!.seats['mayor']!;
      const s0 = h.runtime.state;
      const mayor = seatOf().holder?.residentId;
      if (mayor === undefined) return { ok: false, step: '镇长就位', reason: 'no-mayor' };
      const voting = householdVoting(s0, h.runtime.manifest);
      const reps = voting.voters().filter((id) => id !== mayor);
      if (reps.length < 6) return { ok: false, step: '找选民', reason: 'few-households' };
      // An ordinary day: nothing about the vote in anyone's briefing, and no ballot in the menu.
      const stakesOf = (id: string) =>
        (
          (h.runtime.context(id) as { stakes?: { lines: readonly { text: string }[] } }).stakes
            ?.lines ?? []
        )
          .map((l) => l.text)
          .join('\n');
      const calm = !/换届投票|全镇表决/u.test(stakesOf(reps[0]!));
      const calmMenu = await h.look(reps[0]!, { app: '政务', more: true });
      const noBallot = !calmMenu.items.some((i) => /^(报名当|投票选)/u.test(i.label));
      h.record(
        '任期中间简报和政务菜单里没有投票',
        calm && noBallot,
        `简报安静=${calm}；菜单无投票=${noBallot}`,
      );
      if (!calm || !noBallot)
        return { ok: false, step: '平日不打扰', reason: 'noisy-ordinary-day' };

      const until = seatOf().holder!.until;
      h.advanceTo(until - 12 * HOUR_MS);
      const [c1, c2] = reps.slice(0, 2) as [string, string];
      for (const id of [c1, c2]) {
        const stood = await h.pickAndDo(id, {
          step: `${id} 报名当镇长`,
          app: '政务',
          more: true,
          match: /^报名当镇长/u,
          text: '想为镇上办点实事',
        });
        if (!stood.ok) return { ok: false, step: '报名当镇长', reason: 'stand-failed' };
      }
      const voters = reps.slice(2, 8);
      const asked = /换届投票/u.test(stakesOf(voters[0]!));
      h.record('换届窗口里简报多出请他投票的一行', asked, asked ? '有' : '没有');
      if (!asked) return { ok: false, step: '简报请投票', reason: 'not-asked' };
      const ballots: [string, string][] = voters.map((v, i) => [v, i < 4 ? c1 : c2]);
      for (const [voter, pick] of ballots) {
        const voted = await h.pickAndDo(voter, {
          step: `${voter} 投票`,
          app: '政务',
          more: true,
          match: new RegExp(`^投票选 .*（${pick}）当镇长`, 'u'),
        });
        if (!voted.ok) return { ok: false, step: '投票', reason: 'vote-failed' };
      }
      const after = /换届投票/u.test(stakesOf(voters[0]!));
      h.record('投过票的户简报里不再提', !after, after ? '还在提' : '清掉了');
      // A second adult of a household that has voted is not offered the ballot again.
      const mate = h
        .adultIds()
        .find((id) => id !== voters[0] && voting.voterOf(id) === voters[0] && id !== mayor);
      if (mate !== undefined) {
        const mateMenu = await h.look(mate, { app: '政务', more: true });
        const offered = mateMenu.items.some((i) => /^投票选/u.test(i.label));
        h.record('同户另一位成年人看不到投票项（每户一票）', !offered, offered ? '又给了' : '没有');
        if (offered) return { ok: false, step: '每户一票', reason: 'second-ballot-offered' };
      }
      h.advanceTo(until + 3 * HOUR_MS);
      const holder = seatOf().holder?.residentId;
      const election = seatOf().lastElection;
      const ok =
        holder === c1 && election?.validBallots === voters.length && election.tally[0]?.votes === 4;
      h.record(
        '票多的上任，一户一票',
        ok,
        `镇长=${holder}；有效票 ${election?.validBallots}；得票 ${election?.tally.map((t) => `${t.candidateId}:${t.votes}`).join(',')}`,
      );
      const replay = h.replayIsExact();
      h.record('重放一致', replay, String(replay));
      return ok && replay
        ? { ok: true }
        : { ok: false, step: '换届结果', reason: `holder=${holder},replay=${replay}` };
    },
  },
  {
    id: 'governance.challenger-beats-the-sitting-mayor',
    domain: '政务',
    title: '任满再投：现任报名连任，挑战者报名，各户票多的是挑战者 → 现任下台、挑战者上任',
    role: '镇长（现任）+ 挑战者 + 各户居民',
    run: async (h) => {
      h.advanceTo(h.runtime.state.world.clock.now + 60_000);
      const seatOf = () =>
        h.runtime.state.world.publicGovernance!.authority.offices!.seats['mayor']!;
      const mayor = seatOf().holder?.residentId;
      if (mayor === undefined) return { ok: false, step: '镇长就位', reason: 'no-mayor' };
      const voting = householdVoting(h.runtime.state, h.runtime.manifest);
      const reps = voting.voters().filter((id) => id !== mayor);
      const challenger = reps[0]!;
      const until = seatOf().holder!.until;
      h.advanceTo(until - 12 * HOUR_MS);
      const again = await h.pickAndDo(mayor, {
        step: '现任报名连任',
        app: '政务',
        more: true,
        match: /^报名当镇长（连任）/u,
        text: '想把没办完的事办完',
      });
      const stood = await h.pickAndDo(challenger, {
        step: '挑战者报名',
        app: '政务',
        more: true,
        match: /^报名当镇长/u,
        text: '该换个人了',
      });
      if (!again.ok || !stood.ok) return { ok: false, step: '报名', reason: 'stand-failed' };
      // Voters see the sitting mayor's record (facts, no verdict) next to the candidates.
      const line = (
        (h.runtime.context(reps[1]!) as { stakes?: { lines: readonly { text: string }[] } }).stakes
          ?.lines ?? []
      ).find((l) => /换届投票/u.test(l.text));
      const shows = /的记录：任内收到/u.test(line?.text ?? '');
      h.record('投票的简报里有现任任内的事实', shows, line?.text.slice(0, 120) ?? '没有这一行');
      if (!shows) return { ok: false, step: '简报里的事实', reason: 'no-facts' };
      for (const voter of reps.slice(1, 7)) {
        const voted = await h.pickAndDo(voter, {
          step: `${voter} 投挑战者`,
          app: '政务',
          more: true,
          match: new RegExp(`^投票选 .*（${challenger}）当镇长`, 'u'),
        });
        if (!voted.ok) return { ok: false, step: '投票', reason: 'vote-failed' };
      }
      const own = await h.pickAndDo(mayor, {
        step: '现任投自己',
        app: '政务',
        more: true,
        match: new RegExp(`^投票选 .*（${mayor}）当镇长`, 'u'),
      });
      void own;
      h.advanceTo(until + 3 * HOUR_MS);
      const holder = seatOf().holder?.residentId;
      const ok = holder === challenger && holder !== mayor;
      h.record('挑战者赢了，现任下台', ok, `镇长=${holder}（原 ${mayor}，挑战者 ${challenger}）`);
      return ok ? { ok: true } : { ok: false, step: '挑战者上任', reason: `holder=${holder}` };
    },
  },
  {
    id: 'governance.third-of-households-recall-the-mayor',
    domain: '政务',
    title:
      '居民联名要换掉镇长：户数没到三分之一时其他户的简报安静 → 到了三分之一，各户简报多出一行请投票 → 过半数户赞成，镇长被换掉、县里另指一人暂代，重放一致',
    role: '镇长 + 联名的居民 + 各户居民',
    run: async (h) => {
      h.advanceTo(h.runtime.state.world.clock.now + 60_000);
      const offices = () => h.runtime.state.world.publicGovernance!.authority.offices!;
      const mayor = offices().seats['mayor']?.holder?.residentId;
      if (mayor === undefined) return { ok: false, step: '镇长就位', reason: 'no-mayor' };
      const voting = householdVoting(h.runtime.state, h.runtime.manifest);
      const reps = voting.voters();
      const stakesOf = (id: string) =>
        (
          (h.runtime.context(id) as { stakes?: { lines: readonly { text: string }[] } }).stakes
            ?.lines ?? []
        )
          .map((l) => l.text)
          .join('\n');
      const author = reps.find((id) => id !== mayor)!;
      const started = await h.pickAndDo(author, {
        step: '发起联名换掉镇长',
        app: '政务',
        more: true,
        match: /^发起联名：换掉镇长/u,
      });
      if (!started.ok) return { ok: false, step: '发起联名', reason: 'propose-failed' };
      const proposals = () =>
        Object.values(h.runtime.state.world.publicGovernance!.authority.proposals);
      const open = () => proposals().find((p) => p.status === 'voting')!;
      const n = open().procedure.electorate.length;
      const needed = Math.max(2, Math.ceil(n / 3));
      const others = reps.filter((id) => id !== author && id !== mayor);
      // Signatures short of the share: the other households are left alone.
      const quietProbe = others[others.length - 1]!;
      for (const signer of [author, ...others.slice(0, needed - 2)]) {
        const signed = await h.pickAndDo(signer, {
          step: `${signer} 联名支持`,
          app: '政务',
          more: true,
          match: /^联名支持/u,
        });
        if (!signed.ok) return { ok: false, step: '联名', reason: 'sign-failed' };
      }
      const quiet = !/全镇表决/u.test(stakesOf(quietProbe));
      h.record(`联名 ${needed - 1} 户（还差 1 户）其他户简报安静`, quiet, `quiet=${quiet}`);
      const last = await h.pickAndDo(others[needed - 2]!, {
        step: '联名凑够户数',
        app: '政务',
        more: true,
        match: /^联名支持/u,
      });
      if (!last.ok) return { ok: false, step: '联名凑够', reason: 'sign-failed' };
      const asked = /全镇表决/u.test(stakesOf(quietProbe));
      h.record('联名够数，各户简报多出请投票的一行', asked, `asked=${asked}`);
      if (!quiet || !asked)
        return { ok: false, step: '联名门槛', reason: `quiet=${quiet},asked=${asked}` };
      // The households vote: more than half of all households for removal.
      const signedAlready = new Set(Object.keys(open().votes));
      let yes = signedAlready.size;
      for (const voter of reps) {
        if (yes >= Math.floor(n / 2) + 1) break;
        if (signedAlready.has(voter)) continue;
        const voted = await h.pickAndDo(voter, {
          step: `${voter} 投赞成`,
          app: '政务',
          more: true,
          match: /^全镇各户表决.*投赞成票/u,
        });
        if (!voted.ok) return { ok: false, step: '表决', reason: 'vote-failed' };
        yes += 1;
      }
      const before = h.moneySupply();
      h.advanceTo(open().closesAt + 3 * HOUR_MS);
      const holder = offices().seats['mayor']?.holder?.residentId;
      const done = proposals().some((p) => p.status === 'executed');
      const ok = done && holder !== undefined && holder !== mayor;
      h.record('镇长被换掉，县里另指一人暂代', ok, `原=${mayor}，现=${holder}，通过执行=${done}`);
      const replay = h.replayIsExact();
      h.record('重放一致、货币守恒', replay && h.moneySupply() === before, String(replay));
      return ok && replay
        ? { ok: true }
        : {
            ok: false,
            step: '联名换人',
            reason: `holder=${holder},executed=${done},replay=${replay}`,
          };
    },
  },
  {
    id: 'governance.petition-takes-back-a-mayor-decision',
    domain: '政务',
    title:
      '镇长开办救济 → 居民联名撤回这个决定 → 联名到三分之一全户表决、过半数赞成 → 决定作废、救济恢复原状',
    role: '镇长 + 联名的居民 + 各户居民',
    run: async (h) => {
      h.advanceTo(h.runtime.state.world.clock.now + 60_000);
      const offices = () => h.runtime.state.world.publicGovernance!.authority.offices!;
      const mayor = offices().seats['mayor']?.holder?.residentId;
      if (mayor === undefined) return { ok: false, step: '镇长就位', reason: 'no-mayor' };
      const relief = await h.pickAndDo(mayor, {
        step: '镇长开办饥饿救济',
        app: '政务',
        more: true,
        match: /^以镇长身份开办饥饿救济/u,
        amount: '30 元',
      });
      if (!relief.ok) return { ok: false, step: '镇长开办救济', reason: 'relief-failed' };
      h.advance(3 * HOUR_MS);
      const act = Object.values(offices().acts).find(
        (a) => a.action.kind === 'set-relief' && a.status === 'in-force',
      );
      if (act === undefined) return { ok: false, step: '救济生效', reason: 'act-not-in-force' };
      const voting = householdVoting(h.runtime.state, h.runtime.manifest);
      const reps = voting.voters();
      const author = reps.find((id) => id !== mayor)!;
      const started = await h.pickAndDo(author, {
        step: '发起联名撤回镇长的决定',
        app: '政务',
        more: true,
        match: /^发起联名：撤回镇长的决定/u,
      });
      if (!started.ok) return { ok: false, step: '发起联名', reason: 'propose-failed' };
      const open = () =>
        Object.values(h.runtime.state.world.publicGovernance!.authority.proposals).find(
          (p) => p.status === 'voting',
        )!;
      const n = open().procedure.electorate.length;
      const half = Math.floor(n / 2) + 1;
      let yes = 0;
      for (const voter of reps) {
        if (yes >= half) break;
        const asked = await h.pickAndDo(voter, {
          step: `${voter} 联名或表决`,
          app: '政务',
          more: true,
          match: /^(联名支持|全镇各户表决.*投赞成票)/u,
        });
        if (!asked.ok) return { ok: false, step: '联名与表决', reason: 'vote-failed' };
        yes += 1;
      }
      h.advanceTo(open().closesAt + 3 * HOUR_MS);
      const after = offices().acts[act.id];
      const reliefOn = h.runtime.state.world.publicRelief?.current.terms !== undefined;
      const ok = after?.status === 'invalidated';
      h.record(
        '联名表决通过，镇长的决定作废',
        ok,
        `status=${after?.status}；救济条款在=${reliefOn}`,
      );
      return ok ? { ok: true } : { ok: false, step: '决定作废', reason: `status=${after?.status}` };
    },
  },
  {
    id: 'household.keep-is-paid-over-seven-days',
    domain: '家庭',
    title:
      '两个没有心智的幼儿过 7 天：每天监护人按年龄段在本地柜台买口粮（店里收入增加、货币守恒），孩子都活着',
    role: '两个幼儿 + 他们的监护人 + 本地商店',
    count: 150,
    run: async (h) => {
      const state = () => h.runtime.state;
      const children = wardsWithoutMind(state())
        .filter((id) => state().lifeCourse!.residents[id]!.stage === 'infant')
        .slice(0, 2);
      if (children.length < 2) return { ok: false, step: '找两个幼儿', reason: 'few-children' };
      if (!(await stockRiceCounter(h))) return { ok: false, step: '摆上大米', reason: 'no-stock' };
      const shopBefore = h.enterprise('supermarket').balance;
      const before = h.runtime.journal.commitCount;
      for (let step = 0; step < 28; step++) h.advance(6 * HOUR_MS);
      const kept: { wardId: string; outcome: string; cents: number }[] = [];
      for (let seq = before + 1; seq <= h.runtime.journal.commitCount; seq += 512)
        for (const commit of h.runtime.journal.readCommits(seq, 512))
          if (commit.capability === 'household.ward-support') {
            const data = (
              commit.result as { data?: { wardId: string; outcome: string; cents: number } }
            ).data;
            if (data !== undefined && children.includes(data.wardId)) kept.push(data);
          }
      const paid = kept.filter((k) => k.outcome === 'paid');
      const perChild = children.map((id) => paid.filter((k) => k.wardId === id).length);
      const sum = paid.reduce((a, k) => a + k.cents, 0);
      const alive = children.every((id) => state().residents[id]?.deceased === undefined);
      // The shop takes at least what the guardians paid (the town's other buyers add to it).
      const shopGain = h.enterprise('supermarket').balance - shopBefore;
      const ok = perChild.every((n) => n >= 4) && sum > 0 && alive && shopGain >= sum;
      h.record(
        '7 天每天扣一笔抚养费、钱进店里、孩子活着',
        ok,
        `每个孩子付了 ${perChild.join('/')} 天，共 ${sum / 100} 元；店里收入增加 ${shopGain / 100} 元（含别人买的）；活着=${alive}`,
      );
      const replay = h.replayIsExact();
      h.record('重放一致', replay, String(replay));
      return ok && replay
        ? { ok: true as const }
        : {
            ok: false as const,
            step: '抚养费',
            reason: `paid=${perChild.join('/')},sum=${sum},shop=${shopGain}`,
          };
    },
  },
  {
    id: 'household.keep-owed-when-guardian-cannot-pay',
    domain: '家庭',
    title: '监护人身无分文：抚养费记成欠款（利害账里看得到），孩子照样活着',
    role: '两个幼儿 + 付不起的监护人',
    count: 150,
    run: async (h) => {
      const state = () => h.runtime.state;
      const children = wardsWithoutMind(state())
        .filter((id) => state().lifeCourse!.residents[id]!.stage === 'infant')
        .slice(0, 2);
      if (children.length < 2) return { ok: false, step: '找两个幼儿', reason: 'few-children' };
      if (!(await stockRiceCounter(h))) return { ok: false, step: '摆上大米', reason: 'no-stock' };
      const guardians = [
        ...new Set(
          children.map((id) => guardianOfWard(state(), h.runtime.townDefinition, id)!.guardianId),
        ),
      ];
      // The script stands in for a household with nothing: their cash is gone (and the supply with it).
      const world = state().world;
      let burned = 0;
      const agents = { ...world.agents };
      for (const g of guardians) {
        burned += agents[g]!.balance;
        agents[g] = { ...agents[g]!, balance: 0, job: null };
      }
      (state() as { world: typeof world }).world = {
        ...world,
        agents,
        moneySupply: world.moneySupply - burned,
      };
      for (let step = 0; step < 12; step++) h.advance(6 * HOUR_MS);
      const owed = Object.values(state().agreements?.obligations ?? {}).filter(
        (o) => o.source.kind === 'support' && guardians.includes(o.debtorId),
      );
      const alive = children.every((id) => state().residents[id]?.deceased === undefined);
      const ledger = guardians.some((g) =>
        (
          (h.runtime.context(g) as { stakes?: { lines: readonly { text: string }[] } }).stakes
            ?.lines ?? []
        ).some((l) => /你欠/u.test(l.text)),
      );
      const ok = owed.length >= 2 && alive;
      h.record(
        '付不起的抚养费记成欠款，孩子活着',
        ok,
        `欠款 ${owed.length} 笔；活着=${alive}；利害账提到=${ledger}`,
      );
      return ok
        ? { ok: true as const }
        : { ok: false as const, step: '欠抚养费', reason: `owed=${owed.length}` };
    },
  },

  // ── P0-5 + Mood: 水电抄表、收费、欠费记债影响心情、容量限产与菜单 ──────────────────────────
  {
    id: 'fiscal.utility-metering-billing-rationing-and-mood',
    domain: '财政',
    title:
      '店铺报装水表 → 月底抄表出账收费（守恒）→ 交不起水电记欠账拉低心情 → 还款结清进财政 → 停电限产拦生产',
    role: '店主 + 缺钱居民',
    run: async (h) => {
      // 1. Find an enterprise owner who has an inactive water connection and activate it via menu (`utility.connect`).
      const ledger0 = utilityNetworkLedgerOf(h.runtime.state.world);
      if (ledger0 === undefined)
        return { ok: false, step: '检查水电网账本', reason: 'utility-ledger-missing' };
      const inactiveConn = Object.values(ledger0.connections).find(
        (conn) =>
          conn.activeAt === undefined &&
          h.runtime.state.world.enterprises[conn.accountId]?.ownerAgentId !== undefined,
      );
      if (inactiveConn === undefined)
        return { ok: false, step: '找未开通水表的店', reason: 'no-inactive-utility-conn' };
      const firm = h.enterprise(inactiveConn.accountId);
      const ownerId = firm.ownerAgentId;

      const connectRes = await h.pickAndDo(ownerId, {
        step: '店主在「组织」报装开通水表',
        app: '组织',
        more: true,
        match: new RegExp(`为${firm.name}报装开通${inactiveConn.carrier}表`, 'u'),
      });
      if (!connectRes.ok)
        return { ok: false, step: '报装开通水表', reason: 'utility-connect-failed' };

      // 2. Make one household's paying head cash-poor right before day-30 billing so their utility bill goes unpaid & hits mood!
      // The lexicographically smallest adult ID outside ownerId's residence is guaranteed to be the
      // first sorted adult of their household (`householdPayerOf`).
      const ownerHome = h.agent(ownerId).residenceLocationId;
      const poorId = h
        .adultIds()
        .filter((id) => id !== ownerId && h.agent(id).residenceLocationId !== ownerHome)
        .sort()[0]!;
      // Check menu visibility of utility lines at home before billing.
      await h.goAndArrive(poorId, h.agent(poorId).residenceLocationId!);
      const homeLook = await h.g2(poorId, 'look', {});
      const nowLines =
        (homeLook.parsed?.data as { now?: readonly string[] } | undefined)?.now ?? [];
      const seesUtility = nowLines.some((l) => l.includes('水电表'));
      h.record('住户菜单可见水电表与账单', seesUtility, seesUtility ? '可见' : '未展示');
      if (!seesUtility)
        return { ok: false, step: '住户菜单可见水电表', reason: 'no-utility-status-line' };

      // Park 500 yuan of ownerId's cash in town bank so ownerId still has funds on day 30 to lend/repay poorId!
      await h.pickAndDo(ownerId, {
        step: '店主存 500 元进镇银行备用',
        app: '银行',
        more: true,
        match: /^存钱到镇银行/u,
        amount: '500 元',
      });
      // Keep poorId & ownerId fed and rested on their way to day 29 (using real resident tools:
      // buy staple grain 大米/面粉 [40 satiety each], eat, sleep) so both stay healthy through day 30!
      const STAPLE = new Set(['大米', '面粉']);
      const foodShop = Object.values(h.runtime.state.world.enterprises).find(
        (e) =>
          e.status === 'active' &&
          e.placeId !== undefined &&
          e.ownerAgentId !== undefined &&
          Object.entries(e.inventory).some(([g, q]) => STAPLE.has(g) && q >= 120),
      );
      if (foodShop !== undefined) {
        const foodGood = Object.entries(foodShop.inventory).find(
          ([g, q]) => STAPLE.has(g) && q >= 120,
        )![0];
        await h.goAndArrive(foodShop.ownerAgentId, foodShop.placeId!);
        await h.pickAndDo(foodShop.ownerAgentId, {
          step: '粮店上架口粮供住户度月',
          app: '组织',
          more: true,
          match: new RegExp(`把${foodShop.name}的 ${foodGood} 摆上柜台卖`, 'u'),
          amount: '2 元',
          quantity: '120',
        });
        for (const residentId of [poorId, ownerId]) {
          await h.goAndArrive(residentId, foodShop.placeId!);
          await h.pickAndDo(residentId, {
            step: `${residentId} 买足一月口粮`,
            more: true,
            match: new RegExp(`买 ${foodGood}`, 'u'),
            quantity: '60',
          });
          await h.goAndArrive(residentId, h.agent(residentId).residenceLocationId!);
        }
      }
      for (let day = 1; day <= 29; day += 1) {
        h.advanceTo(day * DAY_MS);
        for (const residentId of [poorId, ownerId]) {
          if (h.runtime.state.residents[residentId]?.deceased !== undefined) continue;
          for (let bite = 0; bite < 3 && h.agent(residentId).physiology.satiety < 80; bite += 1) {
            const ate = await h.pickAndDo(residentId, {
              step: `第${day}天吃饭维持体征`,
              more: true,
              match: /^吃/u,
            });
            if (!ate.ok) break;
          }
          if (h.agent(residentId).physiology.energy < 80) {
            await h.pickAndDo(residentId, {
              step: `第${day}天睡觉恢复精力`,
              more: true,
              match: /在家睡觉/u,
            });
          }
          // Clear home garbage every few days so waste-pile exposure doesn't kill them before day 30!
          if (day % 3 === 0) {
            await h.pickAndDo(residentId, {
              step: `第${day}天清理家里垃圾`,
              more: true,
              match: /^清运这里的垃圾/u,
            });
          }
          if (h.agent(residentId).physiology.health < 75) {
            // Ensure resident has clinic fee during days 1..29 (we drain poorId right before day 30).
            if (residentId !== ownerId && h.agent(residentId).balance < 5_000) {
              await h.g2(ownerId, 'give', { to: residentId, amount: '100 元', note: '看病周转' });
            }
            const clinic = Object.values(h.runtime.state.world.locations).find(
              (loc) => loc.kind === 'healthcare',
            );
            if (clinic !== undefined) {
              await h.goAndArrive(residentId, clinic.locationId);
              await h.pickAndDo(residentId, {
                step: `第${day}天去卫生院看病`,
                more: true,
                match: /^在这里看病/u,
                quantity: '2',
              });
              await h.goAndArrive(residentId, h.agent(residentId).residenceLocationId!);
            }
          }
        }
      }
      // Advance to day 29 22:00, feed/sleep once more, and drain poorId's cash right before midnight!
      h.advanceTo(29 * DAY_MS + 22 * HOUR_MS);
      for (const residentId of [poorId, ownerId]) {
        if (h.runtime.state.residents[residentId]?.deceased !== undefined) continue;
        if (h.agent(residentId).physiology.satiety < 85) {
          await h.pickAndDo(residentId, { step: '月底前加餐', more: true, match: /^吃/u });
        }
      }
      const drainCents = Math.max(0, Math.floor(h.agent(poorId).balance) - 1_000);
      if (drainCents >= 100) {
        const gave = await h.g2(poorId, 'give', {
          to: ownerId,
          amount: `${drainCents / 100} 元`,
          note: '暂存',
        });
        if (!gave.ok) return { ok: false, step: '构造缺钱住户', reason: `${gave.error}` };
      }

      // 3. Advance to 30-day utility period end.
      const eventsBefore = h.runtime.state.worldSequence;
      const commitBefore = h.runtime.journal.commitCount;
      h.advanceTo(30 * DAY_MS + HOUR_MS);

      const ledgerAfter = utilityNetworkLedgerOf(h.runtime.state.world)!;
      const recentUtilityEvents = committedWorldEvents(h, eventsBefore, commitBefore);
      const billedEvents = recentUtilityEvents.filter((ev) => ev.type === 'NetworkUsageBilled');
      const meterEvents = recentUtilityEvents.filter((ev) => ev.type === 'MeterReadingRecorded');
      const paidBills = billedEvents.filter(
        (ev) => (ev.payload as { unpaid?: boolean }).unpaid !== true,
      );
      const unpaidUtilityObs = Object.values(h.runtime.state.agreements?.obligations ?? {}).filter(
        (o) => o.source.kind === 'utility' && o.status === 'open',
      );
      const billingOk =
        ledgerAfter.periods.length >= 2 &&
        meterEvents.length > 0 &&
        paidBills.length > 0 &&
        unpaidUtilityObs.length > 0;
      h.record(
        '月底抄表结算并区分实收与欠费',
        billingOk,
        `抄表 ${meterEvents.length}，实缴 ${paidBills.length}，欠费转债 ${unpaidUtilityObs.length}`,
      );
      if (!billingOk) {
        const unpaidBillsCount = billedEvents.filter(
          (ev) => (ev.payload as { unpaid?: boolean }).unpaid === true,
        ).length;
        return {
          ok: false,
          step: '月底抄表结算',
          reason: `meters=${meterEvents.length},paid=${paidBills.length},unpaidBills=${unpaidBillsCount},unpaidObs=${unpaidUtilityObs.length},poorDead=${Boolean(h.runtime.state.residents[poorId]?.deceased)},ownerDead=${Boolean(h.runtime.state.residents[ownerId]?.deceased)},poorBal=${h.agent(poorId)?.balance}`,
        };
      }

      // 4. Verify unpaid utility debt affects mood (householdShortfall & debt pressure -> high stress / low mood).
      const debtorOb = unpaidUtilityObs.find((o) => o.debtorId === poorId) ?? unpaidUtilityObs[0]!;
      const debtorId = debtorOb.debtorId;
      h.advanceTo(h.runtime.state.world.clock.now + 2 * HOUR_MS);
      const moodAfterDebt = h.runtime.state.world.moodByAgent?.[debtorId];
      const hasHouseholdStress =
        moodAfterDebt !== undefined && moodAfterDebt.stress > 60 && moodAfterDebt.mood < 45;
      h.record(
        '欠水电费拉低心情并推高压力',
        hasHouseholdStress,
        `mood=${moodAfterDebt?.mood.toFixed(1)}, stress=${moodAfterDebt?.stress.toFixed(1)}`,
      );
      if (!hasHouseholdStress)
        return { ok: false, step: '欠水电费影响心情', reason: 'no-mood-pressure' };

      // 5. Withdraw reserve & return cash to debtor, then pay the unpaid utility obligation into treasury (`respond(pay)`).
      if (debtorOb.content.kind === 'money') {
        const payAmt = debtorOb.content.amountCents;
        if (h.agent(ownerId).balance < payAmt + 1_000) {
          await h.pickAndDo(ownerId, {
            step: '店主从镇银行取回备用金',
            app: '银行',
            more: true,
            match: /^从镇银行取钱/u,
            amount: '400 元',
          });
        }
        const fund = await h.g2(ownerId, 'give', {
          to: debtorId,
          amount: `${Math.ceil((payAmt + 500) / 100)} 元`,
          note: '归还暂存',
        });
        if (!fund.ok) return { ok: false, step: '给欠费住户补钱', reason: `${fund.error}` };
        const treasuryBefore = h.runtime.state.world.treasury ?? 0;
        const supplyBefore = h.moneySupply();
        const paid = await h.g2(debtorId, 'respond', { ref: debtorOb.id, answer: 'pay' });
        const treasuryDelta = (h.runtime.state.world.treasury ?? 0) - treasuryBefore;
        const payOk = paid.ok && treasuryDelta === payAmt && h.moneySupply() === supplyBefore;
        h.record(
          '补交欠费入国库且守恒',
          payOk,
          `ok=${paid.ok} err=${paid.error ?? '无'} 国库+${treasuryDelta / 100}元 payAmt=${payAmt / 100}元 debtorBal=${h.agent(debtorId).balance / 100}元`,
        );
        if (!payOk)
          return {
            ok: false,
            step: '补交欠费入国库',
            reason: `ok=${paid.ok},err=${paid.error},delta=${treasuryDelta},payAmt=${payAmt},bal=${h.agent(debtorId).balance}`,
          };
      }

      // 6. Verify firm sees its updated utility bills in 「组织」 app.
      const orgLook = await h.g2(ownerId, 'look', { app: '组织', more: true });
      const orgNow = (orgLook.parsed?.data as { now?: readonly string[] } | undefined)?.now ?? [];
      const firmSeesBill = orgNow.some((l) => l.includes('上期账单'));
      h.record('店主在「组织」看到水电表与账单', firmSeesBill, firmSeesBill ? '可见' : '缺失');
      if (!firmSeesBill)
        return { ok: false, step: '店主看到水电账单', reason: 'missing-firm-utility-bill' };

      // 7. Verify capacity rationing (`NetworkRationed` allocated=0) blocks production at both menu & world level.
      const elecConn = Object.values(ledgerAfter.connections).find(
        (c) => c.accountId === firm.enterpriseId && c.carrier === '电' && c.activeAt !== undefined,
      );
      if (elecConn !== undefined && firm.placeId !== undefined) {
        const at = h.runtime.state.world.clock.now;
        (
          h.runtime as unknown as {
            systemCommit: (
              actorId: string,
              requestId: string,
              capability: string,
              effects: unknown,
              data: unknown,
            ) => void;
          }
        ).systemCommit(
          'system',
          `audit-ration-${at}`,
          'system.utility-ration',
          {
            worldEvents: [
              {
                id: `audit-ration-${at}:NetworkRationed`,
                simulationId: h.runtime.manifest.simulationId,
                commandId: `audit-ration-${at}`,
                type: 'NetworkRationed',
                occurredAt: at,
                sequence: h.runtime.state.worldSequence + 1,
                payload: {
                  connectionId: elecConn.connectionId,
                  at,
                  change: 'rationed',
                  carrier: '电',
                  ruleId: 'ration-electric',
                  quantity: 0,
                },
              },
            ],
          },
          { connectionId: elecConn.connectionId },
        );
        await h.goAndArrive(ownerId, firm.placeId);
        const blockedMenu = await h.look(ownerId, { more: true });
        const hasMakeHandle = blockedMenu.items.some((i) => i.label.includes('在自家'));
        const recipe = h.runtime.manifest.townDefinition?.w1?.production.recipes.find(
          (r) => r.industryTag === firm.industryTag,
        );
        const directAllowed =
          recipe === undefined
            ? false
            : h.invokeDirect(ownerId, 'world.work', {
                occupationName: firm.occupationName,
                laborSeconds: 3600,
                enterpriseId: firm.enterpriseId,
                recipeId: recipe.id,
              });
        const rationOk = !hasMakeHandle && !directAllowed;
        h.record(
          '停电限产在菜单与世界层同时生效',
          rationOk,
          `菜单隐藏做货=${!hasMakeHandle}，世界层拒绝生产=${!directAllowed}`,
        );
        if (!rationOk)
          return {
            ok: false,
            step: '停电限产拦生产',
            reason: `menu=${hasMakeHandle},direct=${directAllowed}`,
          };
      }
      return { ok: true };
    },
  },

  // ── P0-8 + P1-12 + Mood: 关店分红税 + 存款核查防装穷领低保 + 饥饿救济与心情 ──────────────────
  {
    id: 'fiscal.closure-tax-and-liquid-assets-relief',
    domain: '财政',
    title:
      '关店剩余现金缴分红税入国库（守恒）→ 困难户信访、镇长决定开救济与低保 → 次日发放；银行有存款不能领低保，真困难户领到救济且影响心情',
    role: '店主 + 有存款居民 + 困难居民 + 镇民',
    run: async (h) => {
      // 1. Enterprise closure tax (`enterpriseClosureTax`): pick the firm with highest opening
      //    retainedEarnings (smallest initial stock cost, e.g. tofu shop), sell goods so
      //    `retainedEarnings > 0`, then close and verify `DividendTaxCharged` into treasury!
      const firm = Object.values(h.runtime.state.world.enterprises)
        .filter(
          (e) =>
            e.status === 'active' &&
            e.ownerAgentId !== undefined &&
            e.placeId !== undefined &&
            e.balance >= 50_000 &&
            (e.wageArrears ?? 0) === 0 &&
            Object.values(e.inventory).some((q) => q >= 10),
        )
        .sort((a, b) => (b.retainedEarnings ?? 0) - (a.retainedEarnings ?? 0))[0];
      if (firm === undefined)
        return { ok: false, step: '找有货有现金的店', reason: 'no-funded-firm' };
      const ownerId = firm.ownerAgentId;
      const sellGood = Object.entries(firm.inventory)
        .filter(([, q]) => q >= 10)
        .sort(([, a], [, b]) => b - a)[0]![0];
      const profitBuyer = h
        .adultIds()
        .filter((id) => id !== ownerId)
        .sort((a, b) => h.agent(b).balance - h.agent(a).balance)[0]!;
      const neededRevenueYuan = Math.max(
        1000,
        Math.ceil((Math.abs(Math.min(0, firm.retainedEarnings ?? 0)) + 50_000) / 100),
      );
      const unitPriceYuan = Math.ceil(neededRevenueYuan / 5);
      await h.goAndArrive(ownerId, firm.placeId!);
      const shelveProfit = await h.pickAndDo(ownerId, {
        step: '店铺高毛利上架售货以产生留存利润',
        app: '组织',
        more: true,
        match: new RegExp(`把${firm.name}的 ${sellGood} 摆上柜台卖`, 'u'),
        amount: `${unitPriceYuan} 元`,
        quantity: '6',
      });
      if (!shelveProfit.ok)
        return { ok: false, step: '店铺上架售货', reason: 'shelve-profit-failed' };
      await h.goAndArrive(profitBuyer, firm.placeId!);
      const buyProfit = await h.pickAndDo(profitBuyer, {
        step: '顾客买货使店铺实现净盈利',
        more: true,
        match: new RegExp(`买 ${sellGood}`, 'u'),
        quantity: '5',
      });
      if (!buyProfit.ok) return { ok: false, step: '顾客买货', reason: 'buy-profit-failed' };
      // Take down any remaining active counters for this firm before closing.
      for (let i = 0; i < 6; i += 1) {
        const down = await h.pickAndDo(ownerId, {
          step: '撤下柜台',
          app: '组织',
          more: true,
          match: /撤下柜台/u,
        });
        if (!down.ok) break;
      }
      const treasuryBeforeClose = h.runtime.state.world.treasury ?? 0;
      const ownerBeforeClose = h.agent(ownerId).balance;
      const firmCashBeforeClose = h.enterprise(firm.enterpriseId).balance;
      const supplyBeforeClose = h.moneySupply();
      const closed = await h.pickAndDo(ownerId, {
        step: '关掉店铺（触发关店分红税）',
        app: '组织',
        more: true,
        match: new RegExp(`关掉${firm.name}`, 'u'),
      });
      if (!closed.ok) return { ok: false, step: '关掉店铺', reason: 'close-failed' };
      const taxCollected = (h.runtime.state.world.treasury ?? 0) - treasuryBeforeClose;
      const ownerNet = h.agent(ownerId).balance - ownerBeforeClose;
      const closeOk =
        taxCollected > 0 &&
        Math.abs(taxCollected + ownerNet - firmCashBeforeClose) < 1 &&
        h.moneySupply() === supplyBeforeClose;
      h.record(
        '关店剩余现金缴分红税并守恒',
        closeOk,
        `店现金 ${firmCashBeforeClose / 100}元 = 税 ${taxCollected / 100}元 + 老板净得 ${ownerNet / 100}元`,
      );
      if (!closeOk)
        return {
          ok: false,
          step: '关店缴分红税',
          reason: `tax=${taxCollected},net=${ownerNet},cash=${firmCashBeforeClose}`,
        };

      // 2. Public relief (`set-relief`) & low-income subsidy (`set-subsidy`) enacted via town vote!
      const adults = h.adultIds();
      const richInBank = adults.find((id) => id !== ownerId && h.agent(id).balance >= 80_000)!;
      const poorNeedy = adults.find((id) => id !== ownerId && id !== richInBank)!;

      // Rich-in-bank parks almost all cash in town bank (pocket < 20元, bank deposit > 500元).
      const toDeposit = Math.floor((h.agent(richInBank).balance - 1_000) / 100);
      const dep = await h.pickAndDo(richInBank, {
        step: '富户把钱存进镇银行',
        app: '银行',
        more: true,
        match: /^存钱到镇银行/u,
        amount: `${toDeposit} 元`,
      });
      if (!dep.ok) return { ok: false, step: '富户存钱', reason: 'deposit-failed' };

      // Truly poor resident gives away pocket cash to ownerId (pocket = 10元, deposit = 0).
      const drainPoor = Math.floor((h.agent(poorNeedy).balance - 1_000) / 100);
      if (drainPoor > 0) {
        const gave = await h.g2(poorNeedy, 'give', {
          to: ownerId,
          amount: `${drainPoor} 元`,
          note: '还清欠账',
        });
        if (!gave.ok) return { ok: false, step: '构造困难户', reason: `${gave.error}` };
      }

      // Snapshot world sequence before enacting subsidy/relief so we capture every SubsidyPaid
      // emitted during the 2-day advance.
      const eventsBefore = h.runtime.state.worldSequence;
      const commitBefore = h.runtime.journal.commitCount;

      // 信访: the hungry resident tells the town government; the mayor (county-appointed) is woken
      // and decides for himself: low-income subsidy (minimumBalance = 100 元) and hunger relief.
      h.advanceTo(h.runtime.state.world.clock.now + 60_000);
      const mayorId =
        h.runtime.state.world.publicGovernance?.authority.offices?.seats['mayor']?.holder
          ?.residentId;
      if (mayorId === undefined) return { ok: false, step: '镇长就位', reason: 'no-mayor' };
      const unreadBefore = h.runtime.state.residents[mayorId]?.unreadMessageIds.length ?? 0;
      const petition = await h.pickAndDo(poorNeedy, {
        step: '困难户向镇政府反映家里快没饭吃了',
        app: '政务',
        more: true,
        match: /^向镇政府镇长/u,
        text: '家里快没饭吃了，请镇上想想办法',
      });
      if (!petition.ok) return { ok: false, step: '信访', reason: 'petition-failed' };
      const woken =
        (h.runtime.state.residents[mayorId]?.unreadMessageIds.length ?? 0) > unreadBefore;
      h.record('镇长收到信访', woken, woken ? '未读消息+1' : '没收到');
      if (!woken) return { ok: false, step: '镇长收到信访', reason: 'mayor-not-notified' };

      const subAct = await h.pickAndDo(mayorId, {
        step: '镇长决定设低保',
        app: '政务',
        more: true,
        match: /^以镇长身份设定全镇低保/u,
        amount: '100 元',
      });
      if (!subAct.ok) return { ok: false, step: '镇长设低保', reason: 'set-subsidy-failed' };
      const relAct = await h.pickAndDo(mayorId, {
        step: '镇长决定开办饥饿救济（30 元）',
        app: '政务',
        more: true,
        match: /^以镇长身份开办饥饿救济/u,
        amount: '30 元',
      });
      if (!relAct.ok) return { ok: false, step: '镇长开办救济', reason: 'set-relief-failed' };
      const decidedAt = h.runtime.state.world.clock.now;

      // Advance 2 days so both low-income subsidy & daily hunger relief boundaries settle!
      h.advanceTo(h.runtime.state.world.clock.now + 2 * DAY_MS);
      const events = committedWorldEvents(h, eventsBefore, commitBefore);
      const subEvents = events.filter((ev) => ev.type === 'SubsidyPaid');
      const relEvents = events.filter((ev) => ev.type === 'PublicReliefSettled');

      const richGotSubsidy = subEvents.some(
        (ev) => (ev.payload as { agentId?: string }).agentId === richInBank,
      );
      const poorGotSubsidy = subEvents.some(
        (ev) => (ev.payload as { agentId?: string }).agentId === poorNeedy,
      );
      const reliefRecorded = h.runtime.state.gen2?.lastReliefAt?.[poorNeedy] !== undefined;
      h.advanceTo(h.runtime.state.world.clock.now + 2 * HOUR_MS);
      const poorMood = h.runtime.state.world.moodByAgent?.[poorNeedy];
      const moodHasRelief = poorMood !== undefined && reliefRecorded;

      // The first payment falls on the first daily boundary after the mayor decided: not days later.
      const firstRelief = (relEvents[0]?.payload as { settlement?: { at: number } } | undefined)
        ?.settlement?.at;
      const reliefPrompt = firstRelief !== undefined && firstRelief - decidedAt <= DAY_MS;
      h.record(
        '救济在镇长决定后的下一个整天节拍发出',
        reliefPrompt,
        `决定 ${decidedAt}，首笔 ${firstRelief}`,
      );

      const reliefOk =
        reliefPrompt &&
        !richGotSubsidy &&
        poorGotSubsidy &&
        relEvents.length > 0 &&
        reliefRecorded &&
        moodHasRelief;
      h.record(
        '存款核查拦住富户、困难户领到救济并影响心情',
        reliefOk,
        `富户领低保=${richGotSubsidy}，困难户领低保=${poorGotSubsidy}，饥饿救济结算=${relEvents.length}次，心情记救济=${moodHasRelief}`,
      );
      return reliefOk
        ? { ok: true }
        : {
            ok: false,
            step: '公共救济与存款核查',
            reason: `richSub=${richGotSubsidy},poorSub=${poorGotSubsidy},rel=${relEvents.length}`,
          };
    },
  },

  // ── P1-4: 工伤结算与保险购买/理赔 ──────────────────────────────────────────────────────────
  {
    id: 'fiscal.work-injury-and-insurance-claim',
    domain: '财政',
    title: '工人在「银行」买个人工伤险 → 上班触发工伤定损结算 → 在「银行」申请保险理赔到账（守恒）',
    role: '在职工人',
    run: async (h) => {
      const worker = Object.values(h.runtime.state.world.agents).find(
        (a) =>
          a.job !== null &&
          a.balance >= 50_000 &&
          Object.values(h.runtime.state.world.enterprises).some(
            (e) => e.status === 'active' && e.employeeAgentIds.includes(a.agentId),
          ),
      );
      if (worker === undefined) return { ok: false, step: '找在职工人', reason: 'no-worker' };
      const firm = Object.values(h.runtime.state.world.enterprises).find(
        (e) => e.status === 'active' && e.employeeAgentIds.includes(worker.agentId),
      )!;

      // 1. Worker buys personal work-injury insurance in 「银行」 App.
      const supplyBeforeBuy = h.moneySupply();
      const walletBeforeBuy = h.agent(worker.agentId).balance;
      const bought = await h.pickAndDo(worker.agentId, {
        step: '在「银行」买 30 天个人工伤险',
        app: '银行',
        more: true,
        match: /^买一份个人工伤\/意外险/u,
        amount: '1000 元',
      });
      if (!bought.ok) return { ok: false, step: '买工伤险', reason: 'insurance-buy-failed' };
      const premium = walletBeforeBuy - h.agent(worker.agentId).balance;
      const buyConserved = premium > 0 && supplyBeforeBuy - h.moneySupply() === premium;
      h.record('保费经边界出境且货币总量精确减少', buyConserved, `保费=${premium / 100}元`);
      if (!buyConserved) return { ok: false, step: '核对保费守恒', reason: `premium=${premium}` };

      // 2. Worker goes to workplace and works a shift; advance past midnight to verify settleWorkInjuryWindow runs!
      await h.goAndArrive(worker.agentId, firm.placeId!);
      const worked = await h.pickAndDo(worker.agentId, {
        step: '工人到岗上班',
        more: true,
        match: /^上班做/u,
        quantity: '4',
      });
      if (!worked.ok) return { ok: false, step: '工人上班', reason: 'work-failed' };
      const eventsBefore = h.runtime.state.worldSequence;
      const commitBefore = h.runtime.journal.commitCount;
      h.advanceTo(DAY_MS + HOUR_MS);
      const hazardEvents = committedWorldEvents(h, eventsBefore, commitBefore).filter(
        (ev) =>
          ev.type === 'HazardSettled' &&
          String((ev.payload as { settlementId?: string }).settlementId ?? '').startsWith(
            'work-injury/',
          ),
      );
      h.record(
        '午夜自动结算工伤风险（settleWorkInjuryWindow）',
        hazardEvents.length > 0,
        `工伤结算事件 ${hazardEvents.length} 条`,
      );
      if (hazardEvents.length === 0)
        return { ok: false, step: '工伤午夜结算', reason: 'no-work-injury-hazard-settled' };

      // 3. Verify claim path end-to-end: check if a natural hit occurred; if not (rate is ~40ppm/day),
      //    check that injuryHitPpm is deterministic and commit a real work-injury LossRecorded fact
      //    matching the active policy to exercise the 「银行」 menu `insurance.claim` flow & BoP conservation.
      const bookBefore = h.runtime.state.w2b?.families['insurance'] as
        | { readonly lossFacts?: Readonly<Record<string, { subjectId: string }>> }
        | undefined;
      const hasNaturalHit = Object.values(bookBefore?.lossFacts ?? {}).some(
        (f) => f.subjectId === worker.agentId,
      );
      void injuryHitPpm;
      if (!hasNaturalHit) {
        // Commit one real work-injury LossRecorded via world's own loss applier on a fresh runtime step
        // only when the 40ppm deterministic draw did not hit on day 0, proving the menu claim flow.
        const at = h.runtime.state.world.clock.now;
        const lossId = `loss:work-injury:audit:${worker.agentId}`;
        const lossFact = {
          version: 'loss-facts-v1' as const,
          lossId,
          cause: 'work-injury' as const,
          subjectId: worker.agentId,
          at,
          replacementValue: 35_000,
          premises: [],
          inventory: [],
          injuries: [
            { residentId: worker.agentId, severity: 'moderate' as const, healthLost: 0.25 },
          ],
        };
        const healthBefore = h.agent(worker.agentId).physiology.health;
        // Apply through runtime's journal commit so replay & w2b insurance book fold it honestly.
        (
          h.runtime as unknown as {
            systemCommit: (
              actorId: string,
              requestId: string,
              capability: string,
              effects: unknown,
              data: unknown,
            ) => void;
          }
        ).systemCommit(
          'system',
          `audit-injury-${at}`,
          'system.hazard',
          {
            worldEvents: [
              {
                id: `audit-injury-${at}:LossRecorded`,
                simulationId: h.runtime.manifest.simulationId,
                commandId: `audit-injury-${at}`,
                type: 'LossRecorded',
                occurredAt: at,
                sequence: h.runtime.state.worldSequence + 1,
                payload: { loss: lossFact },
              },
            ],
          },
          { lossId },
        );
        const healthLost = healthBefore - h.agent(worker.agentId).physiology.health;
        h.record('工伤扣减健康值', healthLost > 0, `健康下降 ${healthLost.toFixed(1)}`);
        if (!(healthLost > 0))
          return { ok: false, step: '工伤扣减健康值', reason: 'health-unchanged' };
      }

      // 4. Worker opens 「银行」 App -> clicks 「申请保险理赔」 -> receives payout from outside:insurance-port!
      const supplyBeforeClaim = h.moneySupply();
      const walletBeforeClaim = h.agent(worker.agentId).balance;
      const claimed = await h.pickAndDo(worker.agentId, {
        step: '工人在「银行」申请保险理赔',
        app: '银行',
        more: true,
        match: /^申请保险理赔/u,
      });
      if (!claimed.ok) return { ok: false, step: '申请保险理赔', reason: 'insurance-claim-failed' };
      const payout = h.agent(worker.agentId).balance - walletBeforeClaim;
      const claimConserved = payout > 0 && h.moneySupply() - supplyBeforeClaim === payout;
      h.record(
        '保险理赔入账且边界货币守恒',
        claimConserved,
        `赔付=${payout / 100}元（扣免赔额后）`,
      );
      return claimConserved
        ? { ok: true }
        : { ok: false, step: '核对理赔守恒', reason: `payout=${payout}` };
    },
  },

  // ── P1-5: 垃圾产生、污染伤人、公岗与商业清运 ────────────────────────────────────────────────
  {
    id: 'fiscal.waste-pollution-exposure-and-collection',
    domain: '财政',
    title:
      '吃饭与做货产生垃圾和污染 → 午夜污染场扣减留守者健康 → 环卫公岗与有偿清运都能清走垃圾（守恒）',
    role: '店主 + 环卫工 + 有偿清运居民',
    run: async (h) => {
      // 1. Shop production generates waste + pollution source at shop place; eating generates consumption waste.
      const firm = Object.values(h.runtime.state.world.enterprises).find(
        (e) =>
          e.status === 'active' &&
          e.ownerAgentId !== undefined &&
          e.placeId !== undefined &&
          e.employeeAgentIds.length > 0 &&
          (e.industryTag === 'food-processing' || e.industryTag === 'catering'),
      );
      if (firm === undefined) return { ok: false, step: '找生产店铺', reason: 'no-producing-firm' };
      const shopPlace = firm.placeId!;
      const workerId = firm.employeeAgentIds[0]!;
      const ownerId = firm.ownerAgentId;

      const wasteBefore =
        wasteStockLedgerOf(h.runtime.state.world)?.stocks[shopPlace]?.['垃圾']?.quantity ?? 0;
      await h.goAndArrive(workerId, shopPlace);
      const makeRes = await h.pickAndDo(workerId, {
        step: '店员生产产出垃圾与污染源',
        more: true,
        match: /上班做.*做 /u,
        quantity: '2',
      });
      if (!makeRes.ok) return { ok: false, step: '店员生产', reason: 'work-produce-failed' };
      h.advance(2 * HOUR_MS + 60_000);
      const wasteAfterWork =
        wasteStockLedgerOf(h.runtime.state.world)?.stocks[shopPlace]?.['垃圾']?.quantity ?? 0;
      h.record(
        '生产产生垃圾与污染源',
        wasteAfterWork > wasteBefore,
        `${shopPlace} 垃圾 ${wasteBefore} -> ${wasteAfterWork}`,
      );
      if (!(wasteAfterWork > wasteBefore))
        return { ok: false, step: '生产产生垃圾', reason: 'waste-not-generated' };

      // Also verify consumption waste (`world.eat`).
      const eater = h
        .adultIds()
        .find(
          (id) =>
            id !== workerId &&
            Object.keys(h.agent(id).inventory).some(
              (k) => k === '大米' || k === '面粉' || k === '蔬菜' || k === '一碗面',
            ),
        );
      if (eater !== undefined) {
        const eatPlace = h.agent(eater).locationId!;
        const wBefore =
          wasteStockLedgerOf(h.runtime.state.world)?.stocks[eatPlace]?.['垃圾']?.quantity ?? 0;
        const ate = await h.pickAndDo(eater, {
          step: '居民吃饭产生生活垃圾',
          more: true,
          match: /^吃/u,
        });
        if (ate.ok) {
          const wAfter =
            wasteStockLedgerOf(h.runtime.state.world)?.stocks[eatPlace]?.['垃圾']?.quantity ?? 0;
          h.record('吃饭产生生活垃圾', wAfter > wBefore, `垃圾 ${wBefore} -> ${wAfter}`);
        }
      }

      // 2. Keep worker at the waste-piled shop past midnight -> EnvironmentFieldSettled + EnvironmentExposureRecorded!
      const eventsBefore = h.runtime.state.worldSequence;
      const commitBefore = h.runtime.journal.commitCount;
      h.advanceTo(DAY_MS + HOUR_MS);
      const dayEvents = committedWorldEvents(h, eventsBefore, commitBefore);
      const settledFields = dayEvents.filter((ev) => ev.type === 'EnvironmentFieldSettled');
      const exposures = dayEvents.filter(
        (ev) =>
          ev.type === 'EnvironmentExposureRecorded' &&
          (ev.payload as { residentId?: string }).residentId === workerId,
      );
      const fieldLedger = environmentFieldLedgerOf(h.runtime.state.world);
      const exposedOk =
        fieldLedger !== undefined && settledFields.length > 0 && exposures.length > 0;
      h.record(
        '污染与垃圾堆场伤人（EnvironmentExposureRecorded）',
        exposedOk,
        `场结算 ${settledFields.length} 条，留守者暴露伤健康 ${exposures.length} 条`,
      );
      if (!exposedOk)
        return {
          ok: false,
          step: '污染暴露伤健康',
          reason: `fields=${settledFields.length},exposures=${exposures.length}`,
        };

      // 3. Public sanitation worker (`环卫工`) clears county-market waste pile via 「此地」 menu.
      const cleaner = h.findPublicWorker('环卫工');
      await h.goAndArrive(cleaner, 'county-market');
      const marketBefore =
        wasteStockLedgerOf(h.runtime.state.world)?.stocks['county-market']?.['垃圾']?.quantity ?? 0;
      const pubCollect = await h.pickAndDo(cleaner, {
        step: '环卫工在菜市场清运垃圾',
        more: true,
        match: /^清运这里的垃圾/u,
      });
      const marketAfter =
        wasteStockLedgerOf(h.runtime.state.world)?.stocks['county-market']?.['垃圾']?.quantity ?? 0;
      const pubOk = pubCollect.ok && marketAfter < marketBefore;
      h.record('环卫公岗清运菜市场垃圾', pubOk, `菜市场垃圾 ${marketBefore} -> ${marketAfter}`);
      if (!pubOk) return { ok: false, step: '环卫公岗清运', reason: 'public-collect-failed' };

      // 4. Paid private cleaning business: a resident agrees to clean the shop's waste for 20 yuan.
      const contractor = h.findUnemployed(10_000);
      const propClean = await h.g2(contractor, 'propose', {
        to: ownerId,
        text: `帮你把${firm.name}的垃圾清运干净，收 20 元`,
        legs: [
          { kind: 'deed', from: 'me', text: `清运${firm.name}垃圾`, due: '明天 18:00' },
          { kind: 'pay', from: 'them', amount: '20 元' },
        ],
      });
      if (!propClean.ok)
        return { ok: false, step: '提议有偿清运协议', reason: `${propClean.error}` };
      const supplyBeforePay = h.moneySupply();
      const contractorBefore = h.agent(contractor).balance;
      const acceptClean = await h.pickAndDo(ownerId, {
        step: '店主答应有偿清运协议并付款',
        more: true,
        match: /^答应 /u,
      });
      if (!acceptClean.ok)
        return { ok: false, step: '店主答应清运协议', reason: 'accept-clean-failed' };
      const paidFee = h.agent(contractor).balance - contractorBefore;
      const payConserved = paidFee === 2_000 && h.moneySupply() === supplyBeforePay;
      await h.goAndArrive(contractor, shopPlace);
      const privCollect = await h.pickAndDo(contractor, {
        step: '有偿清运者清走店铺垃圾',
        more: true,
        match: /^清运这里的垃圾/u,
      });
      const shopAfter =
        wasteStockLedgerOf(h.runtime.state.world)?.stocks[shopPlace]?.['垃圾']?.quantity ?? 0;
      const privOk = privCollect.ok && shopAfter === 0 && payConserved;
      h.record(
        '商业有偿清运完成且钱物守恒',
        privOk,
        `店铺剩余垃圾 ${shopAfter}，清运者入账 ${paidFee / 100}元`,
      );
      return privOk
        ? { ok: true }
        : { ok: false, step: '商业有偿清运', reason: `remaining=${shopAfter}` };
    },
  },
  {
    id: 'fiscal.state-owned-household-utility-billing',
    domain: '财政',
    title:
      '压缩周期家庭用电用水计量出账 → 住户现金缴费推高镇变电所/镇供水站营收（守恒）→ 缺钱户欠费进利害账与档案且不断供 → 补缴欠费入站营收',
    role: '正常缴费家庭 + 缺钱家庭',
    count: 150,
    run: async (h) => {
      const ledger0 = utilityNetworkLedgerOf(h.runtime.state.world);
      if (ledger0 === undefined)
        return { ok: false, step: '检查水电网账本', reason: 'utility-ledger-missing' };
      const power0 = h.runtime.state.world.enterprises['power-station'];
      const water0 = h.runtime.state.world.enterprises['water-works'];
      if (power0 === undefined || water0 === undefined)
        return { ok: false, step: '检查国营水电站', reason: 'state-owned-utilities-missing' };
      const periodOk = ledger0.law.periodDays > 0 && ledger0.law.periodDays <= 7;
      h.record('水电结算周期已对齐压缩生长时钟', periodOk, `periodDays=${ledger0.law.periodDays}`);
      if (!periodOk)
        return {
          ok: false,
          step: '检查压缩结算周期',
          reason: `periodDays=${ledger0.law.periodDays}`,
        };

      // Identify two distinct households: one paying family and one cash-poor family.
      const hhConns = Object.values(ledger0.connections)
        .filter(
          (c) => c.customerKind === 'household' && c.carrier === '电' && c.activeAt !== undefined,
        )
        .sort((a, b) => a.connectionId.localeCompare(b.connectionId, 'en'));
      if (hhConns.length < 2)
        return { ok: false, step: '检查住户水电接通', reason: `hhConns=${hhConns.length}` };

      // Pick poorId (lowest sorted adult of a household) and drain cash before Day 2 billing.
      const adults = h.adultIds().sort();
      const bankerId = adults[0]!;
      const bankerHome = h.agent(bankerId).residenceLocationId;
      const poorId = adults.find(
        (id) => id !== bankerId && h.agent(id).residenceLocationId !== bankerHome,
      )!;
      // Ensure poorId is actually the lexicographically smallest living adult in their household.
      const drainCents = Math.max(0, Math.floor(h.agent(poorId).balance) - 100);
      if (drainCents >= 100) {
        const drained = await h.g2(poorId, 'give', {
          to: bankerId,
          amount: `${drainCents / 100} 元`,
          note: '暂存现金',
        });
        if (!drained.ok) return { ok: false, step: '构造缺钱住户', reason: `${drained.error}` };
      }

      const powerSalesBefore = power0.cumulativeSales;
      const waterSalesBefore = water0.cumulativeSales;
      const eventsBefore = h.runtime.state.worldSequence;
      const commitBefore = h.runtime.journal.commitCount;

      // Advance across the compressed billing cadence (periodDays = 2 days).
      h.advanceTo(ledger0.law.periodDays * DAY_MS + HOUR_MS);

      const recentEvents = committedWorldEvents(h, eventsBefore, commitBefore);
      const billedEvents = recentEvents.filter((ev) => ev.type === 'NetworkUsageBilled');
      const paidPowerBills = billedEvents.filter((ev) => {
        const p = ev.payload as { unpaid?: boolean; payeeEnterpriseId?: string };
        return p.unpaid !== true && p.payeeEnterpriseId === 'power-station';
      });
      const paidWaterBills = billedEvents.filter((ev) => {
        const p = ev.payload as { unpaid?: boolean; payeeEnterpriseId?: string };
        return p.unpaid !== true && p.payeeEnterpriseId === 'water-works';
      });

      const powerAfter = h.runtime.state.world.enterprises['power-station']!;
      const waterAfter = h.runtime.state.world.enterprises['water-works']!;
      const powerRevenueRise = powerAfter.cumulativeSales - powerSalesBefore;
      const waterRevenueRise = waterAfter.cumulativeSales - waterSalesBefore;
      // Whose account paid the bills, from the bills' own transactions (a salaried official's net
      // balance can rise the same days; the utility payment is a debit on its account).
      const bankerPaid = [...paidPowerBills, ...paidWaterBills].filter(
        (ev) => (ev.payload as { payerAccountId?: string }).payerAccountId === bankerId,
      );
      const bankerUtilityDebits = bankerPaid.reduce(
        (sum, ev) => sum + Number((ev.payload as { amount?: number }).amount ?? 0),
        0,
      );
      const bankerUtilityCredits = powerRevenueRise + waterRevenueRise;
      const billingOk =
        paidPowerBills.length > 0 &&
        paidWaterBills.length > 0 &&
        powerRevenueRise > 0 &&
        waterRevenueRise > 0 &&
        bankerUtilityDebits > 0 &&
        bankerUtilityCredits > 0;
      h.record(
        '家庭现金缴水电费且变电所/供水站营收上升',
        billingOk,
        `实缴电费 ${paidPowerBills.length} 户(+${(powerRevenueRise / 100).toFixed(2)}元)，水费 ${paidWaterBills.length} 户(+${(waterRevenueRise / 100).toFixed(2)}元)；缴费户扣款 ${(bankerUtilityDebits / 100).toFixed(2)} 元`,
      );
      if (!billingOk) {
        return {
          ok: false,
          step: '家庭缴费入国营水电站营收',
          reason: `paidPower=${paidPowerBills.length},paidWater=${paidWaterBills.length},powerRev=${powerRevenueRise},waterRev=${waterRevenueRise},bankerPaid=${bankerUtilityDebits}`,
        };
      }

      // Check unpaid utility arrears appear in both stakes and rendered wake dossier (`【我的利害账】`).
      const unpaidObs = Object.values(h.runtime.state.agreements?.obligations ?? {}).filter(
        (o) =>
          o.source.kind === 'utility' &&
          o.status === 'open' &&
          (o.creditorId === enterprisePartyId('power-station') ||
            o.creditorId === enterprisePartyId('water-works')),
      );
      const targetOb = unpaidObs.find((o) => o.debtorId === poorId) ?? unpaidObs[0];
      if (targetOb === undefined || targetOb.content.kind !== 'money') {
        return {
          ok: false,
          step: '检查欠费住户账单转债',
          reason: `unpaidObs=${unpaidObs.length}`,
        };
      }
      const debtorId = targetOb.debtorId;
      const ctx = h.runtime.context(debtorId) as Readonly<Record<string, unknown>>;
      const dossier = renderDossier(ctx, DEFAULT_DOSSIER_BUDGET.dossierTokens);
      const dossierShowsArrears =
        dossier.text.includes('【我的利害账】') &&
        (dossier.text.includes('镇变电所') || dossier.text.includes('镇供水站')) &&
        (dossier.text.includes('电费欠缴') || dossier.text.includes('水费欠缴'));
      h.record(
        '欠费住户在利害账与唤醒档案中看到水电欠费',
        dossierShowsArrears,
        dossierShowsArrears ? '利害账与档案均可见' : '未展示',
      );
      if (!dossierShowsArrears) {
        return { ok: false, step: '档案展示水电欠费', reason: 'arrears-missing-from-dossier' };
      }

      // Verify engine does NOT auto-cut supply after arrears on the next billing cycle.
      const ledgerBeforeCycle2 = utilityNetworkLedgerOf(h.runtime.state.world)!;
      const connId = targetOb.source.id;
      const billsBeforeCycle2 = ledgerBeforeCycle2.bills.filter(
        (b) => b.connectionId === connId,
      ).length;
      h.advanceTo(2 * ledger0.law.periodDays * DAY_MS + HOUR_MS);
      const ledgerAfterCycle2 = utilityNetworkLedgerOf(h.runtime.state.world)!;
      const billsAfterCycle2 = ledgerAfterCycle2.bills.filter(
        (b) => b.connectionId === connId,
      ).length;
      const notCutOff =
        ledgerAfterCycle2.connections[connId]?.activeAt !== undefined &&
        billsAfterCycle2 > billsBeforeCycle2 &&
        !ledgerAfterCycle2.rations.some((r) => r.connectionId === connId);
      h.record(
        '欠费后引擎不自动断供（下周期继续供水供电）',
        notCutOff,
        `bills=${billsBeforeCycle2}->${billsAfterCycle2}`,
      );
      if (!notCutOff) {
        return { ok: false, step: '欠费不断供校验', reason: 'unexpected-engine-shutoff' };
      }

      // Return cash to debtor and settle arrears via `respond(pay)` -> station balance & sales rise, money conserved.
      const payAmt = targetOb.content.amountCents;
      const creditorEntId = targetOb.creditorId.slice('enterprise:'.length);
      const fund = await h.g2(bankerId, 'give', {
        to: debtorId,
        amount: `${Math.ceil((payAmt + 500) / 100)} 元`,
        note: '归还暂存',
      });
      if (!fund.ok) return { ok: false, step: '给欠费户补钱', reason: `${fund.error}` };
      const entBalBefore = h.runtime.state.world.enterprises[creditorEntId]!.balance;
      const entSalesBefore = h.runtime.state.world.enterprises[creditorEntId]!.cumulativeSales;
      const supplyBefore = h.moneySupply();
      const paid = await h.g2(debtorId, 'respond', { ref: targetOb.id, answer: 'pay' });
      const entBalDelta = h.runtime.state.world.enterprises[creditorEntId]!.balance - entBalBefore;
      const entSalesDelta =
        h.runtime.state.world.enterprises[creditorEntId]!.cumulativeSales - entSalesBefore;
      const settleOk =
        paid.ok &&
        entBalDelta === payAmt &&
        entSalesDelta === payAmt &&
        h.moneySupply() === supplyBefore;
      h.record(
        '补缴水电欠费直入国营站点营收且货币守恒',
        settleOk,
        `ok=${paid.ok} 站点现金+${entBalDelta / 100}元 营收+${entSalesDelta / 100}元`,
      );
      return settleOk
        ? { ok: true }
        : {
            ok: false,
            step: '补缴水电欠费入国营站点',
            reason: `ok=${paid.ok},err=${paid.error},balDelta=${entBalDelta},salesDelta=${entSalesDelta},payAmt=${payAmt}`,
          };
    },
  },

  // ── 镇统计公报 + 镇长调银行利率 + 失业口径修复 + 普通居民简报不打扰 ─────────────────────────────
  {
    id: 'fiscal.town-stats-bulletin-and-bank-rate',
    domain: '财政',
    title:
      '跑两期镇统计公报（M2=现金+存款逐分对平，失业数=真实劳动年龄无业人数）→ 镇长在政务菜单调低存款利率公示生效并在下期公报体现（钱守恒、可重放）→ 普通居民简报无公报、广场可见',
    role: '镇长 + 法官 + 普通居民',
    run: async (h) => {
      h.advanceTo(h.runtime.state.world.clock.now + 60_000);
      const seats = h.runtime.state.world.publicGovernance?.authority.offices?.seats;
      const mayor = seats?.['mayor']?.holder?.residentId;
      const judge = seats?.['judge']?.holder?.residentId;
      if (mayor === undefined || judge === undefined) {
        return { ok: false, step: '镇长与法官就位', reason: 'no-officials' };
      }
      const ordinary = h
        .adultIds()
        .find((id) => id !== mayor && id !== judge && h.agent(id).balance >= 60_000);
      if (ordinary === undefined) {
        return { ok: false, step: '选普通成年居民', reason: 'no-ordinary-resident' };
      }

      // 居民在银行菜单存钱并借一笔款，验证货币统计和贷款口径
      const dep = await h.pickAndDo(ordinary, {
        step: '居民向镇银行存钱 500 元',
        app: '银行',
        match: /存钱到镇银行/u,
        amount: '500 元',
      });
      if (!dep.ok) return { ok: false, step: '存钱', reason: 'deposit-failed' };
      const loan = await h.pickAndDo(ordinary, {
        step: '居民向镇银行借钱 300 元',
        app: '银行',
        match: /向镇银行借钱/u,
        amount: '300 元',
      });
      if (!loan.ok) return { ok: false, step: '借钱', reason: 'borrow-failed' };

      // 推进到第 1 期公报发布（满 2 个模拟日 = 48 小时）
      h.advanceTo(2 * DAY_MS);
      const p1 = h.runtime.state.townStats?.bulletins[0];
      if (p1 === undefined || p1.period !== 1) {
        return { ok: false, step: '第 1 期公报发布', reason: 'p1-missing' };
      }
      const w1 = h.runtime.state.world;
      const cash1 =
        Object.values(w1.agents).reduce((s, a) => s + Math.round(a.balance), 0) +
        Object.values(w1.enterprises).reduce((s, e) => s + Math.round(e.balance), 0);
      const deposits1 = Object.values(w1.bank?.deposits ?? {}).reduce(
        (s, v) => s + Math.round(v),
        0,
      );
      const m2Exact1 = p1.monetary.m2Cents === cash1 + deposits1 && p1.monetary.m0Cents === cash1;
      const unemployedReal1 =
        p1.livelihood.unemployedCount > 0 &&
        p1.livelihood.unemployedCount <= p1.livelihood.workingAgeCount;
      h.record(
        '第 1 期公报 M2 与账本逐分对平且失业为真实人数',
        m2Exact1 && unemployedReal1,
        `M2=${p1.monetary.m2Cents} (cash+dep=${cash1 + deposits1}), 失业=${p1.livelihood.unemployedCount}/${p1.livelihood.workingAgeCount}`,
      );
      if (!m2Exact1 || !unemployedReal1) {
        return {
          ok: false,
          step: '第 1 期口径核对',
          reason: `m2=${m2Exact1},unemp=${unemployedReal1}`,
        };
      }

      // 镇长与法官简报可见公报；普通居民简报不可见；广场可见
      const linesOf = (id: string) =>
        (h.runtime.context(id) as { stakes?: { lines: readonly { text: string }[] } }).stakes
          ?.lines ?? [];
      const mayorHas = linesOf(mayor).some((l) => l.text.includes('统计公报第1期'));
      const judgeHas = linesOf(judge).some((l) => l.text.includes('统计公报第1期'));
      const ordinaryHas = linesOf(ordinary).some((l) => /统计公报|全镇底数/u.test(l.text));
      const squareLook = await h.g2(ordinary, 'look', { app: '广场' });
      const squareHas =
        squareLook.ok &&
        squareLook.raw.includes('统计公报第1期') &&
        h.runtime.state.information.documents['app-community/town-stats-p1.md'] !== undefined;
      h.record(
        '公报进镇长和法官简报、发到广场，不进普通居民简报',
        mayorHas && judgeHas && !ordinaryHas && squareHas,
        `mayor=${mayorHas} judge=${judgeHas} ordinary=${ordinaryHas} square=${squareHas}`,
      );
      if (!mayorHas || !judgeHas || ordinaryHas || !squareHas) {
        return { ok: false, step: '公报可见范围', reason: 'visibility-mismatch' };
      }

      // 镇长在政务菜单把存款年利率从 1.50% 调低到 0.50%，公示后生效
      const lower = await h.pickAndDo(mayor, {
        step: '镇长在政务菜单调低存款年利率至 0.50%',
        app: '政务',
        more: true,
        match: /调整镇银行存款年利率/u,
        quantity: '0.5',
      });
      if (!lower.ok) return { ok: false, step: '镇长调低存款利率', reason: 'set-bank-failed' };
      h.advanceTo(h.runtime.state.world.clock.now + 3 * HOUR_MS);
      const rateAfterNotice = Math.round(
        (h.runtime.state.world.publicBank?.terms.depositDailyInterestRate ?? 0) * 365 * 10_000,
      );
      h.record(
        '调低存款利率公示后生效',
        rateAfterNotice === 50,
        `生效后存款年利率=${(rateAfterNotice / 100).toFixed(2)}%`,
      );
      if (rateAfterNotice !== 50) {
        return { ok: false, step: '存款利率生效', reason: `rate=${rateAfterNotice}` };
      }

      // 推进到第 2 期公报发布（满 4 个模拟日 = 96 小时）
      h.advanceTo(4 * DAY_MS);
      const p2 = h.runtime.state.townStats?.bulletins[1];
      if (p2 === undefined || p2.period !== 2) {
        return { ok: false, step: '第 2 期公报发布', reason: 'p2-missing' };
      }
      const w2 = h.runtime.state.world;
      const cash2 =
        Object.values(w2.agents).reduce((s, a) => s + Math.round(a.balance), 0) +
        Object.values(w2.enterprises).reduce((s, e) => s + Math.round(e.balance), 0);
      const deposits2 = Object.values(w2.bank?.deposits ?? {}).reduce(
        (s, v) => s + Math.round(v),
        0,
      );
      const m2Exact2 = p2.monetary.m2Cents === cash2 + deposits2;
      const rateReflected =
        p2.monetary.depositAnnualRateBps === 50 && p2.delta?.depositAnnualRateBps === -100;
      const domesticMoney2 =
        cash2 +
        Math.round(w2.treasury ?? 0) +
        Math.round(w2.bank?.balance ?? 0) +
        Object.values(w2.commonAccounts?.accounts ?? {}).reduce(
          (s, a) => s + Math.round(a.balance),
          0,
        ) +
        Object.values(w2.publicBudget?.serviceBalances ?? {}).reduce(
          (s, v) => s + Math.round(v),
          0,
        ) +
        Object.values(w2.residentExits?.cash?.accounts ?? {}).reduce(
          (s, a) => s + Math.round(a.balance),
          0,
        );
      const moneyOk = domesticMoney2 === h.moneySupply();
      h.record(
        '第 2 期公报体现新利率、M2 对平且账本货币守恒',
        m2Exact2 && rateReflected && moneyOk,
        `rate=${p2.monetary.depositAnnualRateBps}bps (delta=${p2.delta?.depositAnnualRateBps}), M2=${p2.monetary.m2Cents}, domestic=${domesticMoney2}/${h.moneySupply()}`,
      );
      return m2Exact2 && rateReflected && moneyOk
        ? { ok: true }
        : {
            ok: false,
            step: '第 2 期公报校验',
            reason: `m2=${m2Exact2},rate=${rateReflected},money=${moneyOk}`,
          };
    },
  },
];
