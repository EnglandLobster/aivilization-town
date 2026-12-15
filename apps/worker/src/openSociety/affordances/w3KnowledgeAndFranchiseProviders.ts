/**
 * Generation-2 affordance providers for product-definition trials, product registry/labels,
 * knowledge transfer, patents & live infringement suits, custom venues and franchise formats.
 * The old research/invention/composite menu paths were removed in S2 and replaced by the
 * "try one of these now" trial suggestions and content-addressed product definitions.
 */
import {
  charterSuspendsActor,
  commerceFreedomStateOf,
  formatsOf,
  franchiseOutletTakings,
  franchiseSignsOf,
  infringingRuns,
  industryStateOf,
  patentsOf,
  registryStateOf,
  w3PropertyStateOf,
} from '@aivilization/world';
import { suggestTrials, type TrialSuggestion } from '@aivilization/industry';
import { industryOwnerContexts } from '../industry/query';
import { yuanText } from '../units/humanUnits';
import {
  nameOf,
  type Affordance,
  type AffordanceContext,
  type AffordanceProvider,
} from './affordances';

const DAY_MS = 86_400_000;

const hasW2b = (c: AffordanceContext, key: string): boolean =>
  ((c.manifest.enabledW2bFeatures ?? []) as readonly string[]).includes(key);

const hasW3 = (c: AffordanceContext, key: string): boolean =>
  ((c.manifest.enabledW3Features ?? []) as readonly string[]).includes(key);

const hasIndustry = (c: AffordanceContext, key: string): boolean =>
  ((c.manifest.enabledIndustryFeatures ?? []) as readonly string[]).includes(key);

const feature = (operation: string, payload: Readonly<Record<string, unknown>>) => ({
  name: 'feature.invoke',
  arguments: { operation, payload: JSON.stringify(payload) },
});

const DIMENSION_LABEL: Readonly<Record<string, string>> = {
  mass: '分量',
  energy: '热能',
  nutrition: '营养',
  warmth: '保暖',
  strength: '结实',
  durability: '耐用',
  purity: '纯净',
  utility: '好用',
};

const FAMILY_LABEL: Readonly<Record<string, string>> = {
  mix: '混合',
  heat: '加热',
  cut: '切割',
  assemble: '组装',
  refine: '提炼',
  grow: '种养',
  extract: '采集',
};

function suggestionLabel(suggestion: TrialSuggestion): string {
  const useText = suggestion.inputs
    .flatMap((input) => input.batches.map((batch) => `${batch.definitionId}×${batch.quantity}`))
    .join('+');
  const profileText = suggestion.predictedProfile
    .filter((range) => range.max > 1e-6)
    .sort((left, right) => right.max - left.max)
    .slice(0, 3)
    .map(
      (range) =>
        `${DIMENSION_LABEL[range.dimensionId] ?? range.dimensionId} ${range.min.toFixed(2)}~${range.max.toFixed(2)}`,
    )
    .join('、');
  const hours = suggestion.estimatedWorkMs / 3_600_000;
  const workText =
    hours < 1 ? `约 ${Math.max(1, Math.round(hours * 60))} 分钟` : `约 ${hours.toFixed(1)} 小时`;
  const demand = suggestion.demandCallBrief === undefined ? '' : `；${suggestion.demandCallBrief}`;
  return `试做：用 ${useText}（${FAMILY_LABEL[suggestion.family] ?? suggestion.family}）→ 预计 ${profileText || '新品'}，${workText}，料钱约 ${yuanText(suggestion.estimatedMaterialCostCents)}${demand}；text 写个名字就开做`;
}

/**
 * Product-registry facts for trials whose physics is already registered by someone else: the menu
 * no longer offers a doomed duplicate action, but the resident still sees who registered it and
 * under what label.
 */
export function registeredProductTrialLines(c: AffordanceContext): string[] {
  if (!hasIndustry(c, 'product-registry-v1')) return [];
  const industry = industryStateOf(c.state.world);
  return Object.values(industry.trials)
    .filter(
      (trial) =>
        trial.actorId === c.actorId &&
        trial.registeredDefinitionId === undefined &&
        (trial.evaluation.outcome ?? 'success') !== 'failed' &&
        trial.evaluation.output.quantity > 0 &&
        industry.products.definitions[trial.definitionId] !== undefined,
    )
    .sort((left, right) => left.trialId.localeCompare(right.trialId, 'en'))
    .map((trial) => {
      const record = industry.products.definitions[trial.definitionId]!;
      return `你的试做「${trial.displayName}」配方已由 ${nameOf(c, record.registrantId)} 登记为产品定义「${record.displayName}」（同一配方不能重复登记）。`;
    });
}

