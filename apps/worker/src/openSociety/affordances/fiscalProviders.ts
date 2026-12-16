/**
 * Generation-2 affordance providers and status lines for public finance, governance checks,
 * utilities, environment/waste, public relief, and insurance.
 *
 * Every handle calls the world's real capability (`governance.*`, `feature.invoke`) and checks the
 * same preconditions the world enforces (office checks, parameter step bounds, active policies,
 * utility availability, waste stocks) so the menu never offers dead handles.
 */
import { PUBLIC_BANK_RATES_POLICY } from '@aivilization/credit';
import { yuanForDisplay } from '@aivilization/economy';
import {
  officeChecksOf,
  officeDayBaseline,
  officeParameterStepViolation,
  publicParameterRevision,
  type PublicAction,
} from '@aivilization/governance';
import { publicReliefOn } from '@aivilization/society';
import {
  charterSuspendsActor,
  enterpriseUtilityLimit,
  environmentFieldLedgerOf,
  parseEnterprisePartyId,
  propertyRegistryOf,
  readStateOwnedState,
  readW3CityProjection,
  sectorTaxScheduleOf,
  sectorTaxScheduleV2Of,
  standingSetting,
  stateOwnedSupplierForCarrier,
  utilityNetworkLedgerOf,
  wasteStockLedgerOf,
  type WorldProjection,
} from '@aivilization/world';
import { ToolRefusal } from '../arguments';
import { courtFactsFor } from '../agreements/agreementViews';
import { countyOpeningOfDefinition } from '../countyV2Founding';
import { readInsuranceFamily } from '../insurance/state';
import { timeText, yuanText } from '../units/humanUnits';
import { residentWrittenArguments } from '../units/residentMoney';
import {
  nameOf,
  type Affordance,
  type AffordanceContext,
  type AffordanceProvider,
} from './affordances';

const feature = (operation: string, payload: Readonly<Record<string, unknown>>) => ({
  name: 'feature.invoke',
  arguments: { operation, payload: JSON.stringify(payload) },
});

const placeOf = (c: AffordanceContext) => c.state.world.agents[c.actorId]?.locationId ?? undefined;

const clip = (text: string, max = 30) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** The resident's own utility account ids: self, their household, and enterprises they own. */
function ownUtilityAccounts(c: AffordanceContext): ReadonlySet<string> {
  const accounts = new Set<string>([c.actorId]);
  const def = c.manifest.townDefinition;
  const opening = def === undefined ? undefined : countyOpeningOfDefinition(def);
  const household = opening?.residents.find((r) => r.id === c.actorId)?.householdId;
  if (household !== undefined) accounts.add(household);
  for (const firm of Object.values(c.state.world.enterprises))
    if (firm.status === 'active' && firm.ownerAgentId === c.actorId)
      accounts.add(firm.enterpriseId);
  return accounts;
}

/** Check whether an office action is allowed by `officeChecks` (2x daily parameter step). */
function officeActionAllowed(c: AffordanceContext, action: PublicAction): boolean {
  const offices = c.state.world.publicGovernance?.authority.offices;
  if (offices === undefined) return false;
  const checks = officeChecksOf(offices.policy);
  if (checks === undefined) return true;
  const replaced = standingSetting(c.state.world, action.kind, c.policies);
  if (replaced === undefined) return true;
  const baseline =
    officeDayBaseline(offices, action.kind, c.state.world.clock.now) ?? replaced.action;
  return officeParameterStepViolation(baseline, action, checks.maxParameterStep) === undefined;
}

/** Convert an internal-cents PublicAction into resident-written yuan arguments for governance.act/propose. */
function writtenAction(action: PublicAction): Record<string, unknown> {
  return (
    residentWrittenArguments('governance.act', { action }) as { action: Record<string, unknown> }
  ).action;
}

function actLabel(action: PublicAction): string {
  switch (action.kind) {
    case 'pay': {
      const target =
        action.recipient.kind === 'treasury'
          ? '镇财政'
          : action.recipient.kind === 'budget'
            ? action.recipient.service
            : action.recipient.id;
      return `拨款 ${yuanText(action.amount)} 给 ${target}`;
    }
    case 'set-tax':
      return `调整税率（交易税 ${Math.round(action.terms.tradeTaxRate * 100)}%）`;
    case 'set-budget':
      return `调整公共预算（${action.terms.allocations.map((a) => `${a.service} ${yuanText(a.amountPerCadence)}`).join('、')}）`;
    case 'set-employment':
      return `调整公岗招聘`;
    case 'set-relief':
      return `调整饥饿救济（${action.terms.axis}<${action.terms.below} 发 ${yuanText(action.terms.amount)}）`;
    case 'set-subsidy':
      return `调整低保标准（兜底线 ${yuanText(action.terms.minimumBalance)}，最高补 ${yuanText(action.terms.maxSubsidy)}）`;
    case 'set-sector-tax':
      return `调整行业税率`;
    case 'set-state-owned':
      return `调整国营企业 ${action.terms.enterpriseId}（管事人 ${action.terms.managerAgentId}，${action.terms.commodity}限价 ${yuanText(action.terms.minPrice)}～${yuanText(action.terms.maxPrice)}，日兜底上限 ${yuanText(action.terms.dailySubsidyCap)}）`;
    case 'set-bank': {
      const dep = (action.terms.depositDailyInterestRate * 365 * 100).toFixed(2);
      const loan = (action.terms.loanDailyInterestRate * 365 * 100).toFixed(2);
      return `调整镇银行利率（存款年息 ${dep}%，贷款年息 ${loan}%）`;
    }
    default:
      return action.kind;
  }
}

// --- 1. Fiscal Governance Provider (政务 App) -------------------------------------------------

