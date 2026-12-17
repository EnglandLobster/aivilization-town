/**
 * Human brief lines for demand calls. The adapter implements the S0 `DemandCallBriefFormatter`
 * port: one plain sentence such as "李四要在 3 天内买 2 件能盖房的砖，最高出 800 元". Words are
 * derived from the committed requirement and the definition's use-space profiles; the line
 * decides nothing and never changes matching.
 */
import type {
  DemandCall,
  DemandCallBriefFormatter,
  DemandCallBriefInput,
} from '@aivilization/commerce';
import { matchesRequirement, type Requirement } from '@aivilization/industry';
import type { TownDefinition } from '@aivilization/world';
import { parseEnterprisePartyId } from '@aivilization/world';
import { residentIdentity } from '../residentIdentity';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { timeText, yuanText } from '../units/humanUnits';

const DAY_MS = 86_400_000;

const dayLengthOf = (manifest: OpenSocietyManifest): number => {
  const calendar = manifest.worldPolicies.calendar as { readonly dayLengthMs?: number } | undefined;
  return calendar?.dayLengthMs ?? manifest.rhythm?.dayLengthMs ?? DAY_MS;
};

export function definitionWordsOf(
  definition: TownDefinition | undefined,
  requirement: Requirement,
): string {
  const parts: string[] = [];
  const constraints = new Map(
    requirement.constraints.map((constraint) => [constraint.dimensionId, constraint.min]),
  );
  if ((constraints.get('strength') ?? 0) >= 0.7 && (constraints.get('durability') ?? 0) >= 0.7)
    parts.push('能盖房的');
  else if ((constraints.get('strength') ?? 0) >= 0.5) parts.push('结实的');
  if ((constraints.get('nutrition') ?? 0) >= 10) parts.push('顶饿的');
  if ((constraints.get('warmth') ?? 0) >= 0.5) parts.push('保暖的');
  if ((constraints.get('utility') ?? 0) >= 0.3) parts.push('好用的');
  if ((constraints.get('purity') ?? 0) >= 0.6) parts.push('纯净的');
  if ((constraints.get('energy') ?? 0) >= 1) parts.push('能烧的');
  if (
    [...constraints.keys()].some((key) => key.startsWith('cap.') && (constraints.get(key) ?? 0) > 0)
  )
    parts.push('能加工用的');
  const preferred = requirement.preferredDefinitionId;
  if (preferred !== undefined && preferred.trim() !== '') return `${parts.join('')}${preferred}`;
  const matchingPoint = definition?.industry?.useSpace.points.find((point) => {
    const profile = {
      batchId: 'brief',
      definitionId: point.definitionId,
      ownerId: 'brief',
      quantity: 1,
      coordinates: point.coordinates,
      provenanceDepth: 1,
    };
    return matchesRequirement(requirement, profile);
  });
  if (matchingPoint !== undefined) return `${parts.join('')}${matchingPoint.definitionId}`;
  return parts.length > 0 ? parts.join('') : '用得上的';
}

export function serviceEffectWords(effect: {
  readonly kind: string;
  readonly change?: { readonly kind?: string };
}): string {
  if (effect.kind === 'transform-state')
    return effect.change?.kind === 'build' ? '请人盖房' : '请人修理';
  if (effect.kind === 'use-right') return '租用';
  if (effect.kind === 'relocate') return '找人运货';
  if (effect.kind === 'knowledge-access') return '请人授课';
  if (effect.kind === 'catering') return '请人办酒席';
  return '请人服务';
}

export function deadlineWords(deadlineMs: number, now: number, dayMs: number): string {
  const remaining = deadlineMs - now;
  if (remaining <= 0) return '已到期';
  const days = remaining / dayMs;
  if (days <= 0.5) return '半天内';
  if (days <= 1) return '一天内';
  if (days <= 7) return `${Math.ceil(days)} 天内`;
  return `${timeText(deadlineMs, dayMs)} 前`;
}

function formatBrief(input: DemandCallBriefInput, dayMs: number): string {
  const { call } = input;
  const when = deadlineWords(call.deadline, input.now, dayMs);
  const budget =
    call.budget.maxTotalCents !== undefined
      ? `，最高出 ${yuanText(call.budget.maxTotalCents)}`
      : call.budget.maxUnitCents !== undefined
        ? `，每件最高出 ${yuanText(call.budget.maxUnitCents)}`
        : '';
  if (call.serviceEffect !== undefined)
    return `${input.publisherName}要在${when}${serviceEffectWords(call.serviceEffect)}${budget}`;
  const unit = input.quantityUnit ?? '件';
  const remaining = Math.max(0, call.quantity - call.filledQuantity);
  return `${input.publisherName}要在${when}买 ${remaining} ${unit}${input.requirementWords}${budget}`;
}

export const demandCallBriefFormatter: DemandCallBriefFormatter = {
  briefLine: (input) => formatBrief(input, DAY_MS),
};

export function demandCallPublisherName(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  call: DemandCall,
): string {
  if (call.publisherAccount?.kind === 'public') return '镇公共机构';
  if (call.publisherAccount?.kind === 'enterprise') {
    return state.world.enterprises[call.publisherAccount.id]?.name ?? call.publisherAccount.id;
  }
  const entId = parseEnterprisePartyId(call.publisherId);
  if (entId !== undefined) return state.world.enterprises[entId]?.name ?? entId;
  return residentIdentity(state, manifest, call.publisherId)?.displayName ?? call.publisherId;
}

export function demandCallBriefLine(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  call: DemandCall,
  now: number = state.world.clock.now,
): string {
  const definition = manifest.townDefinition;
  return formatBrief(
    {
      call,
      publisherName: demandCallPublisherName(state, manifest, call),
      now,
      requirementWords: definitionWordsOf(definition, call.requirement),
    },
    dayLengthOf(manifest),
  );
}
