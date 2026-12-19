/**
 * Generation-2 人情往来与红白喜事 loop: two single adults negotiate a marriage through the
 * ordinary agreement menu, register as partners, host the wedding banquet, order a restaurant
 * through the ordinary service order, invite a guest, the guest accepts and gives a gift, the
 * host returns it, and the catering order is completed and confirmed. Everything goes through
 * the generation-2 menus and tools only; money is conserved and the favour ledger balances.
 */
import { ledgerMoneyEntriesByPurpose } from '@aivilization/worker';
import { serviceStateOf } from '@aivilization/world';
import type { Gen2LoopDefinition } from './gen2LoopAudit';

export const GEN2_RENQING_LOOPS: readonly Gen2LoopDefinition[] = [
  {
    id: 'renqing.marriage-banquet-invite-gift-return',
    domain: '家庭',
    title:
      '两个单身成年人用约定谈婚嫁（彩礼/婚房/酒席）→ 对方答应 → 登记成伴侣 → 广场菜单办结婚酒 → 订餐馆办酒席（服务订单）→ 发请帖 → 客人答应赴宴并随礼 → 主家还人情 → 餐馆完席、主家确认 → 酒席办完、人情账平、货币守恒',
    role: '两个单身成年居民 + 餐馆老板',
    customizeDefinition: (def) => ({
      ...def,
      gen2: {
        ...def.gen2!,
        renqing: {
          version: 'renqing-customs-v1',
          maxInvitees: 40,
          defaultCeremonyLeadMs: 3 * 86_400_000,
        },
      },
    }),
    run: async (h) => {
      const state = () => h.runtime.state;
      const giftEntries = () =>
        ledgerMoneyEntriesByPurpose(state().ledger, 'gift')
          .filter((entry) => {
            if (entry.entries.length !== 2) return false;
            const debit = entry.entries.find((side) => side.amount < 0);
            const credit = entry.entries.find((side) => side.amount > 0);
            return (
              debit !== undefined &&
              credit !== undefined &&
              debit.sector === 'agent' &&
              credit.sector === 'agent' &&
              debit.accountId.startsWith('agent:') &&
              credit.accountId.startsWith('agent:') &&
              debit.accountId !== credit.accountId
            );
          })
          .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id, 'en'));
      const openFavorsFor = (firstId: string, secondId: string): number => {
        const favors: {
          giverId: string;
          debtorId: string;
          amountCents: number;
          returnedCents: number;
        }[] = [];
        for (const entry of giftEntries()) {
          const debit = entry.entries.find((side) => side.amount < 0)!;
          const credit = entry.entries.find((side) => side.amount > 0)!;
          const fromId = debit.accountId.slice('agent:'.length);
          const toId = credit.accountId.slice('agent:'.length);
          let remaining = credit.amount;
          const owing = favors
            .filter(
              (favor) =>
                favor.debtorId === fromId &&
                favor.giverId === toId &&
                favor.amountCents - favor.returnedCents > 0,
            )
            .sort((a, b) => a.amountCents - b.amountCents);
          for (const favor of owing) {
            if (remaining <= 0) break;
            const applied = Math.min(favor.amountCents - favor.returnedCents, remaining);
            favor.returnedCents += applied;
            remaining -= applied;
          }
          if (remaining > 0)
            favors.push({
              giverId: fromId,
              debtorId: toId,
              amountCents: remaining,
              returnedCents: 0,
            });
        }
        return favors.filter(
          (favor) =>
            ((favor.giverId === firstId && favor.debtorId === secondId) ||
              (favor.giverId === secondId && favor.debtorId === firstId)) &&
            favor.amountCents - favor.returnedCents > 0,
        ).length;
      };
      const partnered = new Set(
        Object.values(state().households?.partnerships ?? {})
          .filter((p) => p.status === 'active')
          .flatMap((p) => [...p.memberIds]),
      );
      const singles = h.adultIds().filter((id) => !partnered.has(id));
      if (singles.length < 2) return { ok: false, step: '找两个单身成年人', reason: 'no-singles' };
      const [host, guest] = singles as [string, string];

      // 1. Marriage negotiation through the ordinary agreement menu.
      const negotiated = await h.pickAndDo(host, {
        step: `${host} 在广场菜单提亲谈婚嫁（彩礼 12000 元，30 天后付）`,
        app: '广场',
        more: true,
        match: /^提亲\/谈婚嫁/u,
        to: guest,
        amount: '12000 元',
        when: '30 天后',
        text: '彩礼 12000 元；婚房先租；酒席男方办；女方陪嫁被褥',
      });
      if (!negotiated.ok) return { ok: false, step: '提亲谈婚嫁', reason: 'marriage-menu-failed' };
      const marriageRef = (negotiated.outcome?.parsed?.data as { proposed?: string } | undefined)
        ?.proposed;
      if (marriageRef === undefined)
        return { ok: false, step: '婚嫁约定编号', reason: 'no-marriage-agreement' };
      const acceptedMarriage = await h.pickAndDo(guest, {
        step: `${guest} 在菜单答应婚嫁约定 ${marriageRef}`,
        more: true,
        match: new RegExp(`^答应 ${marriageRef}`, 'u'),
      });
      const marriage = state().agreements?.agreements[marriageRef];
      const marriageOk =
        acceptedMarriage.ok &&
        marriage?.status === 'accepted' &&
        Object.values(state().agreements?.obligations ?? {}).some(
          (o) =>
            o.source.kind === 'agreement' &&
            o.source.id === marriageRef &&
            o.content.kind === 'money' &&
            o.content.amountCents === 1_200_000,
        );
      h.record(
        '婚嫁约定经双方答应：彩礼 12000 元成为到期义务，婚房/酒席写进双方约定',
        marriageOk,
        marriage === undefined
          ? '没有婚嫁约定'
          : `状态=${marriage.status}，legs=${marriage.legs.length}`,
      );
      if (!marriageOk) return { ok: false, step: '答应婚嫁约定', reason: 'marriage-not-accepted' };

      // 2. Register the partnership at the host's home through the family menu.
      const home = h.agent(host).residenceLocationId;
      if (home === null || home === undefined)
        return { ok: false, step: '找住处', reason: 'no-home' };
      for (const id of [host, guest]) {
        const arrived = await h.goAndArrive(id, home);
        if (!arrived.ok) return { ok: false, step: '两人到同一个家', reason: `${arrived.reason}` };
      }
      const proposed = await h.pickAndDo(host, {
        step: `${host} 在广场菜单提亲登记，向 ${guest} 提议结为伴侣`,
        app: '广场',
        more: true,
        match: new RegExp(`^提亲登记：向 .*（${guest}）提议结为伴侣`, 'u'),
      });
      if (!proposed.ok) return { ok: false, step: '提议结为伴侣', reason: 'no-partner-proposal' };
      const acceptedPartner = await h.pickAndDo(guest, {
        step: `${guest} 在家庭菜单答应结为伴侣`,
        more: true,
        match: new RegExp(`^答应 .*（${host}）结为伴侣`, 'u'),
      });
      const partnership = Object.values(state().households?.partnerships ?? {}).find(
        (p) => p.status === 'active' && p.memberIds.includes(host) && p.memberIds.includes(guest),
      );
      h.record(
        '两人登记成一家，出现结婚办酒的场合',
        acceptedPartner.ok && partnership !== undefined,
        partnership === undefined ? '未登记' : `伴侣 ${partnership.id}`,
      );
      if (!acceptedPartner.ok || partnership === undefined)
        return { ok: false, step: '登记成一家', reason: 'partnership-not-registered' };

      // 3. Host the wedding banquet from the square menu.
      const hosted = await h.pickAndDo(host, {
        step: `${host} 在广场菜单办结婚酒（2 小时后开席）`,
        app: '广场',
        more: true,
        match: /^办酒（结婚）/u,
        when: '2 小时后',
      });
      const ceremony = Object.values(state().activity?.activities ?? {}).find(
        (entry) => entry.hostId === host && entry.kind === 'wedding' && entry.status === 'planned',
      );
      const eventAt = ceremony?.startAt;
      h.record(
        '结婚酒席登记在案（谁家办、什么喜事、什么时候）',
        hosted.ok && ceremony !== undefined && eventAt !== undefined,
        ceremony === undefined
          ? '未登记'
          : `${ceremony.id} 第 ${Math.floor(ceremony.startAt / 86_400_000)} 天`,
      );
      if (!hosted.ok || ceremony === undefined || eventAt === undefined)
        return { ok: false, step: '办结婚酒', reason: 'banquet-not-planned' };

      // 4. Order a restaurant through the ordinary service order.
      const moneyBeforeOrder = h.moneySupply();
      const hostCashBefore = h.agent(host).balance;
      const ordered = await h.pickAndDo(host, {
        step: `${host} 在广场菜单订餐馆承办结婚酒席`,
        app: '广场',
        more: true,
        match: /承办结婚酒席（服务订单/u,
        amount: '800 元',
        when: '2 小时后',
      });
      if (!ordered.ok)
        return { ok: false, step: '订餐馆', reason: 'catering-order-propose-failed' };
      const cateringAgreement = Object.values(state().agreements?.agreements ?? {})
        .filter(
          (agreement) =>
            agreement.proposerId === host &&
            agreement.status === 'open' &&
            agreement.legs.some(
              (leg) =>
                leg.kind === 'act' &&
                leg.operation === 'service.order' &&
                typeof leg.payload['effect'] === 'object',
            ),
        )
        .sort((a, b) => b.proposedAt - a.proposedAt || b.id.localeCompare(a.id, 'en'))[0];
      if (cateringAgreement === undefined)
        return { ok: false, step: '找餐馆订单约定', reason: 'no-catering-agreement' };
      const provider = cateringAgreement.counterpartyId;
      const providerAccepted = await h.pickAndDo(provider, {
        step: `餐馆老板 ${provider} 在菜单答应承办酒席 ${cateringAgreement.id}`,
        more: true,
        match: new RegExp(`^答应 ${cateringAgreement.id}`, 'u'),
      });
      const catering = Object.values(serviceStateOf(state().world).orders).find(
        (order) =>
          order.agreementId === cateringAgreement.id &&
          order.effect.kind === 'catering' &&
          order.effect.activityId === ceremony.id,
      );
      const paid =
        hostCashBefore - h.agent(host).balance === 80_000 &&
        (h.agent(provider).balance ?? 0) >= 0 &&
        h.moneySupply() === moneyBeforeOrder;
      h.record(
        '餐馆答应后生成服务订单并收款（钱从主家进餐馆，货币守恒）',
        providerAccepted.ok && catering !== undefined && paid,
        `订单=${catering?.orderId ?? '无'}；主家付 ${(hostCashBefore - h.agent(host).balance) / 100} 元；守恒=${h.moneySupply() === moneyBeforeOrder}`,
      );
      if (!providerAccepted.ok || catering === undefined || !paid)
        return { ok: false, step: '餐馆接单', reason: 'catering-order-failed' };

      // 5. Invite the guest; the guest accepts and gives a gift.
      const invited = await h.pickAndDo(host, {
        step: `${host} 在广场菜单给 ${guest} 发请帖`,
        app: '广场',
        more: true,
        match: /^给结婚发请帖/u,
        to: guest,
        text: '来吃喜酒',
      });
      if (!invited.ok) return { ok: false, step: '发请帖', reason: 'invite-failed' };
      const guestBrief = h.runtime.context(guest) as {
        pendingRequests?: { lines: readonly string[] };
      };
      const invitationLine = guestBrief.pendingRequests?.lines.find(
        (line) => line.includes('请你赴宴') && line.includes('结婚'),
      );
      h.record(
        '客人在简报「待你回应」看到请帖',
        invitationLine !== undefined && invitationLine.includes('请你赴宴'),
        invitationLine ?? '简报没有请帖',
      );
      if (invitationLine === undefined)
        return { ok: false, step: '客人看到请帖', reason: 'invitation-not-visible' };
      const invitedAccepted = await h.pickAndDo(guest, {
        step: `${guest} 在菜单答应赴宴`,
        more: true,
        match: /^答应赴宴 /u,
      });
      if (!invitedAccepted.ok) return { ok: false, step: '答应赴宴', reason: 'attend-failed' };

      const guestCashBefore = h.agent(guest).balance;
      const hostCashBeforeGift = h.agent(host).balance;
      const moneyBeforeGift = h.moneySupply();
      const gifted = await h.pickAndDo(guest, {
        step: `${guest} 在菜单随礼 200 元`,
        more: true,
        match: /^给.*随礼（I\d+）/u,
        amount: '200 元',
      });
      const giftTransfer = ledgerMoneyEntriesByPurpose(state().ledger, 'gift').find((entry) => {
        if (entry.entries.length !== 2) return false;
        return (
          entry.entries.some(
            (side) => side.accountId === `agent:${guest}` && side.amount === -20_000,
          ) &&
          entry.entries.some((side) => side.accountId === `agent:${host}` && side.amount === 20_000)
        );
      });
      const giftOk =
        gifted.ok &&
        guestCashBefore - h.agent(guest).balance === 20_000 &&
        h.agent(host).balance - hostCashBeforeGift === 20_000 &&
        h.moneySupply() === moneyBeforeGift &&
        giftTransfer !== undefined;
      h.record(
        '客人随礼 200 元：真转账、主家收 200、人情账记主家欠客人一份',
        giftOk,
        `客人付 ${(guestCashBefore - h.agent(guest).balance) / 100} 元，主家收 ${(h.agent(host).balance - hostCashBeforeGift) / 100} 元，流水=${giftTransfer?.id ?? '无'}`,
      );
      if (!giftOk) return { ok: false, step: '客人随礼', reason: 'gift-mismatch' };
      const hostBrief = h.runtime.context(host) as {
        stakes?: { lines: readonly { text: string }[] };
      };
      const ledgerLine = hostBrief.stakes?.lines.find((line) => line.text.includes('一份人情'));
      h.record(
        '主家简报利害账写着欠客人一份人情',
        ledgerLine !== undefined && ledgerLine.text.includes('还差 200 元'),
        ledgerLine?.text ?? '没有欠人情行',
      );

      // 6. The host returns the favour through the square menu; the ledger settles.
      const returned = await h.pickAndDo(host, {
        step: `${host} 在广场菜单还人情给 ${guest} 200 元`,
        app: '广场',
        more: true,
        match: /^还人情给 /u,
        amount: '200 元',
      });
      const openAfter = openFavorsFor(host, guest);
      const returnOk =
        returned.ok &&
        openAfter === 0 &&
        h.moneySupply() === moneyBeforeGift &&
        giftEntries().length >= 2;
      h.record(
        '主家还人情 200 元：人情账两清、双方各留一笔收据、货币守恒',
        returnOk,
        `还欠=${openAfter} 笔；礼物记录=${giftEntries().length} 笔`,
      );
      if (!returnOk) return { ok: false, step: '还人情', reason: 'return-gift-mismatch' };

      // 7. Advance past the banquet time; the restaurant completes and the host confirms.
      h.advance(eventAt - h.runtime.state.world.clock.now + 5 * 60_000);
      const completed = await h.pickAndDo(provider, {
        step: `餐馆老板 ${provider} 在组织菜单完成酒席服务订单 ${catering.orderId}`,
        app: '组织',
        more: true,
        match: new RegExp(`^完成服务订单 ${catering.orderId}`, 'u'),
      });
      if (!completed.ok)
        return { ok: false, step: '完成酒席订单', reason: 'catering-complete-failed' };
      const hostConfirmed = await h.pickAndDo(host, {
        step: `主家 ${host} 在市集菜单确认酒席服务订单 ${catering.orderId}`,
        app: '市集',
        more: true,
        match: new RegExp(`^确认服务订单 ${catering.orderId}`, 'u'),
      });
      const held = state().activity?.activities[ceremony.id]?.status === 'held';
      const confirmedOrder = serviceStateOf(state().world).orders[catering.orderId]?.status;
      h.record(
        '到点完席、主家确认：服务订单确认、酒席记为已办',
        hostConfirmed.ok && confirmedOrder === 'confirmed' && held,
        `订单状态=${confirmedOrder ?? '无'}；酒席=${state().activity?.activities[ceremony.id]?.status ?? '无'}`,
      );
      return hostConfirmed.ok && confirmedOrder === 'confirmed' && held
        ? { ok: true }
        : { ok: false, step: '确认酒席', reason: 'banquet-not-held' };
    },
  },
];