export const fiscalGovernmentProvider: AffordanceProvider = {
  id: 'fiscal-government',
  apps: {
    政务: (c) => {
      const authority = c.state.world.publicGovernance?.authority;
      if (authority === undefined) return [];
      const w = c.state.world;
      const now = w.clock.now;
      const day = c.policies.calendar?.dayLengthMs ?? 86_400_000;
      const closesAt = now + Math.min(day, authority.procedure.maximumVotingMs);
      const out: Affordance[] = [];

      // (a) Resident objections to open proposals (`governance.object`).
      for (const p of Object.values(authority.proposals).sort(
        (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id, 'en'),
      )) {
        if (p.status !== 'voting' || p.closesAt <= now) continue;
        out.push({
          identity: ['object-proposal', p.id],
          snapshot: [p.revision],
          label: `对提案「${clip(p.text)}」公开提出异议（text=异议理由）`,
          asks: ['text'],
          call: ({ newId, text }) => ({
            name: 'governance.object',
            arguments: { id: newId, proposalId: p.id, text: text ?? '我对此提案提出异议' },
          }),
        });
      }

      // (b) Overturning pending-notice or in-force office acts (`invalidate-decision`).
      const offices = authority.offices;
      const titleOf = (officeId: string) =>
        offices?.offices.find((o) => o.id === officeId)?.title ?? officeId;
      for (const act of Object.values(offices?.acts ?? {}).sort(
        (a, b) => b.at - a.at || a.id.localeCompare(b.id, 'en'),
      )) {
        if (act.status !== 'pending-notice' && act.status !== 'in-force') continue;
        // Skip superseded in-force standing acts (nothing left to restore).
        if (
          act.status === 'in-force' &&
          act.action.kind !== 'pay' &&
          act.action.kind !== 'rule-case'
        ) {
          if (act.replaced === undefined) continue;
        }
        const stage =
          act.status === 'pending-notice'
            ? `公示中，${timeText(act.effectiveAt ?? now, day)} 生效`
            : '已生效';
        const remainingNotice =
          act.status === 'pending-notice' && act.effectiveAt !== undefined
            ? act.effectiveAt - now
            : 0;
        const overturnMarginMs = Math.min(30 * 60_000, Math.floor(remainingNotice / 2));
        const overturnClosesAt =
          act.status === 'pending-notice' &&
          act.effectiveAt !== undefined &&
          remainingNotice > authority.procedure.minimumVotingMs + overturnMarginMs
            ? Math.min(closesAt, act.effectiveAt - overturnMarginMs)
            : closesAt;
        out.push({
          identity: ['invalidate-act', act.id],
          snapshot: [act.revision, act.status],
          label: `发起提案：推翻${titleOf(act.officeId)}的决定「${actLabel(act.action)}」（${stage}）`,
          call: ({ newId }) => ({
            name: 'governance.propose',
            arguments: {
              id: newId,
              text: `提议推翻${titleOf(act.officeId)}的决定（${act.id}）`,
              action: {
                kind: 'invalidate-decision',
                proposalId: act.id,
                expectedRevision: act.revision,
                reason: `居民提议推翻${act.id}`,
              },
              closesAt: overturnClosesAt,
              expectedProcedureRevision: authority.procedureRevision,
            },
          }),
        });
      }

      // (c) Public relief & low-income subsidy proposals by any resident (P1-12).
      if (authority.grant.relief !== undefined && w.publicRelief !== undefined) {
        const rev = w.publicRelief.current.revision;
        const maxYuan = yuanForDisplay(w.publicRelief.policy.maxAmount);
        out.push({
          identity: ['propose-relief'],
          snapshot: [rev],
          label: `发起提案：设立或调整全镇饥饿救济（饱腹低于 35 每天从镇财政发 amount 元，最高 ${maxYuan} 元；全镇投票到 ${timeText(closesAt, day)}）`,
          needs: 'amount',
          call: ({ amountCents, newId }) => {
            const clamped = Math.min(w.publicRelief!.policy.maxAmount, amountCents);
            return {
              name: 'governance.propose',
              arguments: {
                id: newId,
                text: `提议设立饥饿救济：饱腹低于 35 每天发 ${yuanText(clamped)}`,
                action: writtenAction({
                  kind: 'set-relief',
                  expectedRevision: rev,
                  terms: { axis: 'satiety', below: 35, amount: clamped },
                }),
                closesAt,
                expectedProcedureRevision: authority.procedureRevision,
              },
            };
          },
        });
      }

      if (authority.grant.actions.includes('set-subsidy')) {
        const govRev = w.governance?.revision ?? 0;
        out.push({
          identity: ['propose-subsidy'],
          snapshot: [govRev],
          label: `发起提案：设立或调整全镇低保（现金加银行存款低于 amount 元时从镇财政补足；全镇投票到 ${timeText(closesAt, day)}）`,
          needs: 'amount',
          call: ({ amountCents, newId }) => ({
            name: 'governance.propose',
            arguments: {
              id: newId,
              text: `提议设立低保：流动资产低于 ${yuanText(amountCents)} 时补足`,
              action: writtenAction({
                kind: 'set-subsidy',
                expectedRevision: govRev,
                terms: {
                  minimumBalance: amountCents,
                  maxSubsidy: Math.min(amountCents, 5_000),
                },
              }),
              closesAt,
              expectedProcedureRevision: authority.procedureRevision,
            },
          }),
        });
      }

      const stateOwnedPropose = readStateOwnedState(w);
      if (authority.grant.actions.includes('set-state-owned') && stateOwnedPropose !== undefined) {
        const soRev = publicParameterRevision(
          authority.proposals,
          'set-state-owned',
          offices?.acts,
        );
        for (const rec of Object.values(stateOwnedPropose.enterprises).sort((a, b) =>
          a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
        )) {
          const firm = w.enterprises[rec.enterpriseId];
          if (firm === undefined || firm.status === 'closed') continue;
          const managerId = firm.ownerAgentId;
          out.push({
            identity: ['propose-so-price', rec.enterpriseId],
            snapshot: [soRev, rec.minPrice, rec.maxPrice],
            label: `发起提案：调整国营${firm.name}的${rec.commodity}最高限价（现 ${yuanText(rec.minPrice)}～${yuanText(rec.maxPrice)}；amount=新最高价元，全镇投票到 ${timeText(closesAt, day)}，通过后生效）`,
            needs: 'amount',
            call: ({ amountCents, newId }) => {
              const maxPrice = Math.max(1, amountCents);
              const minPrice = Math.min(rec.minPrice, maxPrice);
              return {
                name: 'governance.propose',
                arguments: {
                  id: newId,
                  text: `提议调整国营${firm.name}的${rec.commodity}限价为 ${yuanText(minPrice)}～${yuanText(maxPrice)}`,
                  action: writtenAction({
                    kind: 'set-state-owned',
                    expectedRevision: soRev,
                    terms: {
                      version: 'public-state-owned-v1',
                      enterpriseId: rec.enterpriseId,
                      managerAgentId: managerId,
                      dailySubsidyCap: rec.dailySubsidyCap,
                      cashFloor: rec.cashFloor,
                      commodity: rec.commodity,
                      minPrice,
                      maxPrice,
                    },
                  }),
                  closesAt,
                  expectedProcedureRevision: authority.procedureRevision,
                },
              };
            },
          });
          out.push({
            identity: ['propose-so-subsidy', rec.enterpriseId],
            snapshot: [soRev, rec.dailySubsidyCap],
            label: `发起提案：调整国营${firm.name}每日财政兜底上限（现 ${yuanText(rec.dailySubsidyCap)}/天，底线 ${yuanText(rec.cashFloor)}；amount=新每日上限元，全镇投票到 ${timeText(closesAt, day)}）`,
            needs: 'amount',
            call: ({ amountCents, newId }) => ({
              name: 'governance.propose',
              arguments: {
                id: newId,
                text: `提议调整国营${firm.name}每日财政兜底上限为 ${yuanText(amountCents)}`,
                action: writtenAction({
                  kind: 'set-state-owned',
                  expectedRevision: soRev,
                  terms: {
                    version: 'public-state-owned-v1',
                    enterpriseId: rec.enterpriseId,
                    managerAgentId: managerId,
                    dailySubsidyCap: amountCents,
                    cashFloor: rec.cashFloor,
                    commodity: rec.commodity,
                    minPrice: rec.minPrice,
                    maxPrice: rec.maxPrice,
                  },
                }),
                closesAt,
                expectedProcedureRevision: authority.procedureRevision,
              },
            }),
          });
          out.push({
            identity: ['propose-so-manager', rec.enterpriseId],
            snapshot: [soRev, managerId],
            label: `发起提案：更换国营${firm.name}的管事人（现任 ${nameOf(c, managerId)} ${managerId}；to=新管事人居民 ID，全镇投票到 ${timeText(closesAt, day)}）`,
            asks: ['to'],
            call: ({ to, newId }) => {
              const target = (to ?? '').trim();
              if (target === '') throw new ToolRefusal('manager-resident-id-required');
              return {
                name: 'governance.propose',
                arguments: {
                  id: newId,
                  text: `提议任命 ${target} 接任国营${firm.name}管事人`,
                  action: writtenAction({
                    kind: 'set-state-owned',
                    expectedRevision: soRev,
                    terms: {
                      version: 'public-state-owned-v1',
                      enterpriseId: rec.enterpriseId,
                      managerAgentId: target,
                      dailySubsidyCap: rec.dailySubsidyCap,
                      cashFloor: rec.cashFloor,
                      commodity: rec.commodity,
                      minPrice: rec.minPrice,
                      maxPrice: rec.maxPrice,
                    },
                  }),
                  closesAt,
                  expectedProcedureRevision: authority.procedureRevision,
                },
              };
            },
          });
        }
      }

      // (d) Elected mayor's executive levers (set-tax, set-budget, set-employment, set-subsidy,
      //     set-relief, set-sector-tax) — all subject to officeChecks & officeNotice.
      for (const seat of Object.values(offices?.seats ?? {})) {
        if (seat.holder?.residentId !== c.actorId) continue;
        const office = offices!.offices.find((o) => o.id === seat.officeId);
        if (office === undefined) continue;
        const title = office.title;

        // set-tax
        if (office.actions.includes('set-tax')) {
          const standing = standingSetting(w, 'set-tax', c.policies);
          if (standing !== undefined && standing.action.kind === 'set-tax') {
            const cur = standing.action.terms;
            const currentPct = Math.round(cur.tradeTaxRate * 100);
            out.push({
              identity: ['office-set-tax', seat.officeId],
              snapshot: [standing.revision, currentPct],
              label: `以${title}身份调整交易税率（当前 ${currentPct}%；quantity=新税率百分数，如 8 代表 8%；单日变动不超过 2 倍，公示后生效）`,
              needs: 'quantity',
              call: ({ quantity }) => {
                const rate = Math.max(0.01, Math.min(0.5, quantity / 100));
                return {
                  name: 'governance.act',
                  arguments: {
                    office: seat.officeId,
                    text: `调整交易税率为 ${Math.round(rate * 100)}%`,
                    action: writtenAction({
                      kind: 'set-tax',
                      expectedRevision: standing.revision,
                      terms: { ...cur, tradeTaxRate: rate },
                    }),
                  },
                };
              },
            });
          }
        }

        // set-budget
        if (office.actions.includes('set-budget')) {
          const standing = standingSetting(w, 'set-budget', c.policies);
          if (standing !== undefined && standing.action.kind === 'set-budget') {
            const cur = standing.action.terms;
            out.push({
              identity: ['office-set-budget', seat.officeId],
              snapshot: [standing.revision, cur.allocations.length],
              label: `以${title}身份设定公共预算（text=预算科目如 agriculture/infrastructure/healthcare，amount=每期拨款元；用于行业补贴与公共支出，公示后生效）`,
              needs: 'amount',
              asks: ['text'],
              call: ({ amountCents, text }) => {
                const service = (text ?? '').trim();
                if (service === '') throw new ToolRefusal('budget-service-required');
                const existing = cur.allocations.find((a) => a.service === service);
                const allocations =
                  existing === undefined
                    ? [...cur.allocations, { service, amountPerCadence: amountCents }]
                    : cur.allocations.map((a) =>
                        a.service === service ? { service, amountPerCadence: amountCents } : a,
                      );
                return {
                  name: 'governance.act',
                  arguments: {
                    office: seat.officeId,
                    text: `设定公共预算 ${service} 每期 ${yuanText(amountCents)}`,
                    action: writtenAction({
                      kind: 'set-budget',
                      expectedRevision: standing.revision,
                      terms: { ...cur, allocations },
                    }),
                  },
                };
              },
            });
          }
        }

        // set-employment
        if (office.actions.includes('set-employment') && w.publicEmployment !== undefined) {
          const standing = standingSetting(w, 'set-employment', c.policies);
          if (standing !== undefined && standing.action.kind === 'set-employment') {
            const cur = standing.action.terms;
            out.push({
              identity: ['office-set-employment', seat.officeId],
              snapshot: [standing.revision],
              label: `以${title}身份调整公岗招聘名额（text=职业名如 护士/环卫工，quantity=每轮招收名额；公示后生效）`,
              needs: 'quantity',
              asks: ['text'],
              call: ({ quantity, text }) => {
                const occupation = (text ?? '').trim();
                if (occupation === '') throw new ToolRefusal('occupation-required');
                const nextOverrides = {
                  ...(cur.occupationCapacityOverrides ?? {}),
                  [occupation]: Math.max(1, Math.round(quantity)),
                };
                return {
                  name: 'governance.act',
                  arguments: {
                    office: seat.officeId,
                    text: `调整公岗 ${occupation} 每轮名额为 ${Math.max(1, Math.round(quantity))}`,
                    action: {
                      kind: 'set-employment',
                      expectedRevision: standing.revision,
                      terms: { ...cur, occupationCapacityOverrides: nextOverrides },
                    },
                  },
                };
              },
            });
          }
        }

        // set-subsidy (低保 — works for initial enactment when standing is undefined, or within 2x step)
        if (office.actions.includes('set-subsidy')) {
          const standing = standingSetting(w, 'set-subsidy', c.policies);
          const govRev = w.governance?.revision ?? 0;
          const hint =
            standing !== undefined && standing.action.kind === 'set-subsidy'
              ? `当前兜底线 ${yuanText(standing.action.terms.minimumBalance)}`
              : '尚未开启';
          out.push({
            identity: ['office-set-subsidy', seat.officeId],
            snapshot: [govRev],
            label: `以${title}身份设定全镇低保（${hint}；amount=兜底线元，现金加银行存款低于此线可领差额，公示后生效）`,
            needs: 'amount',
            call: ({ amountCents }) => ({
              name: 'governance.act',
              arguments: {
                office: seat.officeId,
                text: `设定低保兜底线 ${yuanText(amountCents)}`,
                action: writtenAction({
                  kind: 'set-subsidy',
                  expectedRevision: govRev,
                  terms: {
                    minimumBalance: amountCents,
                    maxSubsidy: Math.min(amountCents, 5_000),
                  },
                }),
              },
            }),
          });
        }

        // set-relief: the mayor starts, changes or stops hunger relief; off, it starts at satiety < 35.
        if (office.actions.includes('set-relief') && w.publicRelief !== undefined) {
          const cur = w.publicRelief.current;
          const on = publicReliefOn(cur.terms);
          out.push({
            identity: ['office-set-relief', seat.officeId],
            snapshot: [cur.revision, cur.terms.amount],
            label: on
              ? `以${title}身份调整饥饿救济金额（当前 ${cur.terms.axis}<${cur.terms.below} 发 ${yuanText(cur.terms.amount)}；amount=新每日金额，0 即停发，公示后生效）`
              : `以${title}身份开办饥饿救济（尚未开启；amount=每人每天发多少元，饱腹低于 35 的居民可领，从镇财政出，公示后生效）`,
            needs: 'amount',
            call: ({ amountCents }) => {
              const clamped = Math.min(w.publicRelief!.policy.maxAmount, amountCents);
              return {
                name: 'governance.act',
                arguments: {
                  office: seat.officeId,
                  text: `设定饥饿救济为每天 ${yuanText(clamped)}`,
                  action: writtenAction({
                    kind: 'set-relief',
                    expectedRevision: cur.revision,
                    terms: on
                      ? { ...cur.terms, amount: clamped }
                      : { axis: 'satiety', below: 35, amount: clamped },
                  }),
                },
              };
            },
          });
        }

        // set-sector-tax
        if (
          office.actions.includes('set-sector-tax') &&
          c.manifest.townDefinition?.w1?.sectorTax !== undefined
        ) {
          const seed = c.manifest.townDefinition.w1.sectorTax;
          const schedule = sectorTaxScheduleOf(w, seed);
          const rev = publicParameterRevision(authority.proposals, 'set-sector-tax', offices?.acts);
          out.push({
            identity: ['office-set-sector-tax', seat.officeId],
            snapshot: [rev],
            label: `以${title}身份调整行业税率（text=行业标签如 catering/retail/food-processing，quantity=税率百分数如 4 代表 4%；单日不超过 2 倍，公示后生效）`,
            needs: 'quantity',
            asks: ['text'],
            call: ({ quantity, text }) => {
              const tag = (text ?? '').trim();
              if (!schedule.items.some((item) => item.industryTag === tag))
                throw new ToolRefusal(`unknown-industry-tag:${tag}`);
              const rateBps = Math.max(0, Math.min(5_000, Math.round(quantity * 100)));
              const action: PublicAction = {
                kind: 'set-sector-tax',
                expectedRevision: rev,
                terms: {
                  version: 'public-sector-tax-v1',
                  currency: schedule.currency,
                  items: schedule.items.map((item) =>
                    item.industryTag === tag ? { ...item, rateBps } : { ...item },
                  ),
                },
              };
              if (!officeActionAllowed(c, action))
                throw new ToolRefusal('public-office-parameter-step-too-large');
              return {
                name: 'governance.act',
                arguments: {
                  office: seat.officeId,
                  text: `调整 ${tag} 行业税率为 ${(rateBps / 100).toFixed(1)}%`,
                  action,
                },
              };
            },
          });
        }

        // set-bank (mayor adjusts town bank deposit / loan annual interest rates; takes effect after notice)
        if (office.actions.includes('set-bank') && w.publicBank !== undefined) {
          const bank = w.publicBank;
          const cur = bank.terms;
          const bounds = PUBLIC_BANK_RATES_POLICY.bounds;
          const depAnnual = (cur.depositDailyInterestRate * 365 * 100).toFixed(2);
          const loanAnnual = (cur.loanDailyInterestRate * 365 * 100).toFixed(2);
          out.push({
            identity: ['office-set-bank-deposit', seat.officeId],
            snapshot: [bank.revision, depAnnual, loanAnnual],
            label: `以${title}身份调整镇银行存款年利率（当前 ${depAnnual}%，贷款年利率 ${loanAnnual}%；quantity=新年利率百分数如 0.5 代表 0.5%，不高于贷款利率；公示后生效）`,
            needs: 'quantity',
            call: ({ quantity }) => {
              const depositDailyInterestRate = Math.max(
                bounds.depositDailyInterestRate.min,
                Math.min(
                  cur.loanDailyInterestRate,
                  bounds.depositDailyInterestRate.max,
                  quantity / 100 / 365,
                ),
              );
              const nextPct = (depositDailyInterestRate * 365 * 100).toFixed(2);
              const action: PublicAction = {
                kind: 'set-bank',
                expectedRevision: bank.revision,
                terms: { ...cur, depositDailyInterestRate },
              };
              if (!officeActionAllowed(c, action))
                throw new ToolRefusal('public-office-parameter-step-too-large');
              return {
                name: 'governance.act',
                arguments: {
                  office: seat.officeId,
                  text: `调整镇银行存款年利率为 ${nextPct}%`,
                  action,
                },
              };
            },
          });
          out.push({
            identity: ['office-set-bank-loan', seat.officeId],
            snapshot: [bank.revision, depAnnual, loanAnnual],
            label: `以${title}身份调整镇银行贷款年利率（当前 ${loanAnnual}%，存款年利率 ${depAnnual}%；quantity=新年利率百分数如 3.5 代表 3.5%，不低于存款利率；公示后生效）`,
            needs: 'quantity',
            call: ({ quantity }) => {
              const loanDailyInterestRate = Math.max(
                cur.depositDailyInterestRate,
                bounds.loanDailyInterestRate.min,
                Math.min(bounds.loanDailyInterestRate.max, quantity / 100 / 365),
              );
              const nextPct = (loanDailyInterestRate * 365 * 100).toFixed(2);
              const action: PublicAction = {
                kind: 'set-bank',
                expectedRevision: bank.revision,
                terms: { ...cur, loanDailyInterestRate },
              };
              if (!officeActionAllowed(c, action))
                throw new ToolRefusal('public-office-parameter-step-too-large');
              return {
                name: 'governance.act',
                arguments: {
                  office: seat.officeId,
                  text: `调整镇银行贷款年利率为 ${nextPct}%`,
                  action,
                },
              };
            },
          });
        }

        // set-state-owned (mayor adjusts state-owned utility price ceiling, subsidy cap, or manager)
        const stateOwnedOffice = readStateOwnedState(w);
        if (office.actions.includes('set-state-owned') && stateOwnedOffice !== undefined) {
          const soRev = publicParameterRevision(
            authority.proposals,
            'set-state-owned',
            offices?.acts,
          );
          for (const rec of Object.values(stateOwnedOffice.enterprises).sort((a, b) =>
            a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
          )) {
            const firm = w.enterprises[rec.enterpriseId];
            if (firm === undefined || firm.status === 'closed') continue;
            const managerId = firm.ownerAgentId;
            out.push({
              identity: ['office-so-price', seat.officeId, rec.enterpriseId],
              snapshot: [soRev, rec.minPrice, rec.maxPrice],
              label: `以${title}身份调整国营${firm.name}的${rec.commodity}最高限价（现 ${yuanText(rec.minPrice)}～${yuanText(rec.maxPrice)}；amount=新最高价元，公示后生效）`,
              needs: 'amount',
              call: ({ amountCents }) => {
                const maxPrice = Math.max(1, amountCents);
                const minPrice = Math.min(rec.minPrice, maxPrice);
                const action: PublicAction = {
                  kind: 'set-state-owned',
                  expectedRevision: soRev,
                  terms: {
                    version: 'public-state-owned-v1',
                    enterpriseId: rec.enterpriseId,
                    managerAgentId: managerId,
                    dailySubsidyCap: rec.dailySubsidyCap,
                    cashFloor: rec.cashFloor,
                    commodity: rec.commodity,
                    minPrice,
                    maxPrice,
                  },
                };
                if (!officeActionAllowed(c, action))
                  throw new ToolRefusal('public-office-parameter-step-too-large');
                return {
                  name: 'governance.act',
                  arguments: {
                    office: seat.officeId,
                    text: `调整国营${firm.name}的${rec.commodity}限价为 ${yuanText(minPrice)}～${yuanText(maxPrice)}`,
                    action: writtenAction(action),
                  },
                };
              },
            });
            out.push({
              identity: ['office-so-subsidy', seat.officeId, rec.enterpriseId],
              snapshot: [soRev, rec.dailySubsidyCap],
              label: `以${title}身份调整国营${firm.name}每日财政兜底上限（现 ${yuanText(rec.dailySubsidyCap)}/天；amount=新每日上限元，单日变动不超过 2 倍，公示后生效）`,
              needs: 'amount',
              call: ({ amountCents }) => {
                const action: PublicAction = {
                  kind: 'set-state-owned',
                  expectedRevision: soRev,
                  terms: {
                    version: 'public-state-owned-v1',
                    enterpriseId: rec.enterpriseId,
                    managerAgentId: managerId,
                    dailySubsidyCap: amountCents,
                    cashFloor: rec.cashFloor,
                    commodity: rec.commodity,
                    minPrice: rec.minPrice,
                    maxPrice: rec.maxPrice,
                  },
                };
                if (!officeActionAllowed(c, action))
                  throw new ToolRefusal('public-office-parameter-step-too-large');
                return {
                  name: 'governance.act',
                  arguments: {
                    office: seat.officeId,
                    text: `调整国营${firm.name}每日财政兜底上限为 ${yuanText(amountCents)}`,
                    action: writtenAction(action),
                  },
                };
              },
            });
            out.push({
              identity: ['office-so-manager', seat.officeId, rec.enterpriseId],
              snapshot: [soRev, managerId],
              label: `以${title}身份任命国营${firm.name}新管事人（现任 ${nameOf(c, managerId)} ${managerId}；to=新管事人居民 ID，公示后生效）`,
              asks: ['to'],
              call: ({ to }) => {
                const target = (to ?? '').trim();
                if (target === '') throw new ToolRefusal('manager-resident-id-required');
                const action: PublicAction = {
                  kind: 'set-state-owned',
                  expectedRevision: soRev,
                  terms: {
                    version: 'public-state-owned-v1',
                    enterpriseId: rec.enterpriseId,
                    managerAgentId: target,
                    dailySubsidyCap: rec.dailySubsidyCap,
                    cashFloor: rec.cashFloor,
                    commodity: rec.commodity,
                    minPrice: rec.minPrice,
                    maxPrice: rec.maxPrice,
                  },
                };
                return {
                  name: 'governance.act',
                  arguments: {
                    office: seat.officeId,
                    text: `任命 ${target} 接任国营${firm.name}管事人`,
                    action: writtenAction(action),
                  },
                };
              },
            });
          }
        }

        // District utility network expansion (mayor / official commissions a contractor).
        const utilityLaw = c.manifest.townDefinition?.w3?.districts?.utilityLaw;
        const cityNetworks = readW3CityProjection(w)?.networks;
        if (seat.officeId === 'mayor' && utilityLaw !== undefined && cityNetworks !== undefined) {
          for (const net of utilityLaw.networks) {
            const key = `${net.districtId}/${net.carrier}`;
            const cap = cityNetworks[key]?.capacityPerDay;
            if (cap === undefined) continue;
            const mats = net.expansion.materials
              .map((m) => `${m.commodity}×${m.quantity}`)
              .join('、');
            out.push({
              identity: ['utility-expand', net.districtId, net.carrier],
              snapshot: [cap],
              label: `以${title}身份委托居民扩容 ${net.districtId} 的${net.carrier}网（当前 ${cap}/日，扩容 +${net.expansion.capacityAdded}/日，需材料 ${mats}，财政付 ${yuanText(net.expansion.contractPrice)}；to=承包居民 ID）`,
              asks: ['to'],
              call: ({ to }) =>
                feature('utility.expand', {
                  districtId: net.districtId,
                  carrier: net.carrier,
                  contractorId: to,
                }),
            });
          }
        }
      }

      return out;
    },
  },
};

