/**
 * Industry S6 close-out loop for RFC §8.1: frozen seed catalog, a demand call routed to the
 * resident who can make the needed thing, a real trial registering a labour-saving tool, a
 * counter sale to the contractor, and a unified service-order contract build that uses the tool.
 * The build duration difference and tool wear must equal the transformation law's own numbers,
 * the finished building ledger must trace back to the trial batch, and money/materials/replay
 * stay exact.
 */
import {
  demandCallStateOf,
  industryCatalogFreezeMatches,
  industryStateOf,
  landFundBalance,
  permitsOf,
  propertyRegistryOf,
  serviceStateOf,
  toolTimeSavingBps,
  toolTimeSavingFactor,
  w3PropertyStateOf,
} from '@aivilization/world';
import type { Gen2Harness, Gen2LoopDefinition } from './gen2LoopAudit';
import { advanceUntil, electOffice, ensureFundsViaGive } from './gen2W3Loops';

function agreementRefOf(outcome: unknown): string | undefined {
  const data = (outcome as { readonly parsed?: { readonly data?: unknown } } | undefined)?.parsed
    ?.data;
  if (data === null || typeof data !== 'object') return undefined;
  const value = (data as { readonly agreement?: unknown }).agreement;
  return typeof value === 'string' ? value : undefined;
}

function parcelRightHolderOf(h: Gen2Harness, holderId: string, parcelId: string): boolean {
  return (
    Object.values(propertyRegistryOf(h.runtime.state.world).records).some(
      (record) =>
        record.parcelId === parcelId &&
        record.rightKind === 'use-right' &&
        record.holderId === holderId,
    ) ?? false
  );
}

