/**
 * Deterministic S5 service-order loops (`service-orders-v1`): one contract build (title to the
 * customer, materials truly deducted) and one rent-equipment-and-deliver chain (exclusive time
 * right, overlap refused, expiry enforced, freight escrow/fuel, payment through agreements).
 */
import {
  landFundBalance,
  propertyRegistryOf,
  serviceStateOf,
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

function activeServiceOrder(h: Gen2Harness, orderId: string) {
  return serviceStateOf(h.runtime.state.world).orders[orderId];
}

export const GEN2_SERVICE_LOOPS: readonly Gen2LoopDefinition[] = [
  {
    id: 'industry.contract-build-for-customer',
    domain: '城市生长',
    title:
      '名下无房的客户申请宅基地与建房许可、买齐建材 → 组织菜单「请人承包盖房」按 agreements-v1 签约定价 → 承包方开工（用料从客户账本真扣）→ 到点竣工验收（产权登记给客户，不是承包方）→ 客户确认服务订单',
    role: '客户（业主）+ 承包方 + 镇长',
    count: 150,
    run: async (h) => {
      const registryBefore = propertyRegistryOf(h.runtime.state.world);
      const titleHolders = new Set(
        Object.values(registryBefore.records)
          .filter((record) => record.rightKind === 'building-title')
          .map((record) => record.holderId),
      );
      const adults = h.adultIds();
      const customer = adults.find((id) => !titleHolders.has(id));
      const mayor = adults.find((id) => id !== customer);
      const contractor = adults.find((id) => id !== customer && id !== mayor);
      if (customer === undefined || mayor === undefined || contractor === undefined)
        return { ok: false, step: '找客户、承包方和镇长', reason: 'missing-cast' };

      const elected = await electOffice(h, '镇长', mayor);
      if (!elected.ok) return { ok: false, step: '选出镇长', reason: `${elected.reason}` };
      const funded = await ensureFundsViaGive(h, customer, 22_000_000);
      h.record(
        '客户筹集批地与建房资金（真实转账）',
        funded,
        `余额=${h.agent(customer).balance / 100}元`,
      );
      if (!funded) return { ok: false, step: '筹集资金', reason: 'insufficient-town-cash' };

      const landTerms = h.runtime.townDefinition.w3!.landGrant!;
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
        step: '镇长在待办里答应宅基地分配',
        more: true,
        match: new RegExp(`^答应 ${landProposal.id}`, 'u'),
      });
      if (!approvedLand.ok)
        return { ok: false, step: '镇长答应宅基地', reason: 'land-accept-failed' };
      const heldParcel = parcelRightHolderOf(h, customer, 'parcel-grant-west-1');
      const grantOk =
        heldParcel &&
        landFundBalance(h.runtime.state.world, landTerms) - landFundBefore ===
          landTerms.parcels!.find((p) => p.parcelId === 'parcel-grant-west-1')!.floorPrice &&
        customerBeforeGrant - h.agent(customer).balance ===
          landTerms.parcels!.find((p) => p.parcelId === 'parcel-grant-west-1')!.floorPrice &&
        h.moneySupply() === moneyBeforeGrant;
      h.record(
        '宅基地使用权归客户、分配费进土地基金、货币守恒',
        grantOk,
        `使用权=${String(heldParcel)}`,
      );
      if (!grantOk) return { ok: false, step: '核对宅基地', reason: 'land-grant-mismatch' };

      const permitTerms = h.runtime.townDefinition.w3!.permits!;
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

      const spec = h.runtime.townDefinition.w2!.builtStock.specs.find(
        (entry) => entry.specId === 'old-brick',
      )!;
      for (const [commodity, perSqm] of Object.entries(spec.materialCosts)) {
        const need = Math.ceil(perSqm * buildArea);
        const have = h.agent(customer).inventory[commodity] ?? 0;
        if (have >= need) continue;
        const buy = await h.pickAndDo(customer, {
          step: `外地买建材 ${commodity}×${need - have}`,
          app: '外地',
          more: true,
          match: new RegExp(`^从外地买 ${commodity}，`, 'u'),
          quantity: String(need - have),
        });
        if (!buy.ok)
          return { ok: false, step: `外地买建材 ${commodity}`, reason: 'buy-material-failed' };
      }

      const customerCashBefore = h.agent(customer).balance;
      const contractorCashBefore = h.agent(contractor).balance;
      const moneyBeforeOrder = h.moneySupply();
      const requested = await h.pickAndDo(customer, {
        step: '组织 App 请承包方盖房（服务订单）',
        app: '组织',
        more: true,
        match: /^请人承包盖房（地块 parcel-grant-west-1/u,
        to: contractor,
        amount: '300 元',
      });
      if (!requested.ok)
        return { ok: false, step: '请承包方盖房', reason: 'service-build-propose-failed' };
      const ref = agreementRefOf(requested.outcome);
      if (ref === undefined)
        return { ok: false, step: '核对服务约定', reason: 'service-build-no-agreement' };
      const accepted = await h.g2(contractor, 'respond', { ref, answer: 'accept' });
      if (!accepted.ok)
        return { ok: false, step: '承包方接受服务约定', reason: accepted.error ?? 'accept-failed' };
      const order = Object.values(serviceStateOf(h.runtime.state.world).orders).find(
        (entry) =>
          entry.effect.kind === 'transform-state' &&
          entry.effect.change.kind === 'build' &&
          entry.customerId === customer &&
          entry.providerId === contractor,
      );
      const paid = customerCashBefore - h.agent(customer).balance;
      const received = h.agent(contractor).balance - contractorCashBefore;
      const orderOk =
        order !== undefined &&
        accepted.ok &&
        paid === 30_000 &&
        received === 30_000 &&
        h.moneySupply() === moneyBeforeOrder;
      h.record(
        'agreements-v1 生成服务订单且工钱从客户进承包方、货币守恒',
        orderOk,
        `订单=${order?.orderId ?? '无'} 付款=${paid / 100}元 收款=${received / 100}元`,
      );
      if (!orderOk || order === undefined)
        return { ok: false, step: '核对服务订单与付款', reason: 'service-build-order-mismatch' };

      const inventoryBeforeBuild = { ...h.agent(customer).inventory };
      const started = await h.pickAndDo(contractor, {
        step: '承包方在组织 App 开始服务订单（开工）',
        app: '组织',
        more: true,
        match: new RegExp(`^开始服务订单 ${order.orderId}`, 'u'),
      });
      if (!started.ok)
        return { ok: false, step: '承包方开工', reason: 'service-build-start-failed' };
      const stateAfterStart = w3PropertyStateOf(h.runtime.state.world);
      const open = Object.values(stateAfterStart.construction?.open ?? {}).find(
        (entry) => entry.serviceOrderId === order.orderId,
      );
      const materialsDeducted =
        open !== undefined &&
        Object.entries(open.materials).every(
          ([commodity, quantity]) =>
            Math.abs(
              (inventoryBeforeBuild[commodity] ?? 0) -
                (h.agent(customer).inventory[commodity] ?? 0) -
                quantity,
            ) < 1e-6,
        );
      const customerTitleBefore = Object.values(
        propertyRegistryOf(h.runtime.state.world).records,
      ).some(
        (record) =>
          record.parcelId === 'parcel-grant-west-1' &&
          record.rightKind === 'building-title' &&
          record.holderId === customer,
      );
      h.record(
        '开工时建材从客户库存真扣、产权尚未登记',
        materialsDeducted && open?.principalId === customer && !customerTitleBefore,
        `工程=${open?.processId ?? '无'} 扣料=${materialsDeducted}`,
      );
      if (!materialsDeducted || open === undefined)
        return { ok: false, step: '核对开工扣料', reason: 'contract-build-material-mismatch' };

      const inventoryAfterStart = { ...h.agent(customer).inventory };
      advanceUntil(h, open.at + open.durationMs + 60_000);
      const completed = await h.pickAndDo(contractor, {
        step: '承包方在组织 App 完成服务订单（竣工验收）',
        app: '组织',
        more: true,
        match: new RegExp(`^完成服务订单 ${order.orderId}`, 'u'),
      });
      if (!completed.ok)
        return { ok: false, step: '承包方竣工', reason: 'service-build-complete-failed' };
      const ledger = w3PropertyStateOf(h.runtime.state.world).construction?.completed[
        open.processId
      ];
      const title = Object.values(propertyRegistryOf(h.runtime.state.world).records).find(
        (record) =>
          record.parcelId === 'parcel-grant-west-1' &&
          record.rightKind === 'building-title' &&
          record.holderId === customer,
      );
      const contractorDoesNotOwnTitle = !Object.values(
        propertyRegistryOf(h.runtime.state.world).records,
      ).some(
        (record) =>
          record.parcelId === 'parcel-grant-west-1' &&
          record.rightKind === 'building-title' &&
          record.holderId === contractor,
      );
      const conserved =
        ledger !== undefined &&
        Object.entries(ledger.materialInByCommodity).every(
          ([commodity, quantity]) =>
            Math.abs(
              (ledger.materialToBuiltByCommodity[commodity] ?? 0) +
                (ledger.wasteByCommodity[commodity] ?? 0) -
                quantity,
            ) < 1e-6,
        ) &&
        Object.entries(inventoryAfterStart).every(([commodity, quantity]) => {
          const used = ledger?.materialInByCommodity[commodity] ?? 0;
          if (used <= 0) return true;
          return Math.abs((h.agent(customer).inventory[commodity] ?? 0) - (quantity - used)) < 1e-6;
        });
      const fulfilled = activeServiceOrder(h, order.orderId)?.status === 'fulfilled';
      h.record(
        '竣工后产权登记给客户、承包方不拿产权、建材守恒、服务订单已履行',
        title !== undefined && contractorDoesNotOwnTitle && conserved && fulfilled,
        `产权=${title?.propertyId ?? '无'} 守恒=${conserved} 状态=${activeServiceOrder(h, order.orderId)?.status}`,
      );
      if (!(title !== undefined && contractorDoesNotOwnTitle && conserved && fulfilled))
        return { ok: false, step: '核对竣工与产权', reason: 'contract-build-title-mismatch' };

      const confirmed = await h.pickAndDo(customer, {
        step: '客户在市集 App 确认服务订单',
        app: '市集',
        more: true,
        match: new RegExp(`^确认服务订单 ${order.orderId}`, 'u'),
      });
      const confirmedOk =
        confirmed.ok && activeServiceOrder(h, order.orderId)?.status === 'confirmed';
      h.record(
        '客户确认服务完成',
        confirmedOk,
        `状态=${activeServiceOrder(h, order.orderId)?.status}`,
      );
      if (!confirmedOk)
        return { ok: false, step: '客户确认完成', reason: 'service-confirm-failed' };
      const replay = h.replayIsExact();
      h.record('重放一致', replay, String(replay));
      return replay ? { ok: true } : { ok: false, step: '重放一致', reason: 'replay-mismatch' };
    },
  },
  {
    id: 'industry.rent-equipment-and-deliver',
    domain: '创新与专利',
    title:
      '设备出租方在组织 App 发布设备使用权报价 → 租客下单、出租方答应生成服务订单与有到期日的使用权并付款 → 第三人同窗口再租被同一份排他日历拒绝 → 租客租期内使用设备、到期后被拒 → 租客买原料经 service relocate 托运到工坊（承运人收运费、燃油消耗、在途锁货、到点交付）→ 再送给买家并经 agreements 结清、钱货守恒、重放一致',
    role: '设备出租方（承运人）+ 租客 + 第三人与买家',
    count: 150,
    run: async (h) => {
      const transport = h.enterprise('transport');
      const carrier = transport.ownerAgentId;
      const adults = h.adultIds().filter((id) => id !== carrier);
      const renter = adults[0]!;
      const third = adults[1]!;
      if (renter === undefined || third === undefined)
        return { ok: false, step: '找租客与第三人', reason: 'missing-cast' };
      const renterFunded = await ensureFundsViaGive(h, renter, 500_000);
      if (!renterFunded)
        return { ok: false, step: '租客筹钱', reason: 'insufficient-renter-funds' };

      const offered = await h.pickAndDo(carrier, {
        step: '出租方在组织 App 发布设备使用权报价（1 天，50 元）',
        app: '组织',
        more: true,
        match: /^出租设备（镇运输队）/u,
        amount: '50 元',
        when: '1 天后',
      });
      if (!offered.ok) return { ok: false, step: '发布出租报价', reason: 'offer-failed' };
      const offer = Object.values(serviceStateOf(h.runtime.state.world).offers).find(
        (entry) =>
          entry.providerId === carrier &&
          entry.effect.kind === 'use-right' &&
          entry.effect.asset.kind === 'equipment',
      );
      if (offer === undefined) return { ok: false, step: '核对出租报价', reason: 'offer-missing' };

      const moneyBeforeRent = h.moneySupply();
      const renterBeforeRent = h.agent(renter).balance;
      const carrierBeforeRent = h.agent(carrier).balance;
      const ordered = await h.pickAndDo(renter, {
        step: '租客在市集 App 租下设备',
        app: '市集',
        more: true,
        match: /^租用设备（/u,
      });
      const rentRef = agreementRefOf(ordered.outcome);
      if (!ordered.ok || rentRef === undefined)
        return { ok: false, step: '租客下单', reason: 'rent-order-propose-failed' };
      const acceptedRent = await h.g2(carrier, 'respond', { ref: rentRef, answer: 'accept' });
      if (!acceptedRent.ok)
        return { ok: false, step: '出租方答应租约', reason: acceptedRent.error ?? 'accept-failed' };
      const rentOrder = Object.values(serviceStateOf(h.runtime.state.world).orders).find(
        (entry) => entry.agreementId === rentRef,
      );
      const grant =
        rentOrder === undefined
          ? undefined
          : Object.values(serviceStateOf(h.runtime.state.world).useRights).find(
              (entry) => entry.orderId === rentOrder.orderId,
            );
      const rentPaid = renterBeforeRent - h.agent(renter).balance;
      const rentReceived = h.agent(carrier).balance - carrierBeforeRent;
      const rentOk =
        rentOrder !== undefined &&
        rentOrder.status === 'fulfilled' &&
        grant !== undefined &&
        grant.status === 'active' &&
        grant.customerId === renter &&
        grant.to > h.runtime.state.world.clock.now &&
        rentPaid === 5_000 &&
        rentReceived === 5_000 &&
        h.moneySupply() === moneyBeforeRent;
      h.record(
        '出租方答应后生成已履行服务订单与有时限使用权，租金守恒',
        rentOk,
        `订单=${rentOrder?.orderId ?? '无'} 租金=${rentPaid / 100}元 到期=${grant?.to ?? '无'}`,
      );
      if (!rentOk || renter === undefined || third === undefined || grant === undefined)
        return { ok: false, step: '核对租约', reason: 'rent-order-mismatch' };

      const thirdMenu = await h.look(third, { app: '市集', more: true });
      const sameOffer = thirdMenu.items.find((item) => /^租用设备（/u.test(item.label));
      const thirdTry =
        sameOffer === undefined
          ? undefined
          : await h.g2(third, 'do', { handle: sameOffer.handle, app: '市集' });
      const conflictRefused =
        thirdTry !== undefined &&
        !thirdTry.ok &&
        (thirdTry.error ?? thirdTry.raw).includes('service:use-right-conflict');
      h.record(
        '第三人同一时段再租同一设备被排他日历拒绝',
        conflictRefused,
        thirdTry === undefined ? '未看到报价' : (thirdTry.error ?? '未被拒'),
      );
      if (!conflictRefused)
        return { ok: false, step: '核对一物不二租', reason: 'overlap-not-refused' };

      const used = await h.pickAndDo(renter, {
        step: '租客在租期内使用设备',
        app: '市集',
        more: true,
        match: /^使用设备/u,
      });
      const useRecord = Object.values(serviceStateOf(h.runtime.state.world).uses).find(
        (entry) => entry.grantId === grant.grantId && entry.actorId === renter,
      );
      h.record(
        '租期内使用设备留下使用事实',
        used.ok && useRecord !== undefined,
        `使用=${useRecord?.useId ?? '无'}`,
      );
      if (!used.ok || useRecord === undefined)
        return { ok: false, step: '租期内使用', reason: 'use-failed' };

      // Buy raw materials from the outside market and ship them to the rented workshop.
      const bought = await h.pickAndDo(renter, {
        step: '租客从外地买大米 2 份作为托运货物',
        app: '外地',
        more: true,
        match: /^从外地买 大米，/u,
        quantity: '2',
      });
      if (!bought.ok) return { ok: false, step: '买大米', reason: 'buy-goods-failed' };
      const riceBefore = h.agent(renter).inventory['大米'] ?? 0;
      if (riceBefore < 2) return { ok: false, step: '核对大米库存', reason: 'rice-short' };

      const shipmentFor = async (recipientId: string, destination: string, stepPrefix: string) => {
        const requestMenu = await h.look(renter, { app: '市集', more: true });
        const item = requestMenu.items.find((entry) => /^托运 大米（承运人 /u.test(entry.label));
        if (item === undefined) return { ok: false as const, reason: 'relocate-menu-missing' };
        const request = await h.g2(renter, 'do', {
          handle: item.handle,
          app: '市集',
          quantity: '1',
          amount: '20 元',
          to: recipientId,
          text: destination,
        });
        const ref = agreementRefOf(request);
        if (!request.ok || ref === undefined)
          return { ok: false as const, reason: request.error ?? 'relocate-propose-failed' };
        const accepted = await h.g2(carrier, 'respond', { ref, answer: 'accept' });
        if (!accepted.ok)
          return { ok: false as const, reason: accepted.error ?? 'relocate-accept-failed' };
        const order = Object.values(serviceStateOf(h.runtime.state.world).orders).find(
          (entry) =>
            entry.agreementId === ref &&
            entry.effect.kind === 'relocate' &&
            entry.customerId === renter &&
            entry.providerId === carrier,
        );
        if (order === undefined) return { ok: false as const, reason: 'relocate-order-missing' };
        const started = await h.pickAndDo(carrier, {
          step: `${stepPrefix}：承运方开始服务订单`,
          app: '组织',
          more: true,
          match: new RegExp(`^开始服务订单 ${order.orderId}`, 'u'),
        });
        if (!started.ok) return { ok: false as const, reason: 'relocate-start-failed', order };
        const shipment = serviceStateOf(h.runtime.state.world).shipments[
          `${order.orderId}:shipment`
        ];
        if (shipment === undefined)
          return { ok: false as const, reason: 'shipment-missing', order };
        advanceUntil(h, shipment.arrivalAt + 60_000);
        const completed = await h.pickAndDo(carrier, {
          step: `${stepPrefix}：承运方到点交付货物`,
          app: '组织',
          more: true,
          match: new RegExp(`^完成服务订单 ${order.orderId}`, 'u'),
        });
        if (!completed.ok)
          return { ok: false as const, reason: 'relocate-complete-failed', order, shipment };
        const delivered = serviceStateOf(h.runtime.state.world).shipments[shipment.shipmentId];
        return {
          ok: true as const,
          order,
          shipment: delivered ?? shipment,
          accepted,
        };
      };

      const fuelTotal = () =>
        (h.agent(carrier).inventory['柴油'] ?? 0) +
        (h.enterprise('transport').inventory['柴油'] ?? 0);
      const fuelBefore = fuelTotal();
      const renterRiceBeforeFirst = h.agent(renter).inventory['大米'] ?? 0;
      const first = await shipmentFor(renter, 'county-transport', '原料送工坊');
      if (!first.ok) return { ok: false, step: '原料托运', reason: first.reason };
      const fuelUsed = fuelBefore - fuelTotal();
      const renterRiceAfterFirst = h.agent(renter).inventory['大米'] ?? 0;
      const afterStartTransit = first.shipment.arrivalAt;
      h.record(
        '托运锁定货物、承运人消耗燃油、到点交付租客',
        fuelUsed > 0 &&
          h.agent(renter).inventory['大米'] === renterRiceBeforeFirst &&
          first.shipment.status === 'delivered' &&
          afterStartTransit > 0,
        `耗油=${fuelUsed} 到点=${afterStartTransit} 大米恢复=${renterRiceAfterFirst}`,
      );
      if (fuelUsed <= 0 || first.shipment.status !== 'delivered')
        return { ok: false, step: '核对托运与燃油', reason: 'relocate-fuel-mismatch' };

      const thirdRiceBefore = h.agent(third).inventory['大米'] ?? 0;
      const renterRiceBeforeSecond = h.agent(renter).inventory['大米'] ?? 0;
      const thirdLocation = h.agent(third).locationId ?? 'county-market';
      const second = await shipmentFor(third, thirdLocation, '货交买家');
      if (!second.ok) return { ok: false, step: '货物送买家', reason: second.reason };
      const thirdGain = (h.agent(third).inventory['大米'] ?? 0) - thirdRiceBefore;
      const renterLoss = renterRiceBeforeSecond - (h.agent(renter).inventory['大米'] ?? 0);
      const deliveredOk = thirdGain === 1 && renterLoss === 1;
      h.record(
        '货物到点交给买家、租客库存少 1、物守恒',
        deliveredOk,
        `买家+${thirdGain} 租客-${renterLoss}`,
      );
      if (!deliveredOk)
        return { ok: false, step: '核对货交买家', reason: 'relocate-delivery-mismatch' };

      // Buyer pays for the goods through an ordinary gen2 transfer; money stays conserved.
      const moneyBeforeGoods = h.moneySupply();
      const buyerCashBefore = h.agent(third).balance;
      const sellerCashBefore = h.agent(renter).balance;
      const paidGoods = await h.g2(third, 'give', {
        to: renter,
        amount: '100 元',
        note: '大米货款',
      });
      const goodsPaidOk =
        paidGoods.ok &&
        buyerCashBefore - h.agent(third).balance === 10_000 &&
        h.agent(renter).balance - sellerCashBefore === 10_000 &&
        h.moneySupply() === moneyBeforeGoods;
      h.record(
        '买家付货款给租客，货币总量守恒',
        goodsPaidOk,
        `买家付 ${(buyerCashBefore - h.agent(third).balance) / 100}元`,
      );
      if (!goodsPaidOk) return { ok: false, step: '核对货款', reason: 'goods-payment-mismatch' };

      // The use right expires automatically at its end; use is refused thereafter.
      advanceUntil(h, grant.to + 60_000);
      const expiredGrant = serviceStateOf(h.runtime.state.world).useRights[grant.grantId];
      const expiredOk = expiredGrant?.status === 'expired';
      h.record('租期到后使用权失效', expiredOk, `状态=${expiredGrant?.status ?? '无'}`);
      if (!expiredOk) return { ok: false, step: '核对租期到期', reason: 'grant-not-expired' };

      const expiredMenu = await h.look(renter, { app: '市集', more: true });
      const expiredUse = expiredMenu.items.find((item) => /^使用设备/u.test(item.label));
      const expiredTry =
        expiredUse === undefined
          ? undefined
          : await h.g2(renter, 'do', { handle: expiredUse.handle, app: '市集' });
      const expiredRefused =
        expiredTry !== undefined &&
        !expiredTry.ok &&
        (expiredTry.error ?? expiredTry.raw).includes('service:use-right-expired');
      h.record(
        '租期到后租客再用设备被有权上下文拒绝',
        expiredRefused,
        expiredTry === undefined ? '未找到使用入口' : (expiredTry.error ?? '未被拒'),
      );
      if (!expiredRefused)
        return { ok: false, step: '核对到期拒绝', reason: 'expired-use-not-refused' };

      const replay = h.replayIsExact();
      h.record('重放一致', replay, String(replay));
      return replay ? { ok: true } : { ok: false, step: '重放一致', reason: 'replay-mismatch' };
    },
  },
];

function parcelRightHolderOf(h: Gen2Harness, holderId: string, parcelId: string): boolean {
  const registry = propertyRegistryOf(h.runtime.state.world);
  return Object.values(registry.records).some(
    (record) =>
      record.parcelId === parcelId &&
      record.rightKind === 'use-right' &&
      record.holderId === holderId,
  );
}