// --- 2. Utility & Environment Provider (此地 + 组织) -------------------------------------------

export const utilityAndEnvironmentProvider: AffordanceProvider = {
  id: 'utility-and-environment',
  here: (c) => {
    const out: Affordance[] = [];
    const w = c.state.world;
    const place = placeOf(c);
    if (place === undefined) return out;

    // Waste collection (`waste.collect`) at current place — open to sanitation workers & anyone.
    const wasteLedger = wasteStockLedgerOf(w);
    const piles = wasteLedger?.stocks[place] ?? {};
    for (const [commodity, stock] of Object.entries(piles).sort(([a], [b]) =>
      a.localeCompare(b, 'zh'),
    )) {
      if (!(stock.quantity > 0)) continue;
      const isSanitation = w.agents[c.actorId]?.job === '环卫工';
      out.push({
        identity: ['waste-collect', place, commodity],
        snapshot: [Math.round(stock.quantity * 10)],
        label: `清运这里的${commodity}（当前堆了 ${Math.round(stock.quantity * 10) / 10} 份${isSanitation ? '；你是环卫工，可同时「上班做环卫工」领公岗工钱' : '；可自清，或先和店主/镇上签协议有偿清运'}；quantity=清运份数，不写全清）`,
        call: ({ quantity }) =>
          feature('waste.collect', {
            locationId: place,
            commodity,
            ...(quantity > 1 ? { quantity: Math.min(quantity, stock.quantity) } : {}),
          }),
      });
    }

    // Connecting inactive own utility meters (`utility.connect`) when at home or own shop.
    const ledger = utilityNetworkLedgerOf(w);
    if (ledger !== undefined) {
      const own = ownUtilityAccounts(c);
      const agent = w.agents[c.actorId];
      const atOwnPlace =
        agent?.residenceLocationId === place ||
        Object.values(w.enterprises).some(
          (e) => e.status === 'active' && e.ownerAgentId === c.actorId && e.placeId === place,
        );
      if (atOwnPlace) {
        for (const conn of Object.values(ledger.connections).sort((a, b) =>
          a.connectionId.localeCompare(b.connectionId, 'en'),
        )) {
          if (!own.has(conn.accountId) || conn.activeAt !== undefined) continue;
          out.push({
            identity: ['utility-connect', conn.connectionId],
            snapshot: [],
            label: `报装开通${conn.carrier}表（${conn.connectionId}，${conn.mode === 'metered' ? '按表计费' : '包月计费'}）`,
            call: () => feature('utility.connect', { connectionId: conn.connectionId }),
          });
        }
      }
    }

    return out;
  },
  apps: {
    组织: (c) => {
      const out: Affordance[] = [];
      const w = c.state.world;
      const ledger = utilityNetworkLedgerOf(w);
      if (ledger === undefined) return out;
      const owned = Object.values(w.enterprises)
        .filter(
          (e) =>
            e.status === 'active' &&
            e.ownerAgentId === c.actorId &&
            !charterSuspendsActor({
              projection: w,
              subjectId: e.enterpriseId,
              actorId: c.actorId,
            }),
        )
        .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
      for (const firm of owned) {
        for (const conn of Object.values(ledger.connections).sort((a, b) =>
          a.connectionId.localeCompare(b.connectionId, 'en'),
        )) {
          if (conn.accountId !== firm.enterpriseId || conn.activeAt !== undefined) continue;
          out.push({
            identity: ['firm-utility-connect', conn.connectionId],
            snapshot: [],
            label: `为${firm.name}报装开通${conn.carrier}表（${conn.connectionId}）`,
            call: () => feature('utility.connect', { connectionId: conn.connectionId }),
          });
        }
      }
      return out;
    },
  },
};

