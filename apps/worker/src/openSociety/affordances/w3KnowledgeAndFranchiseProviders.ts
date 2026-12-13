/**
 * Generation-2 affordance providers for research trials, inventions, knowledge transfer,
 * cross-family composite inventions, patents & live infringement suits (`infringingRuns`),
 * custom venues (`custom-venue-v1`), and franchise formats/agreements/signs/royalties
 * (`franchise-v1`).
 *
 * Every handle checks objective world preconditions (stock, balance, lease holding, trial caps,
 * charter suspension, seat availability, unpaid royalties) so no dead menu entry is exposed.
 */
import {
  charterSuspendsActor,
  commerceFreedomStateOf,
  compositesOf,
  formatsOf,
  franchiseOutletTakings,
  franchiseSignsOf,
  infringingRuns,
  patentsOf,
  registryStateOf,
  researchStateOf,
  w3PropertyStateOf,
} from '@aivilization/world';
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

const feature = (operation: string, payload: Readonly<Record<string, unknown>>) => ({
  name: 'feature.invoke',
  arguments: { operation, payload: JSON.stringify(payload) },
});

const ROOT_TO_LAW_HINT: Readonly<Record<string, string>> = {
  'recipe:noodles': 'make-noodles',
  'recipe:bricks': 'fire-bricks',
  'recipe:flour': 'mill-flour',
};

function refPoolPrice(
  pools: Readonly<
    Record<
      string,
      {
        readonly commodity: string;
        readonly currencyReserve: number;
        readonly commodityReserve: number;
      }
    >
  >,
  commodity: string,
): number {
  const pool = Object.values(pools).find((p) => p.commodity === commodity);
  return pool === undefined || pool.commodityReserve <= 0
    ? 0
    : pool.currencyReserve / pool.commodityReserve;
}

function rootFamilyOf(
  records: Readonly<Record<string, { readonly spec: { readonly parentArtifactId: string } }>>,
  artifactId: string,
): string {
  let cur = artifactId;
  const seen = new Set<string>();
  while (!seen.has(cur) && records[cur] !== undefined) {
    seen.add(cur);
    cur = records[cur]!.spec.parentArtifactId;
  }
  return cur;
}

function compositeInputsFor(
  c: AffordanceContext,
  specificationId: string,
): Readonly<Record<string, number>> | undefined {
  const w = c.state.world;
  const composites = compositesOf(w).records;
  const record = composites[specificationId];
  if (record === undefined) return undefined;
  const laws = c.manifest.townDefinition?.w2?.combinationLaws ?? [];
  const registry = registryStateOf(w)?.registry.records ?? {};
  const needed: Record<string, number> = {};
  for (const parent of record.spec.parents) {
    const qty = record.quantities[parent.artifactId] ?? 0;
    if (!(qty > 0)) return undefined;
    let commodity: string | undefined;
    const compParent = composites[parent.artifactId];
    if (compParent !== undefined) {
      commodity = compParent.spec.outputCommodity;
    } else {
      const reg = registry[parent.artifactId];
      if (reg !== undefined) {
        commodity = laws.find((l) => l.lawId === reg.spec.lawId)?.outputCommodity;
      }
    }
    if (commodity === undefined) return undefined;
    needed[commodity] = Math.round(((needed[commodity] ?? 0) + qty) * 1e9) / 1e9;
  }
  return needed;
}

