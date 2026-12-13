/**
 * Generation-2 affordance providers for W3 institutions: insolvency procedure, court custody and
 * judicial auctions (`insolvency-procedure-v2`, `court-custody-v1`), public debt and constitutional
 * voting (`public-debt-v1`, `constitution-grammar-v1`), and transferable claims
 * (`transferable-claims-v1`).
 *
 * Residents act strictly through existing gen2 apps (`政务` for insolvency procedure, public debt
 * proposals/votes/issuance; `市集` for buying judicial auction lots at current stepped-down asks;
 * `银行` for subscribing to public bonds and assigning registered claims). Every menu item checks
 * objective preconditions so no dead entry is listed.
 */
import { auctionStepOpen } from '@aivilization/authority';
import { admittedClaims, openCaseOfDebtor } from '@aivilization/credit';
import {
  constitutionStateOf,
  isSittingJudge,
  partyBalance,
  readW3InstitutionState,
  sittingHoldersOf,
} from '@aivilization/world';
import { yuanText } from '../units/humanUnits';
import {
  nameOf,
  type Affordance,
  type AffordanceContext,
  type AffordanceProvider,
} from './affordances';

const DAY_MS = 86_400_000;

const feature = (operation: string, payload: Readonly<Record<string, unknown>>) => ({
  name: 'feature.invoke',
  arguments: { operation, payload: JSON.stringify(payload) },
});

const hasW3 = (c: AffordanceContext, key: string): boolean =>
  ((c.manifest.enabledW3Features ?? []) as readonly string[]).includes(key);

const TIER_LABEL: Readonly<Record<string, string>> = {
  secured: '有担保债权',
  wages: '优先工资债权',
  tax: '税收债权',
  ordinary: '普通债权',
  subordinated: '劣后债权',
};

function debtorLabel(c: AffordanceContext, debtorId: string): string {
  return c.state.world.enterprises[debtorId]?.name ?? nameOf(c, debtorId);
}