// --- 3. Insurance Provider (银行 App) ---------------------------------------------------------

export const insuranceProvider: AffordanceProvider = {
  id: 'insurance',
  apps: {
    银行: (c) => {
      const out: Affordance[] = [];
      const terms = c.manifest.townDefinition?.w2b?.insurance;
      if (
        terms === undefined ||
        !(c.manifest.enabledW2bFeatures ?? []).includes('outside-insurance-v1')
      )
        return out;
      const w = c.state.world;
      const now = w.clock.now;
      const book = readInsuranceFamily(c.state.w2b?.families['insurance'] ?? {});
      const balance = w.agents[c.actorId]?.balance ?? 0;
      const minAffordable = terms.fixedFee + 500;
      const deductibleYuan = (coverCents: number) =>
        Math.min(terms.defaultDeductible, Math.floor(coverCents * 0.2)) / 100;

      // Active personal injury cover?
      const hasPersonal = book.policies.some(
        (p) => p.subjectId === c.actorId && p.termStart <= now && now < p.termEnd,
      );
      if (!hasPersonal && balance >= minAffordable) {
        out.push({
          identity: ['insurance-buy-personal'],
          snapshot: [terms.defaultDeductible],
          label: `买一份个人工伤/意外险（30 天，免赔不超过 ${yuanText(terms.defaultDeductible)}，固定手续费 ${yuanText(terms.fixedFee)}；amount=保额元，如 1000 元）`,
          needs: 'amount',
          call: ({ amountCents }) =>
            feature('insurance.buy', {
              subjectId: c.actorId,
              hazardKind: 'work-injury',
              replacementValue: amountCents / 100,
              deductible: deductibleYuan(amountCents),
              termDays: 30,
            }),
        });
      }

      // Active fire/property cover for owned buildings / properties.
      const ownProperties = Object.values(propertyRegistryOf(w).records)
        .filter((r) => r.holderId === c.actorId)
        .sort((a, b) => a.propertyId.localeCompare(b.propertyId, 'en'));
      if (balance >= minAffordable) {
        for (const prop of ownProperties.slice(0, 3)) {
          const subjectId = prop.propertyId;
          const hasCover = book.policies.some(
            (p) => p.subjectId === subjectId && p.termStart <= now && now < p.termEnd,
          );
          if (hasCover) continue;
          out.push({
            identity: ['insurance-buy-property', subjectId],
            snapshot: [terms.defaultDeductible],
            label: `为房产 ${subjectId} 买一份火险（30 天，免赔不超过 ${yuanText(terms.defaultDeductible)}；amount=保额元）`,
            needs: 'amount',
            call: ({ amountCents }) =>
              feature('insurance.buy', {
                subjectId,
                hazardKind: 'fire',
                replacementValue: amountCents / 100,
                deductible: deductibleYuan(amountCents),
                termDays: 30,
              }),
          });
        }
      }

      // Claimable losses on any active policy covering self or own properties/firms.
      const ownSubjects = new Set<string>([
        c.actorId,
        ...ownProperties.map((p) => p.propertyId),
        ...Object.values(w.enterprises)
          .filter((e) => e.ownerAgentId === c.actorId)
          .map((e) => e.enterpriseId),
      ]);
      const claimedLossIds = new Set<string>();
      for (const claim of book.claims)
        for (const lossId of claim.lossFactIds) claimedLossIds.add(lossId);

      for (const policy of book.policies) {
        if (!ownSubjects.has(policy.subjectId)) continue;
        for (const loss of Object.values(book.lossFacts).sort((a, b) => a.at - b.at)) {
          if (loss.subjectId !== policy.subjectId) continue;
          if (claimedLossIds.has(loss.lossId)) continue;
          if (loss.at < policy.termStart || loss.at >= policy.termEnd) continue;
          if (
            loss.replacementValue <= policy.deductible ||
            loss.replacementValue > policy.replacementValue
          )
            continue;
          const expectedPayout = Math.min(
            loss.replacementValue - policy.deductible,
            policy.coverageLimit,
            policy.replacementValue,
          );
          if (!(expectedPayout > 0)) continue;
          out.push({
            identity: ['insurance-claim', policy.policyId, loss.lossId],
            snapshot: [loss.replacementValue],
            label: `申请保险理赔（保单 ${policy.policyId}，事故 ${loss.lossId}，定损 ${yuanText(loss.replacementValue)}，免赔 ${yuanText(policy.deductible)}，预计赔付 ${yuanText(expectedPayout)}）`,
            call: () =>
              feature('insurance.claim', {
                policyId: policy.policyId,
                lossFactIds: [loss.lossId],
                claimedAmount: loss.replacementValue / 100,
              }),
          });
        }
      }

      return out;
    },
  },
};