function hasAllInputs(
  inventory: Readonly<Record<string, number>>,
  needed: Readonly<Record<string, number>>,
): boolean {
  return Object.entries(needed).every(
    ([commodity, qty]) => (inventory[commodity] ?? 0) + 1e-9 >= qty,
  );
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

      // --- 1. Research Trials (`research-trials-v1`) ---
      const researchTerms = def?.w2b?.researchTrials;
      const infoClauses = def?.w2b?.information as Readonly<Record<string, unknown>> | undefined;
      const invClause = infoClauses?.['invention-registry-v1'] as
        | { readonly rootArtifactIds: readonly string[]; readonly registrationFee: number }
        | undefined;
      const laws = def?.w2?.combinationLaws ?? [];
      const trials = researchStateOf(w)?.trials ?? {};

      if (
        hasW2b(c, 'research-trials-v1') &&
        researchTerms !== undefined &&
        invClause !== undefined
      ) {
        const ownTrials = Object.values(trials).filter((t) => t.setting.researcherId === c.actorId);
        if (ownTrials.length < researchTerms.maxTrialsPerResident) {
          for (const rootId of invClause.rootArtifactIds) {
            const lawHint = ROOT_TO_LAW_HINT[rootId];
            const law =
              laws.find((l) => l.lawId === lawHint) ?? laws.find((l) => rootId.endsWith(l.lawId));
            if (law === undefined) continue;
            const weighted = law.primitives.find((p) => p.kind === 'weighted');
            const rawSubs =
              weighted !== undefined && weighted.inputIds.length > 0
                ? weighted.inputIds.map((commodity, idx) => ({
                    commodity,
                    quantity: weighted.weights[idx] ?? 1,
                  }))
                : [];
            if (rawSubs.length === 0) continue;
            const baseCost = rawSubs.reduce(
              (sum, s) => sum + s.quantity * refPoolPrice(w.marketPools, s.commodity),
              0,
            );
            const outPrice = refPoolPrice(w.marketPools, law.outputCommodity);
            const scale = baseCost > 0 && outPrice > baseCost ? Math.ceil(outPrice / baseCost) : 1;
            const subs = rawSubs.map((s) => ({
              commodity: s.commodity,
              quantity: Math.round(s.quantity * scale * 1000) / 1000,
            }));
            const canAffordStock = subs.every(
              (s) => (agent.inventory[s.commodity] ?? 0) + 1e-9 >= s.quantity,
            );
            if (!canAffordStock) continue;
            const inputsDesc = subs.map((s) => `${s.commodity}×${s.quantity}`).join('+');
            out.push({
              identity: ['w3-research-start', rootId, law.lawId],
              snapshot: [ownTrials.length],
              label: `发起工艺研发试验（基于 ${rootId} / ${law.lawId}，投入 ${inputsDesc} → 产出 ${law.outputCommodity}）`,
              call: () =>
                feature('research.start', {
                  parentArtifactId: rootId,
                  lawId: law.lawId,
                  substitutions: subs,
                  technique: {
                    technique: Math.min(
                      law.technique.max,
                      Math.round((law.technique.value + 0.05) * 1000) / 1000,
                    ),
                  },
                }),
            });
          }
        }

        for (const trial of ownTrials
          .filter((t) => t.completed === undefined)
          .sort((a, b) => a.setting.trialId.localeCompare(b.setting.trialId, 'en'))) {
          const law = laws.find((l) => l.lawId === trial.setting.lawId);
          out.push({
            identity: ['w3-research-complete', trial.setting.trialId],
            snapshot: [trial.setting.lawId],
            label: `完成研发试验 ${trial.setting.trialId}（${trial.setting.lawId} → ${law?.outputCommodity ?? ''}）`,
            call: () =>
              feature('research.complete', { trialId: trial.setting.trialId, quantity: 1 }),
          });
        }
      }

      // --- 2. Invention Registry (`invention-registry-v1`) ---
      const registry = registryStateOf(w)?.registry;
      if (hasW2b(c, 'invention-registry-v1') && invClause !== undefined) {
        const registeredTrialIds = new Set(
          Object.values(registry?.records ?? {}).map((r) => r.trialFactId),
        );
        const completedOwn = Object.values(trials)
          .filter(
            (t) =>
              t.setting.researcherId === c.actorId &&
              t.completed !== undefined &&
              !registeredTrialIds.has(t.setting.trialId),
          )
          .sort((a, b) => a.setting.trialId.localeCompare(b.setting.trialId, 'en'));
        for (const trial of completedOwn) {
          if (agent.balance < invClause.registrationFee) continue;
          out.push({
            identity: ['w3-invention-register', trial.setting.trialId],
            snapshot: [invClause.registrationFee],
            label: `登记发明成果（试验 ${trial.setting.trialId}，${trial.setting.lawId}，登记费 ${yuanText(invClause.registrationFee)}）`,
            call: () =>
              feature('invention.register', {
                trialId: trial.setting.trialId,
                secrecy: 'public',
              }),
          });
        }
      }

      // --- 3. Knowledge Transfer (`knowledge-transfer-v1`) ---
      if (hasW2b(c, 'knowledge-transfer-v1') && def?.w2b?.knowledgeTransfer !== undefined) {
        const heldArtifacts = Object.values(registry?.records ?? {})
          .filter(
            (r) =>
              r.registrantId === c.actorId ||
              registry?.holdings[`${c.actorId}/${r.artifactId}`] !== undefined,
          )
          .sort((a, b) => a.artifactId.localeCompare(b.artifactId, 'en'));
        for (const record of heldArtifacts.slice(0, 4)) {
          out.push({
            identity: ['w3-knowledge-teach', record.artifactId],
            snapshot: [record.spec.lawId],
            label: `传授发明工艺 ${record.artifactId}（${record.spec.lawId}）：to=受教者 ID，amount=学费（元）；对方答应即传授`,
            needs: 'amount',
            asks: ['to'],
            call: ({ amountCents, to }) =>
              feature('knowledge.teach', {
                artifactId: record.artifactId,
                counterpartyId: to ?? '',
                fee: amountCents / 100,
              }),
          });
        }
      }

      // --- 4. Composite Inventions (`composite-invention-v1`) ---
      const compTerms = def?.w3?.composite;
      const composites = compositesOf(w);
      if (hasW3(c, 'composite-invention-v1') && compTerms !== undefined) {
        const regRecords = registry?.records ?? {};
        const myInventions = Object.values(regRecords)
          .filter(
            (r) =>
              r.registrantId === c.actorId ||
              registry?.holdings[`${c.actorId}/${r.artifactId}`] !== undefined,
          )
          .sort((a, b) => a.artifactId.localeCompare(b.artifactId, 'en'));

        if (agent.balance >= compTerms.registrationFee && myInventions.length >= 2) {
          const existingPairs = new Set(
            Object.values(composites.records).map((rec) =>
              rec.spec.parents
                .map((p) => p.artifactId)
                .sort()
                .join('|'),
            ),
          );
          let shown = 0;
          for (let i = 0; i < myInventions.length && shown < 3; i += 1) {
            for (let j = i + 1; j < myInventions.length && shown < 3; j += 1) {
              const a = myInventions[i]!;
              const b = myInventions[j]!;
              if (rootFamilyOf(regRecords, a.artifactId) === rootFamilyOf(regRecords, b.artifactId))
                continue;
              const pairKey = [a.artifactId, b.artifactId].sort().join('|');
              if (existingPairs.has(pairKey)) continue;
              const lawA = laws.find((l) => l.lawId === a.spec.lawId);
              const lawB = laws.find((l) => l.lawId === b.spec.lawId);
              if (lawA === undefined || lawB === undefined) continue;
              const outCommodity = lawA.outputCommodity;
              shown += 1;
              out.push({
                identity: ['w3-composite-register', a.artifactId, b.artifactId],
                snapshot: [compTerms.registrationFee],
                label: `登记复合发明（合并 ${a.spec.lawId}+${b.spec.lawId} → 产出 ${outCommodity}，登记费 ${yuanText(compTerms.registrationFee)}）：text=配方名称（可选）`,
                call: ({ text }) =>
                  feature('composite.register', {
                    parents: [
                      { artifactId: a.artifactId, quantity: 1 },
                      { artifactId: b.artifactId, quantity: 1 },
                    ],
                    outputCommodity: outCommodity,
                    ...(text === undefined ? {} : { label: text }),
                  }),
              });
            }
          }
        }

        // Produce own / held composites when inputs are on hand.
        for (const record of Object.values(composites.records)
          .filter(
            (r) =>
              r.registrantId === c.actorId ||
              composites.holdings[`${c.actorId}/${r.spec.specificationId}`] !== undefined,
          )
          .sort((a, b) => a.spec.specificationId.localeCompare(b.spec.specificationId, 'en'))) {
          const needed = compositeInputsFor(c, record.spec.specificationId);
          if (needed === undefined || !hasAllInputs(agent.inventory, needed)) continue;
          const inputsDesc = Object.entries(needed)
            .map(([k, q]) => `${k}×${q}`)
            .join('+');
          out.push({
            identity: ['w3-composite-produce-own', record.spec.specificationId],
            snapshot: [record.reading.outputQuantity],
            label: `按复合发明配方生产 ${record.spec.outputCommodity}（${record.label ?? record.spec.specificationId}，投入 ${inputsDesc}）：quantity=批数`,
            call: ({ quantity }) =>
              feature('composite.produce', {
                specificationId: record.spec.specificationId,
                batches: Math.max(1, Math.floor(quantity)),
              }),
          });
        }
      }

      // --- 5. Patents & Live Infringement Suits (`patents-v1` + `infringingRuns`) ---
      const patentTerms = def?.w3?.patents;
      const patentLedger = patentsOf(w);
      if (hasW3(c, 'patents-v1') && patentTerms !== undefined) {
        const maxDays = Math.max(1, Math.floor(patentTerms.maximumTermMs / DAY_MS));
        const defaultDays = Math.min(60, maxDays);
        for (const record of Object.values(composites.records)
          .filter(
            (r) =>
              r.registrantId === c.actorId &&
              patentLedger.byArtifact[r.spec.specificationId] === undefined,
          )
          .sort((a, b) => a.spec.specificationId.localeCompare(b.spec.specificationId, 'en'))) {
          if (agent.balance < patentTerms.filingFee) continue;
          out.push({
            identity: ['w3-patent-file', record.spec.specificationId],
            snapshot: [patentTerms.filingFee],
            label: `为复合发明 ${record.label ?? record.spec.specificationId} 申请专利（申请费 ${yuanText(patentTerms.filingFee)}）：quantity=保护天数（默认 ${defaultDays} 天，上限 ${maxDays} 天）`,
            call: ({ quantity }) =>
              feature('patent.file', {
                artifactId: record.spec.specificationId,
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

          // Live infringement detection via `infringingRuns` -> file court case citing committed runs.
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

      // --- 6. Custom Venues (`custom-venue-v1`) ---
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

      // --- 7. Formats & Franchise (`franchise-v1`) ---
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

      // --- 1. Public patented composite production (licensed or unlicensed) ---
      if (hasW3(c, 'composite-invention-v1') && hasW3(c, 'patents-v1')) {
        const composites = compositesOf(w);
        const patentLedger = patentsOf(w);
        for (const record of Object.values(composites.records)
          .filter(
            (r) =>
              r.registrantId !== c.actorId &&
              composites.holdings[`${c.actorId}/${r.spec.specificationId}`] === undefined &&
              patentLedger.byArtifact[r.spec.specificationId] !== undefined,
          )
          .sort((a, b) => a.spec.specificationId.localeCompare(b.spec.specificationId, 'en'))) {
          const needed = compositeInputsFor(c, record.spec.specificationId);
          if (needed === undefined || !hasAllInputs(agent.inventory, needed)) continue;
          const inputsDesc = Object.entries(needed)
            .map(([k, q]) => `${k}×${q}`)
            .join('+');
          out.push({
            identity: ['w3-composite-produce-public', record.spec.specificationId],
            snapshot: [record.reading.outputQuantity],
            label: `按公开专利配方生产 ${record.spec.outputCommodity}（${record.label ?? record.spec.specificationId}，投入 ${inputsDesc}）：quantity=批数`,
            call: ({ quantity }) =>
              feature('composite.produce', {
                specificationId: record.spec.specificationId,
                batches: Math.max(1, Math.floor(quantity)),
              }),
          });
        }
      }

      // --- 2. Custom Venue Booking (`custom-venue-v1`) ---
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