export const GEN2_INDUSTRY_LOOPS: readonly Gen2LoopDefinition[] = [
  {
    id: 'industry.discover-material-and-contract-build',
    domain: '城市生长',
    title:
      '冻结种子商品/方法目录 → 甲拿宅基地与许可后发布不点名工具需求单（路由给持五金件的乙）→ 乙用真料试做能省工的新工具并登记产品定义 → 乙上柜台卖给承包方丙 → 丙用统一服务订单承包替甲盖房并按规则用工具省下精确工时 → 从建造账本追到乙的试做批次，钱物守恒、重放一致',
    role: '业主甲 + 试做者乙 + 承包方丙 + 镇长',
    count: 150,
    run: async (h) => {
      const definition = h.runtime.townDefinition;
      const manifest = h.runtime.manifest;
      const catalogBefore = manifest.industryCatalog;
      const catalogFrozen =
        catalogBefore !== undefined &&
        industryCatalogFreezeMatches(definition, catalogBefore) &&
        definition.industry !== undefined &&
        definition.w2?.builtStock.specs.length !== undefined;
      h.record(
        '建镇 manifest 冻结种子商品/用途空间/方法目录哈希',
        catalogFrozen,
        catalogBefore === undefined
          ? '无冻结目录'
          : `${catalogBefore.version} goods=${catalogBefore.goodsDigest.slice(0, 12)}… methods=${catalogBefore.methodsDigest.slice(0, 12)}…`,
      );
      if (!catalogFrozen || catalogBefore === undefined)
        return { ok: false, step: '冻结商品目录', reason: 'industry-catalog-not-frozen' };

      const registryBefore = propertyRegistryOf(h.runtime.state.world);
      const titleHolders = new Set(
        Object.values(registryBefore.records)
          .filter((record) => record.rightKind === 'building-title')
          .map((record) => record.holderId),
      );
      const adults = h.adultIds();
      const customer = adults.find((id) => !titleHolders.has(id));
      const mayor = adults.find((id) => id !== customer);
      const inventor = adults.find((id) => id !== customer && id !== mayor);
      const contractor = adults.find((id) => id !== customer && id !== mayor && id !== inventor);
      if (
        customer === undefined ||
        mayor === undefined ||
        inventor === undefined ||
        contractor === undefined
      )
        return { ok: false, step: '分配甲/乙/丙/镇长', reason: 'missing-cast' };

      const elected = await electOffice(h, '镇长', mayor);
      if (!elected.ok) return { ok: false, step: '选出镇长', reason: `${elected.reason}` };
      for (const [who, cents] of [
        [customer, 22_000_000],
        [inventor, 300_000],
        [contractor, 200_000],
      ] as const) {
        const funded = await ensureFundsViaGive(h, who, cents);
        if (!funded) return { ok: false, step: `为角色筹钱 ${who}`, reason: 'insufficient-funds' };
      }

      // 甲's homestead and permit.
      const landTerms = definition.w3!.landGrant!;
      const landFundBefore = landFundBalance(h.runtime.state.world, landTerms);
      const moneyBeforeGrant = h.moneySupply();
      const customerBeforeGrant = h.agent(customer).balance;
      const appliedLand = await h.pickAndDo(customer, {
        step: '政务 App 申请宅基地 parcel-grant-west-1',
        app: '政务',
        more: true,
        match: /^申请宅基地 parcel-grant-west-1/u,
      });
      if (!appliedLand.ok) return { ok: false, step: '申请宅基地', reason: 'land-proposal-failed' };
      const landProposal = Object.values(h.runtime.state.agreements?.agreements ?? {}).find(
        (agreement) =>
          agreement.status === 'open' &&
          agreement.proposerId === customer &&
          agreement.counterpartyId === mayor &&
          agreement.legs.some((leg) => leg.kind === 'act' && leg.operation === 'land.grant'),
      );
      if (landProposal === undefined)
        return { ok: false, step: '宅基地申请约定', reason: 'no-land-proposal' };
      const approvedLand = await h.pickAndDo(mayor, {
        step: '镇长答应宅基地分配',
        more: true,
        match: new RegExp(`^答应 ${landProposal.id}`, 'u'),
      });
      if (!approvedLand.ok)
        return { ok: false, step: '镇长答应宅基地', reason: 'land-accept-failed' };
      const grantFee = landTerms.parcels!.find(
        (parcel) => parcel.parcelId === 'parcel-grant-west-1',
      )!.floorPrice;
      const landOk =
        parcelRightHolderOf(h, customer, 'parcel-grant-west-1') &&
        landFundBalance(h.runtime.state.world, landTerms) - landFundBefore === grantFee &&
        customerBeforeGrant - h.agent(customer).balance === grantFee &&
        h.moneySupply() === moneyBeforeGrant;
      h.record(
        '宅基地使用权归甲、分配费进土地基金、货币守恒',
        landOk,
        `分配费=${grantFee / 100}元`,
      );
      if (!landOk) return { ok: false, step: '核对宅基地', reason: 'land-grant-mismatch' };

      const permitTerms = definition.w3!.permits!;
      const buildArea = permitTerms.defaultFloorAreaSqm ?? 100;
      const appliedPermit = await h.pickAndDo(customer, {
        step: `政务 App 申请建房开发许可（默认 ${buildArea}㎡）`,
        app: '政务',
        more: true,
        match: /^申请建房开发许可（地块 parcel-grant-west-1/u,
      });
      if (!appliedPermit.ok)
        return { ok: false, step: '申请建房许可', reason: 'permit-apply-failed' };
      const decidedPermit = await h.pickAndDo(mayor, {
        step: '镇长批准建房开发许可',
        app: '政务',
        more: true,
        match: /^批准开发许可 .*地块 parcel-grant-west-1/u,
      });
      if (!decidedPermit.ok)
        return { ok: false, step: '镇长批准许可', reason: 'permit-decide-failed' };
      const permit = Object.values(permitsOf(h.runtime.state.world))
        .filter(
          (entry) =>
            entry.parcelId === 'parcel-grant-west-1' &&
            entry.status === 'granted' &&
            entry.applicantId === customer,
        )
        .sort((left, right) => left.permitId.localeCompare(right.permitId, 'en'))[0];
      const permitOk = permit !== undefined;
      h.record('甲的宅基地上拿到建房许可', permitOk, permit?.permitId ?? '无许可');
      if (!permitOk || permit === undefined)
        return { ok: false, step: '核对建房许可', reason: 'permit-missing' };

      // 乙 holds the seed material (五金件) that matches a tool need before the call is published.
      const inventorBought = await h.pickAndDo(inventor, {
        step: '乙从外地买 15 件五金件备料',
        app: '外地',
        more: true,
        match: /^(?:【[^】]+】)?从外地买 五金件，/u,
        quantity: '15',
      });
      if (!inventorBought.ok)
        return { ok: false, step: '乙备五金件', reason: 'inventor-stock-failed' };

      // 甲 publishes a non-addressed tool demand; objective matching routes it to 乙 (五金件).
      const demandProduct = await h.pickAndDo(customer, {
        step: '甲在市集发布能加工用的省工工具需求单（1 件，500 元，3 天内）',
        app: '市集',
        more: true,
        match: /^发布需求单：/u,
        text: '省工五金件',
        quantity: '1',
        amount: '500 元',
        when: '3 天后',
      });
      if (!demandProduct.ok)
        return { ok: false, step: '甲发布工具需求单', reason: 'demand-publish-failed' };
      const call = Object.values(demandCallStateOf(h.runtime.state.world).calls).sort(
        (left, right) =>
          right.publishedAt - left.publishedAt ||
          left.demandCallId.localeCompare(right.demandCallId, 'en'),
      )[0];
      if (call === undefined)
        return { ok: false, step: '查验需求单', reason: 'demand-call-missing' };
      const notice = demandCallStateOf(h.runtime.state.world).notices[call.demandCallId];
      const demandOk =
        call.publisherId === customer &&
        call.quantity === 1 &&
        call.budget.maxTotalCents === 50_000 &&
        call.requirement.preferredDefinitionId === undefined &&
        call.requirement.constraints.some(
          (constraint) => constraint.dimensionId === 'cap.assemble' && constraint.min >= 0.4,
        ) &&
        notice?.recipientIds.includes(inventor) === true;
      h.record(
        '甲的需求单按用途要求客观路由给持五金件的乙',
        demandOk,
        `需求=${call.demandCallId} 收件人=${notice?.recipientIds.join('、') ?? '无'}`,
      );
      if (!demandOk)
        return { ok: false, step: '核对需求单与路由', reason: 'demand-route-mismatch' };

      // 乙 sees the call in stakes and trials an assembled tool from 五金件 until one succeeds.
      const inventorContext = h.runtime.context(inventor) as {
        stakesFeed?: { items?: readonly { id: string; text: string }[] };
      };
      const feedItem = (inventorContext.stakesFeed?.items ?? []).find((item) =>
        item.id.startsWith(`${call.demandCallId}:`),
      );
      h.record(
        '乙在利害栏看到甲的人话需求摘要',
        feedItem !== undefined && feedItem.text.includes('能加工用的'),
        feedItem?.text ?? '未找到需求摘要',
      );
      if (feedItem === undefined)
        return { ok: false, step: '核对乙看到需求', reason: 'stakes-demand-missing' };

      let trialId: string | undefined;
      let definitionId: string | undefined;
      let trialBatchId: string | undefined;
      let toolCapability = 0;
      const successfulTrialIds = new Set<string>();
      for (let attempt = 0; attempt < 12 && trialId === undefined; attempt += 1) {
        const did = await h.pickAndDo(inventor, {
          step: `乙组织 App 试做组装省工工具（第 ${attempt + 1} 次）`,
          app: '组织',
          more: true,
          match: /^试做：.*组装/u,
          text: '省工工具',
        });
        if (!did.ok) return { ok: false, step: '乙试做工具', reason: 'tool-trial-failed' };
        const world = h.runtime.state.world;
        const trial = Object.values(industryStateOf(world).trials)
          .filter((entry) => entry.actorId === inventor && entry.displayName === '省工工具')
          .sort(
            (left, right) => left.at - right.at || left.trialId.localeCompare(right.trialId, 'en'),
          )
          .at(-1);
        if (trial === undefined)
          return { ok: false, step: '查验工具试做', reason: 'trial-missing' };
        const cap = trial.evaluation.output.coordinates['cap.assemble'] ?? 0;
        if ((trial.evaluation.outcome ?? 'success') === 'failed' || !(cap >= 0.45)) {
          h.advanceTo(world.clock.now + 2 * 3_600_000 + 60_000);
          continue;
        }
        successfulTrialIds.add(trial.trialId);
        const held = h.agent(inventor).inventory[trial.definitionId] ?? 0;
        if (held + 1e-9 < 1) {
          h.advanceTo(world.clock.now + 2 * 3_600_000 + 60_000);
          continue;
        }
        trialId = trial.trialId;
        definitionId = trial.definitionId;
        trialBatchId = trial.outputBatchIds[0];
        toolCapability = cap;
        h.advanceTo(world.clock.now + 2 * 3_600_000 + 60_000);
      }
      if (trialId === undefined || definitionId === undefined || trialBatchId === undefined)
        return { ok: false, step: '试做并得到可用工具', reason: 'no-tool-trial-success' };
      h.record(
        '乙试做组装出能加工用的新工具（满足需求要求 cap.assemble）',
        toolCapability >= 0.45,
        `试做=${trialId} 定义=${definitionId.slice(0, 18)}… cap.assemble=${toolCapability}`,
      );

      const registered = await h.pickAndDo(inventor, {
        step: '乙组织 App 把省工工具试做登记为产品定义',
        app: '组织',
        more: true,
        match: /^登记试做成果「省工工具」为产品定义/u,
      });
      if (!registered.ok)
        return { ok: false, step: '登记工具产品定义', reason: 'tool-register-failed' };
      const product = industryStateOf(h.runtime.state.world).products.definitions[definitionId];
      const productOk =
        product !== undefined &&
        product.definitionId.startsWith('pd:') &&
        product.displayName === '省工工具' &&
        product.registrantId === inventor &&
        product.definition.method.family === 'assemble';
      h.record(
        '乙登记省工工具为内容寻址产品定义',
        productOk,
        product === undefined
          ? '定义缺失'
          : `${product.definitionId.slice(0, 18)}… 方法=${product.definition.method.methodId}`,
      );
      if (!productOk)
        return { ok: false, step: '核对产品定义', reason: 'tool-definition-mismatch' };

      // 乙 sells the tool batch on their counter; 丙 buys it with money conserved and profile moved.
      const home = h.agent(inventor).residenceLocationId;
      if (home === null || home === undefined)
        return { ok: false, step: '找乙住处', reason: 'inventor-home-missing' };
      const arrivedInventor = await h.goAndArrive(inventor, home);
      if (!arrivedInventor.ok)
        return {
          ok: false,
          step: '乙回家',
          reason: arrivedInventor.reason ?? 'inventor-home-failed',
        };
      const shelved = await h.pickAndDo(inventor, {
        step: '乙在市集菜单把「省工工具」摆上柜台（300 元）',
        app: '市集',
        more: true,
        match: /^在这里摆柜台卖你自己的 省工工具/u,
        amount: '300 元',
        quantity: '1',
      });
      if (!shelved.ok) return { ok: false, step: '乙摆工具柜台', reason: 'tool-shelve-failed' };
      const arrivedBuyer = await h.goAndArrive(contractor, home);
      if (!arrivedBuyer.ok)
        return {
          ok: false,
          step: '丙到乙柜台',
          reason: arrivedBuyer.reason ?? 'buyer-arrive-failed',
        };
      const sellerBefore = h.agent(inventor).balance;
      const buyerBefore = h.agent(contractor).balance;
      const moneyBeforeToolSale = h.moneySupply();
      const bought = await h.pickAndDo(contractor, {
        step: '丙在柜台买走乙的「省工工具」',
        more: true,
        match: /^(?:【[^】]+】)?买 省工工具，/u,
        quantity: '1',
      });
      if (!bought.ok) return { ok: false, step: '丙买工具', reason: 'tool-buy-failed' };
      const afterToolSale = h.runtime.state.world;
      const contractorBatches = Object.values(industryStateOf(afterToolSale).batches).filter(
        (batch) =>
          batch.ownerKind === 'agent' &&
          batch.ownerId === contractor &&
          batch.definitionId === definitionId &&
          batch.quantity > 0,
      );
      const usableToolBatches = contractorBatches.filter(
        (batch) => (batch.coordinates['cap.assemble'] ?? 0) >= 0.45,
      );
      const toolBatch =
        usableToolBatches.find(
          (batch) => batch.batchId === trialBatchId || batch.batchId.startsWith(`${trialBatchId}:`),
        ) ??
        usableToolBatches.sort((left, right) => left.batchId.localeCompare(right.batchId, 'en'))[0];
      const saleOk =
        toolBatch !== undefined &&
        Math.abs((h.agent(contractor).inventory[definitionId] ?? 0) - 1) < 1e-6 &&
        sellerBefore + 30_000 === h.agent(inventor).balance &&
        buyerBefore - 30_000 === h.agent(contractor).balance &&
        h.moneySupply() === moneyBeforeToolSale &&
        toolBatch.trialId !== undefined &&
        successfulTrialIds.has(toolBatch.trialId) &&
        (toolBatch.coordinates['cap.assemble'] ?? 0) >= 0.45;
      h.record(
        '丙买下乙的工具：批次画像与试做来源一起转给丙、货款守恒',
        saleOk,
        toolBatch === undefined
          ? '未找到丙的工具批次'
          : `批次=${toolBatch.batchId} 试做=${toolBatch.trialId} 付=${(buyerBefore - h.agent(contractor).balance) / 100}元`,
      );
      if (!saleOk || toolBatch === undefined)
        return { ok: false, step: '核对工具交易', reason: 'tool-sale-mismatch' };

      // 甲 buys the ordinary building materials for the spec.
      const spec = definition.w2.builtStock.specs.find((entry) => entry.specId === 'old-brick')!;
      for (const [commodity, perSqm] of Object.entries(spec.materialCosts)) {
        const need = Math.ceil(perSqm * buildArea);
        const have = h.agent(customer).inventory[commodity] ?? 0;
        if (have >= need) continue;
        const buyMaterial = await h.pickAndDo(customer, {
          step: `甲外地买建材 ${commodity}×${need - have}`,
          app: '外地',
          more: true,
          match: new RegExp(`^(?:【[^】]+】)?从外地买 ${commodity}，`, 'u'),
          quantity: String(need - have),
        });
        if (!buyMaterial.ok)
          return { ok: false, step: `买建材 ${commodity}`, reason: 'buy-material-failed' };
      }

      // 丙 contracts the build for 甲 through the unified service order.
      const customerCashBefore = h.agent(customer).balance;
      const contractorCashBefore = h.agent(contractor).balance;
      const moneyBeforeOrder = h.moneySupply();
      const requested = await h.pickAndDo(customer, {
        step: '甲组织 App 请丙承包盖房（统一服务订单）',
        app: '组织',
        more: true,
        match: /^请人承包盖房（地块 parcel-grant-west-1/u,
        to: contractor,
        amount: '300 元',
      });
      if (!requested.ok)
        return { ok: false, step: '请求承包盖房', reason: 'service-build-propose-failed' };
      const ref = agreementRefOf(requested.outcome);
      if (ref === undefined)
        return { ok: false, step: '核对服务约定', reason: 'service-build-no-agreement' };
      const accepted = await h.g2(contractor, 'respond', { ref, answer: 'accept' });
      if (!accepted.ok)
        return { ok: false, step: '丙接受服务约定', reason: accepted.error ?? 'accept-failed' };
      const order = Object.values(serviceStateOf(h.runtime.state.world).orders).find(
        (entry) =>
          entry.effect.kind === 'transform-state' &&
          entry.effect.change.kind === 'build' &&
          entry.customerId === customer &&
          entry.providerId === contractor,
      );
      const orderPaidOk =
        order !== undefined &&
        customerCashBefore - h.agent(customer).balance === 30_000 &&
        h.agent(contractor).balance - contractorCashBefore === 30_000 &&
        h.moneySupply() === moneyBeforeOrder;
      h.record(
        '统一服务订单按约定生成并由甲付款给丙、货币守恒',
        orderPaidOk,
        order?.orderId ?? '无订单',
      );
      if (!orderPaidOk || order === undefined)
        return { ok: false, step: '核对服务订单', reason: 'service-order-mismatch' };

      // The law's own tool rule determines the exact duration reduction and wear.
      const assembleMethod = definition.industry.methods.find(
        (method) => method.family === 'assemble',
      )!;
      const toolRule = assembleMethod.toolRules[0]!;
      const capability = toolBatch.coordinates['cap.assemble'] ?? 0;
      const savingBps = toolTimeSavingBps(toolRule, capability);
      const savingFactor = toolTimeSavingFactor(assembleMethod.toolRules, [capability]);
      const baseDurationMs = Math.max(
        60_000,
        Math.round(buildArea * (definition.premises.policy.workMsPerArea ?? 120_000)),
      );
      const expectedDurationMs = Math.max(60_000, Math.round(baseDurationMs * savingFactor));
      const durabilityBefore =
        industryStateOf(h.runtime.state.world).toolDurability[toolBatch.batchId] ??
        toolBatch.coordinates['durability'] ??
        1;
      const expectedWear = toolRule.wearPerBatch;

      const customerInventoryBefore = { ...h.agent(customer).inventory };
      const started = await h.pickAndDo(contractor, {
        step: '丙组织 App 开始服务订单（带乙的工具开工）',
        app: '组织',
        more: true,
        match: new RegExp(`^开始服务订单 ${order.orderId}`, 'u'),
      });
      if (!started.ok) return { ok: false, step: '丙开工', reason: 'service-build-start-failed' };
      const afterStart = h.runtime.state.world;
      const open = Object.values(w3PropertyStateOf(afterStart).construction?.open ?? {}).find(
        (entry) => entry.serviceOrderId === order.orderId,
      );
      const durabilityAfter =
        industryStateOf(afterStart).toolDurability[toolBatch.batchId] ?? durabilityBefore;
      const materialsOk =
        open !== undefined &&
        Object.entries(open.materials).every(
          ([commodity, quantity]) =>
            Math.abs(
              (customerInventoryBefore[commodity] ?? 0) -
                (h.agent(customer).inventory[commodity] ?? 0) -
                quantity,
            ) < 1e-6,
        );
      const expectedDeltaMs = baseDurationMs - expectedDurationMs;
      const workLawOk =
        open !== undefined &&
        open.durationMs === expectedDurationMs &&
        open.laborMs === expectedDurationMs &&
        baseDurationMs - open.durationMs === expectedDeltaMs &&
        open.equipmentIds?.includes(toolBatch.batchId) === true;
      const wearOk =
        Math.abs(durabilityBefore - durabilityAfter - expectedWear) < 1e-9 &&
        Math.abs(durabilityAfter - (durabilityBefore - expectedWear)) < 1e-9;
      h.record(
        '统一服务订单开工使用工具：工时正好等于规律算出的省工值、工具磨损等于规则值、甲库存按项真扣',
        materialsOk && workLawOk && wearOk,
        open === undefined
          ? '工程未开工'
          : `基准 ${baseDurationMs}ms → 实际 ${open.durationMs}ms（规律省 ${savingBps}bps = ${baseDurationMs - open.durationMs}ms，期望 ${expectedDurationMs}ms） 磨损 ${durabilityBefore}->${durabilityAfter}`,
      );
      if (!materialsOk || !workLawOk || !wearOk || open === undefined)
        return { ok: false, step: '核对工具开工工时与磨损', reason: 'tool-work-law-mismatch' };
      advanceUntil(h, open.at + open.durationMs + 60_000);
      const completed = await h.pickAndDo(contractor, {
        step: '丙组织 App 完成服务订单（竣工验收）',
        app: '组织',
        more: true,
        match: new RegExp(`^完成服务订单 ${order.orderId}`, 'u'),
      });
      if (!completed.ok)
        return { ok: false, step: '丙竣工', reason: 'service-build-complete-failed' };
      const afterComplete = h.runtime.state.world;
      const ledger = w3PropertyStateOf(afterComplete).construction?.completed[open.processId];
      const title = Object.values(propertyRegistryOf(afterComplete).records).find(
        (record) =>
          record.parcelId === 'parcel-grant-west-1' &&
          record.rightKind === 'building-title' &&
          record.holderId === customer,
      );
      const ledgerEquipment = ledger?.lines.find(
        (line) => line.kind === 'equipment' && line.equipmentId === toolBatch.batchId,
      );
      const ledgerDuration = ledger?.lines.find((line) => line.kind === 'duration');
      const traceBatch = industryStateOf(afterComplete).batches[toolBatch.batchId];
      const soldTrialId = toolBatch.trialId;
      const tracedTrial =
        traceBatch?.trialId === undefined
          ? undefined
          : industryStateOf(afterComplete).trials[traceBatch.trialId];
      const traceOk =
        ledgerEquipment !== undefined &&
        ledgerDuration !== undefined &&
        ledgerDuration.kind === 'duration' &&
        ledgerDuration.durationMs === expectedDurationMs &&
        traceBatch !== undefined &&
        soldTrialId !== undefined &&
        traceBatch.trialId === soldTrialId &&
        tracedTrial !== undefined &&
        tracedTrial.definitionId === definitionId &&
        tracedTrial.evaluation.output.coordinates['cap.assemble'] === capability;
      const conserved =
        ledger !== undefined &&
        Object.entries(ledger.materialInByCommodity).every(
          ([commodity, quantity]) =>
            Math.abs(
              (ledger.materialToBuiltByCommodity[commodity] ?? 0) +
                (ledger.wasteByCommodity[commodity] ?? 0) -
                quantity,
            ) < 1e-6,
        );
      const confirmed = await h.pickAndDo(customer, {
        step: '甲在市集 App 确认服务订单',
        app: '市集',
        more: true,
        match: new RegExp(`^确认服务订单 ${order.orderId}`, 'u'),
      });
      const confirmedOk =
        confirmed.ok &&
        serviceStateOf(h.runtime.state.world).orders[order.orderId]?.status === 'confirmed';
      const catalogStillFrozen =
        manifest.industryCatalog !== undefined &&
        industryCatalogFreezeMatches(definition, manifest.industryCatalog);
      h.record(
        '竣工账本记录工具与省工工期、产权登记给甲、可从房子一路追到乙的试做批次',
        title !== undefined && traceOk && conserved && confirmedOk,
        `产权=${title?.propertyId ?? '无'} 工具=${toolBatch.batchId} 试做=${traceBatch?.trialId ?? '无'} 工期=${ledgerDuration?.kind === 'duration' ? ledgerDuration.durationMs : '无'} 守恒=${conserved}`,
      );
      if (!(title !== undefined && traceOk && conserved && confirmedOk))
        return { ok: false, step: '核对竣工追溯与产权', reason: 'build-trace-mismatch' };
      const replay = h.replayIsExact();
      h.record(
        '冻结目录未变且整镇重放一致',
        catalogStillFrozen && replay,
        `目录=${catalogStillFrozen} 重放=${replay}`,
      );
      return catalogStillFrozen && replay
        ? { ok: true }
        : {
            ok: false,
            step: '核对冻结目录与重放',
            reason: catalogStillFrozen ? 'replay-mismatch' : 'industry-catalog-changed',
          };
    },
  },
];