// --- 4. Status Lines for Menus (`look` -> `now`) ----------------------------------------------

export function govLines(c: AffordanceContext): string[] {
  const w = c.state.world;
  const authority = w.publicGovernance?.authority;
  if (authority === undefined) return [];
  const day = c.policies.calendar?.dayLengthMs ?? 86_400_000;
  const lines: string[] = [];
  const treasury = Math.round(w.treasury ?? 0);
  const budgets = Object.entries(w.publicBudget?.serviceBalances ?? {})
    .filter(([, bal]) => bal > 0)
    .map(([k, bal]) => `${k} ${yuanText(Math.round(bal))}`);
  lines.push(
    `镇财政余额 ${yuanText(treasury)}${budgets.length === 0 ? '' : `；公共预算子账户：${budgets.join('、')}`}。`,
  );
  const tax = w.governance?.tax ?? c.policies.tax;
  if (tax !== undefined) {
    lines.push(
      `现行税率：交易税 ${Math.round(tax.tradeTaxRate * 100)}%，分红税 ${Math.round((tax.dividendTaxRate ?? 0) * 100)}%（关店剩余现金同征分红税）。`,
    );
  }
  if (w.publicBank !== undefined) {
    const depAnnual = (w.publicBank.terms.depositDailyInterestRate * 365 * 100).toFixed(2);
    const loanAnnual = (w.publicBank.terms.loanDailyInterestRate * 365 * 100).toFixed(2);
    const rrPct = Math.round(w.publicBank.terms.reserveRatio * 100);
    lines.push(`镇银行利率：存款年息 ${depAnnual}%，贷款年息 ${loanAnnual}%，准备金率 ${rrPct}%。`);
  }
  const def = c.manifest.townDefinition;
  if (def?.w1?.sectorTax !== undefined && def?.w2?.sectorTax !== undefined) {
    const v2 = sectorTaxScheduleV2Of(w, def.w2.sectorTax);
    const taxed = v2.items
      .filter((i) => i.rate > 0)
      .slice(0, 4)
      .map((i) => `${i.industryTag} ${(i.rate * 100).toFixed(1)}%(免征${yuanText(i.threshold)})`);
    const subs = v2.items
      .filter((i) => i.rate < 0)
      .map(
        (i) =>
          `${i.industryTag} 补贴 ${(-i.rate * 100).toFixed(1)}%(出${i.budgetAccountId ?? '预算'})`,
      );
    lines.push(`行业税与补贴（按月结）：${[...taxed, ...subs].join('；')}。`);
  }
  const relief = w.publicRelief?.current.terms;
  const subsidy = w.governance?.subsidy ?? c.policies.safetyNetSubsidy;
  const reliefText =
    relief !== undefined && publicReliefOn(relief)
      ? `饥饿救济已开启（${relief.axis}<${relief.below} 每天发 ${yuanText(relief.amount)}）`
      : '饥饿救济未开启';
  const subsidyText =
    subsidy !== undefined && subsidy.maxSubsidy > 0
      ? `低保已开启（流动资产低于 ${yuanText(subsidy.minimumBalance)} 最高补 ${yuanText(subsidy.maxSubsidy)}，核查银行存款）`
      : '低保未开启';
  lines.push(`公共救济：${reliefText}；${subsidyText}。`);
  const stateOwnedLines = readStateOwnedState(w);
  if (stateOwnedLines !== undefined) {
    const items = Object.values(stateOwnedLines.enterprises)
      .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))
      .map((rec) => {
        const firm = w.enterprises[rec.enterpriseId];
        const title = firm?.name ?? rec.enterpriseId;
        const mgr =
          firm === undefined
            ? '空缺'
            : w.agents[firm.ownerAgentId] === undefined
              ? `空缺（原 ${firm.ownerAgentId} 已离镇/去世）`
              : `${nameOf(c, firm.ownerAgentId)}（${firm.ownerAgentId}）`;
        const shortfall =
          rec.unpaidSubsidyCents > 0 ? `，财政欠补 ${yuanText(rec.unpaidSubsidyCents)}` : '';
        return `${title}：管事人 ${mgr}，现金 ${yuanText(Math.round(firm?.balance ?? 0))}，${rec.commodity}限价 ${yuanText(rec.minPrice)}～${yuanText(rec.maxPrice)}，日兜底上限 ${yuanText(rec.dailySubsidyCap)}（底线 ${yuanText(rec.cashFloor)}，累补 ${yuanText(rec.cumulativeSubsidyCents)}${shortfall}）`;
      });
    if (items.length > 0) lines.push(`国营公用事业（归镇所有，不可注销）：${items.join('；')}。`);
  }
  const offices = authority.offices;
  if (offices !== undefined) {
    const seated = offices.offices.map((o) => {
      const h = offices.seats[o.id]?.holder?.residentId;
      return `${o.title}：${h === undefined ? '空缺' : `${nameOf(c, h)}（${h}）`}`;
    });
    lines.push(`公职：${seated.join('；')}。`);
    for (const act of Object.values(offices.acts)) {
      if (act.status !== 'pending-notice') continue;
      lines.push(
        `公示中的公职决定（${act.id}）：${actLabel(act.action)}，${timeText(act.effectiveAt ?? w.clock.now, day)} 生效（居民可发起提案推翻）。`,
      );
    }
  }
  if (c.state.agreements !== undefined) {
    const court = courtFactsFor(c.state, c.manifest, c.actorId);
    if (court !== undefined) {
      if (court.canRule.length > 0)
        lines.push(
          `待你裁决 ${court.canRule.length} 件：${court.canRule
            .slice(0, 4)
            .map((item) => `${item.ref}（${item.filer}诉${item.respondent}，${item.subject}）`)
            .join(
              '；',
            )}。用 appeal {"action":"rule","ref":"${court.canRule[0]!.ref}","text":"理由","remedies":[…]}；下面政务菜单里点案件可看案卷。`,
        );
      if (court.waitingAnswer.length > 0)
        lines.push(
          `等你答辩 ${court.waitingAnswer.length} 件：${court.waitingAnswer
            .slice(0, 4)
            .map((item) => item.ref)
            .join(
              '、',
            )}；用 appeal {"action":"answer","ref":"${court.waitingAnswer[0]!.ref}","text":"答辩"}，或点下面政务菜单里的案件。`,
        );
      if (court.fileOptions.length > 0)
        lines.push(
          `可起诉（别人欠你，已违约或到期未还）：${court.fileOptions
            .slice(0, 3)
            .map(
              (o) =>
                `${o.debtor}欠你${o.what}（义务 ${o.ref}，${o.status === 'defaulted' ? '已违约' : '已到期'}）`,
            )
            .join(
              '；',
            )}。用 appeal {"action":"file","ref":"${court.fileOptions[0]!.ref}","text":"发生了什么、要法官怎么判"}，或点下面政务菜单里的起诉项。`,
        );
    }
  }
  return lines;
}

