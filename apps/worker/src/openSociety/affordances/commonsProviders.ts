/**
 * Generation-2 affordance provider for public natural-resource commons (`regenerating-stock-v1`,
 * `metered-access-v1`).
 *
 * - At a commons location (`此地`): residents can survey stock, obtain a licence when town rules
 *   require metered access, and harvest (chopping wood, fishing, etc.).
 * - In `政务`: the sitting mayor sets access rules per commons parcel (open access vs metered
 *   access with quota, licence fee into the treasury, and custody deposit).
 *
 * Every handle maps directly to `commons.*` via `feature.invoke` and only appears when the world's
 * objective rules accept it now.
 */
import {
  PUBLIC_COMMONS_RULE_PARAMETER_VERSION,
  publicParameterRevision,
} from '@aivilization/governance';
import { measuredQuantity, resolveCommonsAccessRule } from '@aivilization/premises';
import { readW2bProjection } from '@aivilization/world';
import { holdsOffice } from '../property/context';
import { yuanText } from '../units/humanUnits';
import type { Affordance, AffordanceContext, AffordanceProvider } from './affordances';

const feature = (operation: string, payload: Readonly<Record<string, unknown>>) => ({
  name: 'feature.invoke',
  arguments: { operation, payload: JSON.stringify(payload) },
});

const hasW2b = (c: AffordanceContext, key: string): boolean =>
  ((c.manifest.enabledW2bFeatures ?? []) as readonly string[]).includes(key);

const hasW3 = (c: AffordanceContext, key: string): boolean =>
  ((c.manifest.enabledW3Features ?? []) as readonly string[]).includes(key);

function harvestVerb(commodity: string): string {
  if (commodity === '原木') return '砍伐原木';
  if (commodity === '鱼') return '捕鱼';
  return `采集${commodity}`;
}

function locationLabel(c: AffordanceContext, locationId: string | undefined, parcelId: string) {
  if (locationId === undefined) return parcelId;
  return c.state.world.locations[locationId]?.name ?? locationId;
}