export const w3KnowledgeAndFranchiseProvider: AffordanceProvider = {
  id: 'w3-knowledge-franchise',
  apps: {
    组织: (c) => {
      const w = c.state.world;
      const agent = w.agents[c.actorId];
      if (agent === undefined) return [];
      const now = w.clock.now;
      const def = c.manifest.townDefinition;
      const out: Affordance[] = [];
      const industry = industryStateOf(w);
      const ownedEnterprises = Object.values(w.enterprises)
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

      // --- 1. "Try one of these now" suggestions (review point 2) ---
      if (hasIndustry(c, 'transformation-laws-v1') && def?.industry !== undefined) {
        const suggestions: TrialSuggestion[] = [];
        const seen = new Set<string>();
        for (const owner of industryOwnerContexts({
          state: c.state,
          manifest: c.manifest,
          definition: def,
          actorId: c.actorId,
        })) {
          for (const suggestion of suggestTrials(owner.query)) {
            if (seen.has(suggestion.suggestionId)) continue;
            seen.add(suggestion.suggestionId);
            suggestions.push(suggestion);
            if (suggestions.length >= 4) break;
          }
          if (suggestions.length >= 4) break;
        }
        for (const suggestion of suggestions) {
          out.push({
            identity: ['industry-trial', suggestion.suggestionId],
            snapshot: [
              suggestion.methodId,
              suggestion.estimatedWorkMs,
              suggestion.estimatedMaterialCostCents,
              suggestion.demandCallId ?? '',
            ],
            label: suggestionLabel(suggestion),
            asks: ['text'],
            call: ({ text }) =>
              feature('industry.trial', {
                suggestionId: suggestion.suggestionId,
                displayName: text ?? suggestion.title,
              }),
          });
        }
      }

      // --- 2. Register a successful trial as a product definition ---
      if (hasIndustry(c, 'product-registry-v1')) {
        const seedIds = new Set(
          c.policies.useSpace?.terms.points.map((point) => point.definitionId) ??
            c.manifest.townDefinition?.industry?.useSpace?.points.map(
              (point) => point.definitionId,
            ) ??
            [],
        );
        const definitions = industry.products.definitions;
        const registrable = Object.values(industry.trials)
          .filter(
            (trial) =>
              trial.actorId === c.actorId &&
              trial.registeredDefinitionId === undefined &&
              (trial.evaluation.outcome ?? 'success') !== 'failed' &&
              trial.evaluation.output.quantity > 0 &&
              definitions[trial.definitionId] === undefined &&
              trial.lineage.parentDefinitionIds.every(
                (parentId) => seedIds.has(parentId) || definitions[parentId] !== undefined,
              ),
          )
          .sort((left, right) => left.trialId.localeCompare(right.trialId, 'en'));
        for (const trial of registrable.slice(0, 3)) {
          out.push({
            identity: ['industry-register', trial.trialId],
            snapshot: [trial.definitionId],
            label: `登记试做成果「${trial.displayName}」为产品定义（${trial.methodId}，名字只是标签；内容寻址 ${trial.definitionId.slice(0, 12)}…）：直接做即可`,
            call: () => feature('industry.register', { trialId: trial.trialId }),
          });
        }
      }

      // --- 3. Knowledge Transfer (`knowledge-transfer-v1`) over inventions and product definitions ---
      // Generation-2 towns with unified service orders teach/list product definitions through
      // `service-orders-v1` (class or copy); the old teach/licence menu stays for generation 1.
      const registry = registryStateOf(w)?.registry;
      if (
        !hasIndustry(c, 'service-orders-v1') &&
        hasW2b(c, 'knowledge-transfer-v1') &&
        def?.w2b?.knowledgeTransfer !== undefined
      ) {
        const heldLegacy = Object.values(registry?.records ?? {})
          .filter(
            (r) =>
              r.registrantId === c.actorId ||
              registry?.holdings[`${c.actorId}/${r.artifactId}`] !== undefined,
          )
          .sort((a, b) => a.artifactId.localeCompare(b.artifactId, 'en'))
          .slice(0, 2)
          .map((record) => ({
            artifactId: record.artifactId,
            label: `传授发明工艺 ${record.artifactId}（${record.spec.lawId}）：to=受教者 ID，amount=学费（元）；对方答应即传授`,
            snapshot: record.spec.lawId,
          }));
        const heldProducts = Object.values(industry.products.definitions)
          .filter(
            (record) =>
              record.registrantId === c.actorId ||
              industry.products.holdings[`${c.actorId}/${record.definitionId}`] !== undefined,
          )
          .sort((a, b) => a.definitionId.localeCompare(b.definitionId, 'en'))
          .slice(0, 3)
          .map((record) => ({
            artifactId: record.definitionId,
            label: `传授产品工艺「${record.displayName}」（${record.definition.method.methodId}，${record.definitionId.slice(0, 12)}…）：to=受教者 ID，amount=学费（元）；对方答应即传授`,
            snapshot: record.displayName,
          }));
        for (const held of [...heldProducts, ...heldLegacy].slice(0, 4)) {
          out.push({
            identity: ['w3-knowledge-teach', held.artifactId],
            snapshot: [held.snapshot],
            label: held.label,
            needs: 'amount',
            asks: ['to'],
            call: ({ amountCents, to }) =>
              feature('knowledge.teach', {
                artifactId: held.artifactId,
                counterpartyId: to ?? '',
                fee: amountCents / 100,
              }),
          });
        }
      }

      // --- 3b. Patents & Live Infringement Suits (`patents-v1` + `infringingRuns`) ---
      const patentTerms = def?.w3?.patents;
      const patentLedger = patentsOf(w);
      if (hasW3(c, 'patents-v1') && patentTerms !== undefined) {
        const maxDays = Math.max(1, Math.floor(patentTerms.maximumTermMs / DAY_MS));
        const defaultDays = Math.min(60, maxDays);
        const ownProducts = Object.values(industry.products.definitions)
          .filter(
            (record) =>
              record.registrantId === c.actorId &&
              patentLedger.byArtifact[record.definitionId] === undefined,
          )
          .sort((a, b) => a.definitionId.localeCompare(b.definitionId, 'en'));
        for (const record of ownProducts) {
          if (agent.balance < patentTerms.filingFee) continue;
          out.push({
            identity: ['w3-patent-file', record.definitionId],
            snapshot: [patentTerms.filingFee, record.displayName],
            label: `为产品定义「${record.displayName}」申请专利（${record.definition.method.methodId}，申请费 ${yuanText(patentTerms.filingFee)}）：quantity=保护天数（默认 ${defaultDays} 天，上限 ${maxDays} 天）`,
            call: ({ quantity }) =>
              feature('patent.file', {
                artifactId: record.definitionId,
                termDays: quantity > 1 ? Math.min(maxDays, Math.floor(quantity)) : defaultDays,
              }),
          });
        }

        const allRuns = Object.values(w3PropertyStateOf(w).production?.runs ?? {});
        const runProducers = [...new Set(allRuns.map((r) => r.producerId))].sort((a, b) =>
          a.localeCompare(b, 'en'),
        );
        const existingCases = Object.values(c.state.agreements?.cases ?? {});

        for (const pat of Object.values(patentLedger.patents)
          .filter(
            (p) =>
              p.grant.holderId === c.actorId && p.status === 'granted' && now < p.grant.expiresAt,
          )
          .sort((a, b) => a.grant.patentId.localeCompare(b.grant.patentId, 'en'))) {
          const remainingDays = Math.max(1, Math.floor((pat.grant.expiresAt - now) / DAY_MS));
          const defaultLicDays = Math.min(30, remainingDays);
          out.push({
            identity: ['w3-patent-license', pat.grant.patentId],
            snapshot: [remainingDays],
            label: `授予专利 ${pat.grant.patentId} 按件实施许可：to=被许可人 ID，amount=每件许可费（元），quantity=许可天数（默认 ${defaultLicDays} 天）；对方答应即生效`,
            needs: 'amount',
            asks: ['to'],
            call: ({ amountCents, to, quantity }) =>
              feature('patent.license', {
                patentId: pat.grant.patentId,
                counterpartyId: to ?? '',
                termDays:
                  quantity > 1 ? Math.min(remainingDays, Math.floor(quantity)) : defaultLicDays,
                feeKind: 'per-unit',
                fee: amountCents / 100,
              }),
          });

          for (const defendantId of runProducers) {
            if (defendantId === c.actorId) continue;
            const infringements = infringingRuns(w, pat.grant.patentId, defendantId);
            if (infringements.length === 0) continue;
            const citeIds = infringements.map((r) => r.factId);
            const alreadyFiled = existingCases.some(
              (cs) =>
                cs.filerId === c.actorId &&
                cs.subject.kind === 'wrong' &&
                cs.subject.respondentId === defendantId &&
                citeIds.every((id) => cs.subject.kind === 'wrong' && cs.subject.refs.includes(id)),
            );
            if (alreadyFiled) continue;
            const totalVal = infringements.reduce((s, r) => s + r.amount, 0);
            out.push({
              identity: ['w3-patent-sue', pat.grant.patentId, defendantId],
              snapshot: [infringements.length, totalVal],
              label: `起诉专利侵权（专利 ${pat.grant.patentId}）：${nameOf(c, defendantId)} 未经许可生产 ${infringements.length} 次（涉及货值 ${yuanText(totalVal)}，凭证 ${citeIds[0]}）`,
              call: () => ({
                name: 'cases.file',
                arguments: {
                  against: defendantId,
                  cite: citeIds,
                  claim: `专利 ${pat.grant.patentId} 侵权：未经许可生产 ${infringements.length} 次，涉及货值 ${yuanText(totalVal)}`,
                },
              }),
            });
          }
        }
      }

      // --- 4. Custom Venues (`custom-venue-v1`) ---
      const commerce = commerceFreedomStateOf(w);
      const leases = c.state.w1?.leases;
      if (
        hasW2b(c, 'custom-venue-v1') &&
        def?.w2b?.commerce?.customVenue !== undefined &&
        leases !== undefined
      ) {
        const openedPremises = new Set(
          Object.values(commerce?.venues.venues ?? {})
            .filter((v) => v.active)
            .map((v) => v.premisesId),
        );
        const heldParcels = Object.entries(leases.currentLeaseByParcel)
          .filter(([parcelId, leaseId]) => {
            if (openedPremises.has(parcelId)) return false;
            const lessee = leases.leases[leaseId]?.lesseeId;
            if (lessee === undefined) return false;
            if (lessee === c.actorId) return true;
            const ent = w.enterprises[lessee];
            return (
              ent !== undefined &&
              ent.status === 'active' &&
              ent.ownerAgentId === c.actorId &&
              !charterSuspendsActor({
                projection: w,
                subjectId: ent.enterpriseId,
                actorId: c.actorId,
              })
            );
          })
          .map(([parcelId]) => parcelId)
          .sort((a, b) => a.localeCompare(b, 'en'));

        for (const parcelId of heldParcels.slice(0, 3)) {
          out.push({
            identity: ['w3-venue-open', parcelId],
            snapshot: [parcelId],
            label: `在承租地块 ${parcelId} 开设特色收费场所：amount=单次入场价（元），text=场所服务名称`,
            needs: 'amount',
            asks: ['text'],
            call: ({ amountCents, text }) =>
              feature('venue.open', {
                premisesId: parcelId,
                serviceLabel: text ?? '特色工坊',
                unitPrice: amountCents / 100,
              }),
          });
        }
      }

      // --- 5. Formats & Franchise (`franchise-v1`) ---
      const franchiseTerms = def?.w3?.franchise;
      const formats = formatsOf(w);
      const signs = franchiseSignsOf(w);
      if (hasW3(c, 'franchise-v1') && franchiseTerms !== undefined) {
        const myVenues = Object.values(commerce?.venues.venues ?? {})
          .filter((v) => v.active && v.ownerId === c.actorId)
          .sort((a, b) => a.venueId.localeCompare(b.venueId, 'en'));

        if (ownedEnterprises.length > 0 || myVenues.length > 0) {
          out.push({
            identity: ['w3-format-register'],
            snapshot: [Object.keys(formats.templates).length],
            label: `注册连锁加盟业态模板：amount=标准单次服务价（元），text=业态名称`,
            needs: 'amount',
            asks: ['text'],
            call: ({ amountCents, text }) => {
              const name = text ?? '特色连锁店';
              return feature('format.register', {
                name,
                venueFormat: name,
                priceTable: [{ itemId: 'session', price: amountCents / 100 }],
              });
            },
          });
        }

        const maxTermDays = Math.max(1, Math.floor(franchiseTerms.maximumTermMs / DAY_MS));
        const defaultTermDays = Math.min(30, maxTermDays);
        for (const tpl of Object.values(formats.templates)
          .filter((t) => t.registrantId === c.actorId)
          .sort((a, b) => a.templateId.localeCompare(b.templateId, 'en'))) {
          out.push({
            identity: ['w3-franchise-agree', tpl.templateId],
            snapshot: [tpl.name],
            label: `邀请加盟业态「${tpl.name}」（${tpl.templateId}）：to=加盟商 ID，amount=加盟费（元），quantity=期限天数（默认 ${defaultTermDays} 天），text=抽成基点（默认 500 即 5%）；对方答应即签约付款`,
            needs: 'amount',
            asks: ['to'],
            call: ({ amountCents, to, quantity, text }) => {
              const parsedBps = text === undefined ? 500 : Number(text.trim());
              const royaltyBps =
                Number.isSafeInteger(parsedBps) &&
                parsedBps >= 0 &&
                parsedBps <= franchiseTerms.maximumRoyaltyBps
                  ? parsedBps
                  : Math.min(500, franchiseTerms.maximumRoyaltyBps);
              const termDays =
                quantity > 1 ? Math.min(maxTermDays, Math.floor(quantity)) : defaultTermDays;
              return feature('franchise.agree', {
                templateId: tpl.templateId,
                counterpartyId: to ?? '',
                franchiseFee: amountCents / 100,
                royaltyBps,
                termDays,
              });
            },
          });
        }

        for (const ag of Object.values(formats.agreements).sort((a, b) =>
          a.agreementId.localeCompare(b.agreementId, 'en'),
        )) {
          if (ag.franchiseeId === c.actorId && now >= ag.startsAt && now < ag.endsAt) {
            const signedOutlets = new Set(
              Object.values(signs.signs)
                .filter((s) => s.agreementId === ag.agreementId && s.withdrawnAt === undefined)
                .map((s) => s.outletId),
            );
            for (const venue of myVenues) {
              if (signedOutlets.has(venue.venueId)) continue;
              out.push({
                identity: ['w3-franchise-sign', ag.agreementId, venue.venueId],
                snapshot: [venue.serviceLabel],
                label: `在自营场所「${venue.serviceLabel}」（${venue.venueId}）悬挂加盟招牌（协议 ${ag.agreementId}）`,
                call: () =>
                  feature('franchise.sign', {
                    agreementId: ag.agreementId,
                    outletId: venue.venueId,
                  }),
              });
            }
          }

          if (ag.franchiseeId === c.actorId || ag.franchisorId === c.actorId) {
            const takings = franchiseOutletTakings(w, ag, now);
            const newSales = Math.round(takings - ag.salesReported);
            const due = newSales > 0 ? Math.round((newSales * ag.royaltyBps) / 10_000) : 0;
            const franchiseeBal = w.agents[ag.franchiseeId]?.balance ?? 0;
            if (due > 0 && franchiseeBal >= due) {
              out.push({
                identity: ['w3-franchise-royalty', ag.agreementId],
                snapshot: [due],
                label: `结算加盟特许权使用费（协议 ${ag.agreementId}，累计营收 ${yuanText(takings)}，应付 ${yuanText(due)}）`,
                call: () => feature('franchise.royalty', { agreementId: ag.agreementId }),
              });
            }
          }
        }
      }

      return out;
    },

    市集: (c) => {
      const w = c.state.world;
      const agent = w.agents[c.actorId];
      if (agent === undefined) return [];
      const now = w.clock.now;
      const out: Affordance[] = [];

      // --- 1. Custom Venue Booking (`custom-venue-v1`) ---
      if (hasW2b(c, 'custom-venue-v1')) {
        const commerce = commerceFreedomStateOf(w);
        const stayMs = 60 * 60_000;
        for (const venue of Object.values(commerce?.venues.venues ?? {})
          .filter((v) => v.active && v.ownerId !== c.actorId)
          .sort((a, b) => a.venueId.localeCompare(b.venueId, 'en'))) {
          const payee = commerce!.venuePayees[venue.venueId];
          if (payee?.kind === 'agent' && payee.id === c.actorId) continue;
          if (agent.balance < venue.unitPrice) continue;
          const taken = new Set(
            (commerce!.venues.bookings[venue.venueId] ?? [])
              .filter((b) => b.slotStart < now + stayMs && now < b.slotStart + b.stayMs)
              .map((b) => b.seat),
          );
          if (taken.size >= venue.capacity) continue;
          out.push({
            identity: ['w3-venue-book', venue.venueId],
            snapshot: [venue.unitPrice, taken.size],
            unitPriceCents: venue.unitPrice,
            label: `预约场所「${venue.serviceLabel}」（${yuanText(venue.unitPrice)}，60 分钟，余位 ${venue.capacity - taken.size}/${venue.capacity}）`,
            call: () => feature('venue.book', { venueId: venue.venueId, stayMinutes: 60 }),
          });
        }
      }

      return out;
    },
  },
};