export function utilityLines(c: AffordanceContext, scope: 'here' | 'firm'): string[] {
  const w = c.state.world;
  const ledger = utilityNetworkLedgerOf(w);
  if (ledger === undefined) return [];
  const own = ownUtilityAccounts(c);
  const ownedFirms = new Set(
    Object.values(w.enterprises)
      .filter((e) => e.status === 'active' && e.ownerAgentId === c.actorId)
      .map((e) => e.enterpriseId),
  );
  const place = placeOf(c);
  const agent = w.agents[c.actorId];
  const atHome = place !== undefined && place === agent?.residenceLocationId;
  const firmAtPlace = Object.values(w.enterprises).find(
    (e) => e.status === 'active' && e.ownerAgentId === c.actorId && e.placeId === place,
  );
  if (scope === 'here' && !atHome && firmAtPlace === undefined) return [];

  const targetAccounts =
    scope === 'firm'
      ? ownedFirms
      : new Set(
          [...own].filter((acc) =>
            firmAtPlace !== undefined ? acc === firmAtPlace.enterpriseId : !ownedFirms.has(acc),
          ),
        );
  const lines: string[] = [];
  const connections = Object.values(ledger.connections)
    .filter((conn) => targetAccounts.has(conn.accountId))
    .sort((a, b) => a.connectionId.localeCompare(b.connectionId, 'en'));
  for (const conn of connections) {
    const meter = conn.meterId === undefined ? undefined : ledger.meters[conn.meterId];
    const lastBill = [...ledger.bills].filter((b) => b.connectionId === conn.connectionId).at(-1);
    const limit = ownedFirms.has(conn.accountId)
      ? enterpriseUtilityLimit(w, conn.accountId, w.clock.now)
      : undefined;
    const status = conn.activeAt === undefined ? '未开通' : '已接通';
    const meterText =
      meter === undefined
        ? conn.mode === 'flat-rate'
          ? '包月'
          : ''
        : `表数 ${meter.lastReading}（已结至 ${meter.lastBilledReading ?? 0}）`;
    const billText =
      lastBill === undefined
        ? '尚无账单'
        : `上期账单 ${yuanText(Math.round(lastBill.amount))}${lastBill.quantity > 0 ? `（用量 ${lastBill.quantity}）` : ''}`;
    const rationText =
      limit === undefined
        ? ''
        : limit.blocked
          ? `；【停${limit.carrier}限产中】`
          : `；【限产上限 ${limit.maxUnits} 份】`;
    const supplier = stateOwnedSupplierForCarrier(w, conn.carrier);
    const supplierText =
      supplier === undefined ? '' : `，由 ${supplier.enterprise.name} 供${conn.carrier}`;
    // Quiet active meters with no reading and no bill take only one short line; the wake's menu
    // otherwise spent a large share of its small budget on "尚无账单" lines and cut the actions.
    const quiet =
      conn.activeAt !== undefined &&
      lastBill === undefined &&
      limit === undefined &&
      (meter === undefined || (meter.lastReading === 0 && (meter.lastBilledReading ?? 0) === 0));
    lines.push(
      quiet
        ? `水电表 ${conn.connectionId}（${conn.carrier}，已接通）：尚无账单。`
        : `水电表 ${conn.connectionId}（${conn.carrier}，${status}，${meterText}${supplierText}）：${billText}${rationText}。`,
    );
  }
  // Unpaid utility obligations for this resident or their household.
  const ownConnIds = new Set(connections.map((conn) => conn.connectionId));
  const unpaidUtility = (c.state.agreements?.openObligations ?? [])
    .map((id) => c.state.agreements!.obligations[id]!)
    .filter(
      (o) =>
        o.source.kind === 'utility' &&
        o.content.kind === 'money' &&
        (o.debtorId === c.actorId || ownConnIds.has(o.source.id)),
    );
  for (const ob of unpaidUtility) {
    if (ob.content.kind !== 'money') continue;
    const entId = parseEnterprisePartyId(ob.creditorId);
    const creditor = entId !== undefined ? (w.enterprises[entId]?.name ?? entId) : '镇公共账户';
    const payHint =
      ob.debtorId === c.actorId
        ? ob.status === 'defaulted'
          ? '已逾期，影响心情，可用 respond pay 结清'
          : '待缴，可用 respond pay 结清'
        : `挂在 ${nameOf(c, ob.debtorId)} 名下`;
    lines.push(
      `欠交${creditor}水电费（${ob.id}）：${yuanText(ob.content.amountCents)}（${payHint}；不会自动断供，处置由镇上公职/规则定）。`,
    );
  }
  return lines;
}