export const commonsProvider: AffordanceProvider = {
  id: 'commons',
  here: (c) => {
    if (!hasW2b(c, 'regenerating-stock-v1')) return [];
    const w = c.state.world;
    const agent = w.agents[c.actorId];
    const locationId = agent?.locationId;
    if (agent === undefined || locationId === undefined) return [];
    const bindings = c.manifest.townDefinition?.w2b?.naturalStock?.bindings;
    const commons = readW2bProjection(w)?.commons;
    if (bindings === undefined || commons === undefined) return [];
    const meteredTerms = c.manifest.townDefinition?.w2b?.meteredAccess;
    const meteredOn = hasW2b(c, 'metered-access-v1') && meteredTerms !== undefined;
    const custodyOn =
      hasW3(c, 'court-custody-v1') && c.manifest.townDefinition?.w3?.custody !== undefined;
    const now = w.clock.now;
    const out: Affordance[] = [];

    for (const binding of bindings) {
      if (binding.locationId !== locationId) continue;
      const key = `${binding.parcelId}/${binding.commodity}`;
      if (commons.stock[key] === undefined) continue;
      const rule = resolveCommonsAccessRule(meteredTerms, commons.rules, binding.parcelId);
      const activeLicense = Object.values(commons.access.licenses).find(
        (candidate) =>
          candidate.holderId === c.actorId &&
          candidate.parcelId === binding.parcelId &&
          candidate.from <= now &&
          now < candidate.to,
      );
      const latestSurvey = Object.values(commons.surveys)
        .filter(
          (survey) =>
            survey.parcelId === binding.parcelId &&
            survey.commodity === binding.commodity &&
            (survey.visibility === 'public' || survey.surveyedBy === c.actorId),
        )
        .sort((a, b) => b.at - a.at)[0];
      const surveyHint =
        latestSurvey === undefined
          ? '余量需勘查'
          : `上次勘查余量 ${Math.round(latestSurvey.stock * 10) / 10}`;

      // 1. Survey stock on site (`commons.survey`).
      out.push({
        identity: ['commons-survey', binding.parcelId, binding.commodity],
        snapshot: [latestSurvey?.at ?? 0],
        label: `勘查此地${binding.commodity}余量（${surveyHint}，公开记录）`,
        call: () => feature('commons.survey', { parcelId: binding.parcelId, visibility: 'public' }),
      });

      // 2. Obtain metered-access licence when town rules require one (`commons.license`).
      if (meteredOn && rule.mode === 'metered' && activeLicense === undefined) {
        const cashNeeded = rule.fee + (custodyOn ? rule.deposit : 0);
        if (agent.balance + 1e-9 >= cashNeeded) {
          const costParts: string[] = [];
          if (rule.fee > 0) costParts.push(`领证费 ${yuanText(rule.fee)} 入国库`);
          if (custodyOn && rule.deposit > 0) costParts.push(`押金 ${yuanText(rule.deposit)} 托管`);
          const costNote = costParts.length === 0 ? '免费' : costParts.join('，');
          out.push({
            identity: ['commons-license', binding.parcelId],
            snapshot: [rule.quota, rule.fee, rule.deposit, rule.periodDays],
            unitPriceCents: cashNeeded,
            label: `办理此地${binding.commodity}采集许可（限额 ${rule.quota}，${rule.periodDays} 天有效，${costNote}）`,
            call: () => feature('commons.license', { parcelId: binding.parcelId }),
          });
        }
      }

      // 3. Harvest resource (`commons.harvest`) if open access or holding an active licence.
      if (rule.mode === 'open' || activeLicense !== undefined) {
        const usedSoFar =
          activeLicense === undefined
            ? 0
            : measuredQuantity(commons.access, activeLicense.licenseId);
        const alreadyMeasuredNow =
          activeLicense !== undefined &&
          (commons.access.measurements[activeLicense.licenseId] ?? []).some((m) => m.at === now);
        if (!alreadyMeasuredNow) {
          const accessNote =
            rule.mode === 'open'
              ? '当前开放采集'
              : `持证采集（本证已采 ${Math.round(usedSoFar * 10) / 10}/${activeLicense!.quota}）`;
          out.push({
            identity: ['commons-harvest', binding.parcelId, binding.commodity],
            snapshot: [rule.mode, activeLicense?.licenseId ?? 'open', Math.round(usedSoFar * 10)],
            label: `在此${harvestVerb(binding.commodity)}（${accessNote}；${surveyHint}；quantity=投入工份 1–24，默认 1）`,
            call: ({ quantity }) =>
              feature('commons.harvest', {
                parcelId: binding.parcelId,
                effort: Math.min(24, Math.max(1, Math.round(quantity))),
              }),
          });
        }
      }
    }

    return out;
  },

  apps: {
    政务: (c) => {
      if (!hasW2b(c, 'metered-access-v1')) return [];
      const w = c.state.world;
      const authority = w.publicGovernance?.authority;
      if (authority === undefined || !holdsOffice(w, c.actorId, ['mayor'])) return [];
      const mayorOffice = authority.offices?.offices.find((office) => office.id === 'mayor');
      if (mayorOffice?.actions.includes('set-commons-rules') !== true) return [];
      const bindings = c.manifest.townDefinition?.w2b?.naturalStock?.bindings;
      const terms = c.manifest.townDefinition?.w2b?.meteredAccess;
      if (bindings === undefined || terms === undefined) return [];
      const commons = readW2bProjection(w)?.commons;
      const expectedRevision = publicParameterRevision(authority.proposals, 'set-commons-rules');
      const out: Affordance[] = [];

      for (const binding of bindings) {
        const rule = resolveCommonsAccessRule(terms, commons?.rules, binding.parcelId);
        const placeName = locationLabel(c, binding.locationId, binding.parcelId);
        const currentNote =
          rule.mode === 'open'
            ? '现行：自由开放采集'
            : `现行：持证采集（限额 ${rule.quota}，领证费 ${yuanText(rule.fee)}，押金 ${yuanText(rule.deposit)}）`;
        out.push({
          identity: ['commons-set-metered', binding.parcelId],
          snapshot: [rule.mode, rule.quota, rule.fee, rule.deposit, expectedRevision],
          label: `设定公地「${placeName}」（${binding.commodity}）为持证限额采集（${currentNote}）：amount=领证费（元，入国库），quantity=限额（默认 ${terms.defaultQuota}，押金 ${yuanText(terms.defaultDeposit)}）`,
          needs: 'amount',
          call: ({ amountCents, quantity }) => ({
            name: 'governance.act',
            arguments: {
              office: 'mayor',
              action: {
                kind: 'set-commons-rules',
                expectedRevision,
                terms: {
                  version: PUBLIC_COMMONS_RULE_PARAMETER_VERSION,
                  parcelId: binding.parcelId,
                  mode: 'metered',
                  quota: quantity === 1 ? terms.defaultQuota : quantity,
                  fee: amountCents,
                  deposit: terms.defaultDeposit,
                  periodDays: terms.measurementPeriodDays,
                },
              },
              text: `镇长设定公地「${placeName}」为持证限额采集`,
            },
          }),
        });
        if (rule.mode === 'metered') {
          out.push({
            identity: ['commons-set-open', binding.parcelId],
            snapshot: [rule.mode, rule.quota, rule.fee, expectedRevision],
            label: `将公地「${placeName}」（${binding.commodity}）改为自由开放采集（取消持证与收费）`,
            call: () => ({
              name: 'governance.act',
              arguments: {
                office: 'mayor',
                action: {
                  kind: 'set-commons-rules',
                  expectedRevision,
                  terms: {
                    version: PUBLIC_COMMONS_RULE_PARAMETER_VERSION,
                    parcelId: binding.parcelId,
                    mode: 'open',
                    quota: terms.defaultQuota,
                    fee: 0,
                    deposit: 0,
                    periodDays: terms.measurementPeriodDays,
                  },
                },
                text: `镇长将公地「${placeName}」改为自由开放采集`,
              },
            }),
          });
        }
      }
      return out;
    },
  },
};