/** Insolvency, judicial auctions, public debt, constitution voting and transferable claims. */
export const w3InstitutionProvider: AffordanceProvider = {
  id: 'w3-institutions',
  apps: {
    政务: (c) => {
      const w = c.state.world;
      const agent = w.agents[c.actorId];
      if (agent === undefined) return [];
      const def = c.manifest.townDefinition;
      const w3 = def?.w3;
      const sidecar = readW3InstitutionState(w);
      const now = w.clock.now;
      const out: Affordance[] = [];

      // --- 1. Insolvency (`insolvency-procedure-v2`) ---
      if (hasW3(c, 'insolvency-procedure-v2') && w3?.insolvency !== undefined) {
        const cases = sidecar?.insolvency ?? {};
        const insTerms = w3.insolvency;

        // 1a. Filing: voluntary by enterprise owner, or involuntary by unpaid employee / overdue creditor.
        for (const enterprise of Object.values(w.enterprises)
          .filter((e) => e.status === 'active')
          .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))) {
          if (openCaseOfDebtor(cases, enterprise.enterpriseId) !== undefined) continue;
          if (enterprise.ownerAgentId === c.actorId) {
            out.push({
              identity: ['w3-insolvency-file-self', enterprise.enterpriseId],
              snapshot: [enterprise.balance],
              label: `为名下企业「${enterprise.name}」申请破产清算（账面余额 ${yuanText(enterprise.balance)}）`,
              call: () =>
                feature('insolvency.file', { debtorId: enterprise.enterpriseId, factRefs: [] }),
            });
          }
          if (
            (enterprise.wageArrears ?? 0) > 0 &&
            (enterprise.employeeAgentIds as readonly string[]).includes(c.actorId)
          ) {
            out.push({
              identity: ['w3-insolvency-file-wages', enterprise.enterpriseId],
              snapshot: [enterprise.wageArrears ?? 0],
              label: `以欠薪事实对「${enterprise.name}」提起破产申请（欠薪 ${yuanText(enterprise.wageArrears ?? 0)}）`,
              call: () =>
                feature('insolvency.file', {
                  debtorId: enterprise.enterpriseId,
                  factRefs: [`wages:${enterprise.enterpriseId}`],
                }),
            });
          }
          const overdueObligation = Object.values(c.state.agreements?.obligations ?? {}).find(
            (o) =>
              o.debtorId === enterprise.enterpriseId &&
              o.creditorId === c.actorId &&
              (o.status === 'open' || o.status === 'defaulted') &&
              o.dueAt <= now,
          );
          if (overdueObligation !== undefined) {
            out.push({
              identity: ['w3-insolvency-file-ob', enterprise.enterpriseId, overdueObligation.id],
              snapshot: [overdueObligation.status],
              label: `以到期违约债务（${overdueObligation.id}）对「${enterprise.name}」提起破产申请`,
              call: () =>
                feature('insolvency.file', {
                  debtorId: enterprise.enterpriseId,
                  factRefs: [`obligation:${overdueObligation.id}`],
                }),
            });
          }
        }

        const sittingJudge = isSittingJudge(w, c.actorId, now);
        const auctions = sidecar?.auctions ?? {};

        // 1b. Active cases: accept/dismiss, claim, review, rule, plan, vote, tally, liquidate, distribute.
        for (const entry of Object.values(cases).sort((a, b) =>
          a.record.caseId.localeCompare(b.record.caseId, 'en'),
        )) {
          const caseId = entry.record.caseId;
          const status = entry.record.status;
          if (status === 'closed' || status === 'dismissed') continue;
          const dName = debtorLabel(c, entry.record.debtorId);

          if (
            status === 'filed' &&
            sittingJudge &&
            c.actorId !== entry.record.debtorId &&
            c.actorId !== entry.applicantId
          ) {
            out.push({
              identity: ['w3-insolvency-accept', caseId],
              snapshot: [status],
              label: `法官受理破产案 ${caseId}（债务人 ${dName}）：to=指派管理人 ID`,
              asks: ['to'],
              call: ({ to }) => feature('insolvency.accept', { caseId, administratorId: to ?? '' }),
            });
            out.push({
              identity: ['w3-insolvency-dismiss', caseId],
              snapshot: [status],
              label: `法官驳回破产申请 ${caseId}（债务人 ${dName}）`,
              call: () => feature('insolvency.dismiss', { caseId }),
            });
          }

          if (
            status === 'claims-open' &&
            entry.claimsCloseAt !== undefined &&
            now < entry.claimsCloseAt &&
            c.actorId !== entry.record.debtorId
          ) {
            out.push({
              identity: ['w3-insolvency-claim-wages', caseId],
              snapshot: [entry.claimsCloseAt],
              label: `向破产案 ${caseId}（${dName}）申报优先工资债权：amount=金额（元），text=事实凭证`,
              needs: 'amount',
              asks: ['text'],
              call: ({ amountCents, text }) =>
                feature('insolvency.claim', {
                  caseId,
                  tier: 'wages',
                  amount: amountCents / 100,
                  factRefs: [text ?? `wages:${entry.record.debtorId}`],
                }),
            });
            out.push({
              identity: ['w3-insolvency-claim-ordinary', caseId],
              snapshot: [entry.claimsCloseAt],
              label: `向破产案 ${caseId}（${dName}）申报普通债权：amount=金额（元），text=事实凭证`,
              needs: 'amount',
              asks: ['text'],
              call: ({ amountCents, text }) =>
                feature('insolvency.claim', {
                  caseId,
                  tier: 'ordinary',
                  amount: amountCents / 100,
                  factRefs: [text ?? `claim-ref:${caseId}`],
                }),
            });
          }

          const isAdmin = entry.administratorId === c.actorId;
          if (isAdmin && status === 'claims-open') {
            for (const claim of Object.values(entry.claims)
              .filter((cl) => cl.status === 'filed')
              .sort((a, b) => a.claimId.localeCompare(b.claimId, 'en'))) {
              out.push({
                identity: ['w3-insolvency-admit', caseId, claim.claimId],
                snapshot: [claim.amount],
                label: `破产管理人确认债权 ${claim.claimId}（${nameOf(c, claim.creditorId)}，${TIER_LABEL[claim.tier] ?? claim.tier} ${yuanText(claim.amount)}）`,
                call: () =>
                  feature('insolvency.review', {
                    caseId,
                    claimId: claim.claimId,
                    verdict: 'admit',
                  }),
              });
              out.push({
                identity: ['w3-insolvency-dispute', caseId, claim.claimId],
                snapshot: [claim.amount],
                label: `破产管理人对债权 ${claim.claimId}（${nameOf(c, claim.creditorId)}）提出异议`,
                call: () =>
                  feature('insolvency.review', {
                    caseId,
                    claimId: claim.claimId,
                    verdict: 'dispute',
                  }),
              });
            }
          }

          if (sittingJudge && status === 'claims-open') {
            for (const claim of Object.values(entry.claims)
              .filter((cl) => cl.status === 'disputed')
              .sort((a, b) => a.claimId.localeCompare(b.claimId, 'en'))) {
              out.push({
                identity: ['w3-insolvency-rule', caseId, claim.claimId],
                snapshot: [claim.amount],
                label: `法官裁定争议债权 ${claim.claimId}（${nameOf(c, claim.creditorId)}，原申报 ${yuanText(claim.amount)}）：amount=裁定确认额（元）`,
                needs: 'amount',
                call: ({ amountCents }) =>
                  feature('insolvency.rule', {
                    caseId,
                    claimId: claim.claimId,
                    admittedAmount: amountCents / 100,
                  }),
              });
            }
          }

          const claimsUnresolved = Object.values(entry.claims).some(
            (cl) => cl.status === 'filed' || cl.status === 'disputed',
          );
          const claimsClosed = entry.claimsCloseAt !== undefined && now >= entry.claimsCloseAt;

          if (
            isAdmin &&
            status === 'claims-open' &&
            claimsClosed &&
            !claimsUnresolved &&
            entry.plan === undefined
          ) {
            out.push({
              identity: ['w3-insolvency-plan-liq', caseId],
              snapshot: [status],
              label: `破产管理人提交清算方案交债权人表决（案 ${caseId}，${dName}）`,
              call: () => feature('insolvency.plan', { caseId, kind: 'liquidation' }),
            });
          }

          if (
            status === 'claims-open' &&
            entry.plan !== undefined &&
            entry.votingClosesAt !== undefined
          ) {
            const admitted = admittedClaims(entry);
            const register = sidecar?.claims;
            const mayVote = admitted.some(
              (cl) => (register?.entries[cl.claimId]?.holderId ?? cl.creditorId) === c.actorId,
            );
            if (now < entry.votingClosesAt && mayVote) {
              out.push({
                identity: ['w3-insolvency-vote-yes', caseId],
                snapshot: [entry.plan.planId],
                label: `破产方案表决（案 ${caseId}，${dName}）：投赞成票`,
                call: () => feature('insolvency.vote', { caseId, approve: true }),
              });
              out.push({
                identity: ['w3-insolvency-vote-no', caseId],
                snapshot: [entry.plan.planId],
                label: `破产方案表决（案 ${caseId}，${dName}）：投反对票`,
                call: () => feature('insolvency.vote', { caseId, approve: false }),
              });
            } else if (now >= entry.votingClosesAt) {
              out.push({
                identity: ['w3-insolvency-tally', caseId],
                snapshot: [entry.votingClosesAt],
                label: `破产方案投票截止：计票确定清算/重整路径（案 ${caseId}）`,
                call: () => feature('insolvency.tally', { caseId }),
              });
            }
          }

          const custodyBal = partyBalance(w, entry.custodyId ?? '');
          const admittedSum = admittedClaims(entry).reduce((s, cl) => s + cl.admittedAmount, 0);
          const canStartLiq =
            (status === 'plan-voted' && entry.path === 'liquidation') ||
            (status === 'claims-open' &&
              claimsClosed &&
              !claimsUnresolved &&
              entry.plan === undefined &&
              custodyBal + admittedSum < insTerms.smallEstateThreshold);

          if (isAdmin && (canStartLiq || status === 'liquidating') && w3.custody !== undefined) {
            const holder = w.enterprises[entry.record.debtorId] ?? w.agents[entry.record.debtorId];
            if (holder !== undefined && entry.auctionIds.length === 0) {
              for (const [commodity, qty] of Object.entries(holder.inventory)
                .filter(([, q]) => q > 0)
                .sort(([a], [b]) => a.localeCompare(b, 'en'))) {
                out.push({
                  identity: ['w3-insolvency-liquidate-good', caseId, commodity],
                  snapshot: [qty],
                  label: `司法拍卖挂拍破产存货（案 ${caseId}，${commodity}×${qty}）：amount=起拍价（元，底价为起拍价一半）`,
                  needs: 'amount',
                  call: ({ amountCents }) => {
                    const startYuan = amountCents / 100;
                    const floorYuan = Math.max(0.01, Math.round(amountCents / 2) / 100);
                    return feature('insolvency.liquidate', {
                      caseId,
                      lots: [
                        {
                          commodity,
                          quantity: qty,
                          startingPrice: startYuan,
                          floorPrice: floorYuan,
                        },
                      ],
                    });
                  },
                });
              }
            }
          }

          const allAuctionsSettled = entry.auctionIds.every((id) =>
            ['sold', 'withdrawn'].includes(auctions[id]?.reading.status ?? ''),
          );
          if (
            isAdmin &&
            ((status === 'liquidating' && allAuctionsSettled) ||
              (status === 'plan-voted' && entry.path === 'reorganization') ||
              (canStartLiq && entry.auctionIds.length === 0))
          ) {
            out.push({
              identity: ['w3-insolvency-distribute', caseId],
              snapshot: [custodyBal, entry.auctionIds.length],
              label: `按优先顺位分配破产财产并结案（案 ${caseId}，托管余额 ${yuanText(custodyBal)}）`,
              call: () => feature('insolvency.distribute', { caseId, fee: 0 }),
            });
          }
        }
      }

      // --- 2. Public Debt & Constitutional Measures (`public-debt-v1`, `constitution-grammar-v1`) ---
      if (
        hasW3(c, 'public-debt-v1') &&
        w3?.publicDebt !== undefined &&
        w3.constitution !== undefined &&
        w3.higherLaw !== undefined
      ) {
        const { state: cState } = constitutionStateOf(w, w3.constitution);
        const isDebtOfficer = sittingHoldersOf(w, 'issue-debt', now, w3.constitution).includes(
          c.actorId,
        );
        if (isDebtOfficer) {
          out.push({
            identity: ['w3-debt-propose'],
            snapshot: [w3.publicDebt.couponPeriodDays],
            label: `提议发行镇公债：amount=本金（元），quantity=期限天数（默认 ${w3.publicDebt.couponPeriodDays} 天），text=年息基点（默认 600 即 6%）`,
            needs: 'amount',
            call: ({ amountCents, quantity, text }) => {
              const parsedBps = text === undefined ? 600 : Number(text.trim());
              const couponBps =
                Number.isSafeInteger(parsedBps) && parsedBps >= 0 && parsedBps <= 10_000
                  ? parsedBps
                  : 600;
              const termDays =
                quantity === 1
                  ? w3.publicDebt!.couponPeriodDays
                  : Math.max(1, Math.floor(quantity));
              return feature('debt.propose', {
                principal: amountCents / 100,
                couponBps,
                termDays,
                purpose: ['public-infrastructure'],
              });
            },
          });
        }

        // Open constitutional / debt-resolution measures: vote during notice, decide after notice.
        for (const measure of Object.values(cState.measures).sort((a, b) =>
          a.measureId.localeCompare(b.measureId, 'en'),
        )) {
          if (measure.phase === 'proposed') {
            const endsAt = measure.proposedAt + measure.publicNoticeDays * DAY_MS;
            const desc =
              measure.kind === 'debt-resolution' && measure.resolution !== undefined
                ? `公债决议（本金 ${yuanText(measure.resolution.principal)}，年息 ${measure.resolution.couponBps / 100}%，${measure.resolution.termDays} 天）`
                : `宪制修正案 ${measure.measureId}`;
            if (now < endsAt) {
              out.push({
                identity: ['w3-const-vote-yes', measure.measureId],
                snapshot: [Object.keys(measure.ballots).length],
                label: `对${desc}投赞成票（${measure.measureId}）`,
                call: () =>
                  feature('constitution.vote', { measureId: measure.measureId, approve: true }),
              });
              out.push({
                identity: ['w3-const-vote-no', measure.measureId],
                snapshot: [Object.keys(measure.ballots).length],
                label: `对${desc}投反对票（${measure.measureId}）`,
                call: () =>
                  feature('constitution.vote', { measureId: measure.measureId, approve: false }),
              });
            } else {
              out.push({
                identity: ['w3-const-decide', measure.measureId],
                snapshot: [endsAt],
                label: `${desc}公示期满：结票决定是否通过（${measure.measureId}）`,
                call: () => feature('constitution.decide', { measureId: measure.measureId }),
              });
            }
          } else if (
            measure.phase === 'passed' &&
            measure.kind === 'debt-resolution' &&
            measure.usedBy === undefined &&
            measure.resolution !== undefined &&
            isDebtOfficer
          ) {
            out.push({
              identity: ['w3-debt-issue', measure.measureId],
              snapshot: [measure.resolution.principal],
              label: `依已通过公债决议 ${measure.measureId} 正式发行公债（本金 ${yuanText(measure.resolution.principal)}，年息 ${measure.resolution.couponBps / 100}%）`,
              call: () => feature('debt.issue', { resolutionId: measure.measureId }),
            });
          }
        }

        // Place unsubscribed debt outside (officer only).
        if (isDebtOfficer && w3.publicDebt.externalRateLaw !== undefined) {
          for (const issue of Object.values(sidecar?.publicDebt?.issues ?? {})
            .filter((entry) => !entry.retired && entry.subscribed < entry.issuance.principal)
            .sort((a, b) => a.issuance.issuanceId.localeCompare(b.issuance.issuanceId, 'en'))) {
            const remaining = issue.issuance.principal - issue.subscribed;
            out.push({
              identity: ['w3-debt-place-outside', issue.issuance.issuanceId],
              snapshot: [remaining],
              label: `向镇外配售镇公债 ${issue.issuance.issuanceId}（尚余 ${yuanText(remaining)}）：amount=配售额（元）`,
              needs: 'amount',
              call: ({ amountCents }) =>
                feature('debt.place-outside', {
                  issuanceId: issue.issuance.issuanceId,
                  amount: amountCents / 100,
                }),
            });
          }
        }
      }
      return out;
    },

    市集: (c) => {
      if (!hasW3(c, 'court-custody-v1')) return [];
      const w = c.state.world;
      const agent = w.agents[c.actorId];
      if (agent === undefined) return [];
      const auctions = readW3InstitutionState(w)?.auctions ?? {};
      const now = w.clock.now;
      const out: Affordance[] = [];
      for (const auction of Object.values(auctions).sort((a, b) =>
        a.terms.auctionId.localeCompare(b.terms.auctionId, 'en'),
      )) {
        if (!auctionStepOpen(auction.terms, auction.reading, now)) continue;
        if (auction.lot?.holderId === c.actorId) continue;
        const ask = auction.reading.askPrice;
        if (agent.balance + 1e-9 < ask) continue;
        const desc =
          auction.lot !== undefined
            ? `${auction.lot.commodity}×${auction.lot.quantity}`
            : `产权 ${auction.terms.assetId}`;
        out.push({
          identity: ['w3-auction-buy', auction.terms.auctionId],
          snapshot: [ask, auction.reading.status],
          unitPriceCents: ask,
          label: `司法拍卖拍下 ${desc}（${auction.terms.auctionId}，${auction.reading.status === 'lowered' ? '已降价至' : '起拍价'} ${yuanText(ask)}）`,
          call: () =>
            feature('auction.buy', { auctionId: auction.terms.auctionId, bid: ask / 100 }),
        });
      }
      return out;
    },

    银行: (c) => {
      const w = c.state.world;
      const agent = w.agents[c.actorId];
      if (agent === undefined) return [];
      const sidecar = readW3InstitutionState(w);
      const out: Affordance[] = [];

      // 1. Subscribe to open public bond issuances (`debt.subscribe`).
      if (hasW3(c, 'public-debt-v1') && c.manifest.townDefinition?.w3?.publicDebt !== undefined) {
        for (const issue of Object.values(sidecar?.publicDebt?.issues ?? {})
          .filter((entry) => !entry.retired && entry.subscribed < entry.issuance.principal)
          .sort((a, b) => a.issuance.issuanceId.localeCompare(b.issuance.issuanceId, 'en'))) {
          const remaining = issue.issuance.principal - issue.subscribed;
          if (agent.balance < 100) continue;
          out.push({
            identity: ['w3-debt-subscribe', issue.issuance.issuanceId],
            snapshot: [remaining],
            label: `认购镇公债 ${issue.issuance.issuanceId}（年息 ${issue.issuance.couponBps / 100}%，剩余额度 ${yuanText(remaining)}）：amount=认购额（元）`,
            needs: 'amount',
            call: ({ amountCents }) =>
              feature('debt.subscribe', {
                issuanceId: issue.issuance.issuanceId,
                amount: amountCents / 100,
              }),
          });
        }
      }

      // 2. Assign transferable claims (`claim.assign`).
      if (hasW3(c, 'transferable-claims-v1')) {
        for (const entry of Object.values(sidecar?.claims?.entries ?? {})
          .filter((cl) => cl.holderId === c.actorId && !cl.transferRestricted)
          .sort((a, b) => a.claimId.localeCompare(b.claimId, 'en'))) {
          out.push({
            identity: ['w3-claim-assign', entry.claimId],
            snapshot: [entry.face],
            label: `转让已登记债权 ${entry.claimId}（面值 ${yuanText(entry.face)}）：to=受让人 ID，amount=转让价（元）；对方答应即过户`,
            needs: 'amount',
            asks: ['to'],
            call: ({ amountCents, to }) =>
              feature('claim.assign', {
                claimId: entry.claimId,
                assigneeId: to ?? '',
                price: amountCents / 100,
              }),
          });
        }
      }
      return out;
    },
  },
};