export function environmentLines(c: AffordanceContext): string[] {
  const w = c.state.world;
  const place = placeOf(c);
  if (place === undefined) return [];
  const lines: string[] = [];
  const waste = wasteStockLedgerOf(w)?.stocks[place];
  if (waste !== undefined) {
    const total = Object.values(waste).reduce((sum, entry) => sum + entry.quantity, 0);
    if (total > 0)
      lines.push(`此地垃圾堆积：共 ${Math.round(total * 10) / 10} 份（不清理会产生污染伤健康）。`);
  }
  const fields = environmentFieldLedgerOf(w);
  if (fields !== undefined) {
    const pol = fields.entries[`${place}\u0000pollution`]?.reading ?? 0;
    const pile = fields.entries[`${place}\u0000waste-pile`]?.reading ?? 0;
    if (pol > 0.2 || pile > 0.15) {
      lines.push(
        `此地环境读数：污染 ${pol.toFixed(1)}，垃圾堆场 ${pile.toFixed(1)}（超过安全线在此久留会扣健康）。`,
      );
    }
  }
  return lines;
}

export function insuranceLines(c: AffordanceContext): string[] {
  const w = c.state.world;
  const day = c.policies.calendar?.dayLengthMs ?? 86_400_000;
  const book = readInsuranceFamily(c.state.w2b?.families['insurance'] ?? {});
  const ownSubjects = new Set<string>([
    c.actorId,
    ...Object.values(propertyRegistryOf(w).records)
      .filter((r) => r.holderId === c.actorId)
      .map((r) => r.propertyId),
    ...Object.values(w.enterprises)
      .filter((e) => e.ownerAgentId === c.actorId)
      .map((e) => e.enterpriseId),
  ]);
  const lines: string[] = [];
  for (const policy of book.policies) {
    if (!ownSubjects.has(policy.subjectId) || policy.termEnd <= w.clock.now) continue;
    lines.push(
      `有效保单 ${policy.policyId}（标的 ${policy.subjectId}，保额 ${yuanText(policy.coverageLimit)}，免赔 ${yuanText(policy.deductible)}，至 ${timeText(policy.termEnd, day)}）。`,
    );
  }
  return lines;
}

/** Shared helper for providers.ts to check whether a firm is blocked by a utility outage. */
export function firmUtilityOutage(w: WorldProjection, enterpriseId: string): string | undefined {
  const limit = enterpriseUtilityLimit(w, enterpriseId, w.clock.now);
  return limit?.blocked === true ? limit.carrier : undefined;
}
