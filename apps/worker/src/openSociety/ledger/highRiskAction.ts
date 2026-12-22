/**
 * Memory architecture phase 2, lane B: the world's read-only answer for one resolved action before
 * it runs (design §4 "仅在漏掉对手时补一次").
 *
 * Only four kinds of action are guarded: signing a contract or an agreement, lending or
 * borrowing, one large payment or transfer, and hiring or applying for a job. The action is the
 * one the town will actually run: the runtime lets the resident's tool resolve whom and what it
 * names and hands over the first capability it would call (`guardedRequestOf`), so the same
 * semantics hold whichever tool the resident used. Browsing before a proposal,
 * ordinary shopping, answering no, fulfilling an obligation already agreed and every automatic
 * settlement are not guarded.
 *
 * Nothing here writes or decides: the world's own checks (identity, balance, authority, the
 * agreement's validity) still run when the action runs. When the actor plainly cannot act for the
 * party the action names (a firm they no longer manage), the check stands aside so the world's
 * hard refusal comes back by itself, and no fact is read for it.
 *
 * "Large" is a trial parameter, never a trading rule: the resident's own one-day income when the
 * resident side knows it, else the daily base wage the town configures for the resident's
 * occupation, else the median configured base wage; with none of these the check records a
 * configuration gap and guards nothing. The town treasury's share rules are not used.
 */
import { enterpriseMayOperate } from '@aivilization/enterprise';
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import {
  HIGH_RISK_ACTION_CHECK_VERSION,
  type HighRiskActionCheck,
  type HighRiskDecisionType,
  type LargePaymentThresholdSource,
} from '@aivilization/memory';
import { PUBLIC_CREDITOR } from '../housing/publicRent';
import { townRepresentativeOf } from '../agreements/agreementPolicy';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { residentMoneyArguments } from '../units/residentMoney';
import { displayNameOf } from './authorizedFacts';
import { queryNecessaryFacts } from './necessaryFacts';

/** A leg reduced to what decides the kind of agreement. */
type LegShape = {
  readonly kind: string;
  readonly fromProposer: boolean;
  readonly deferred: boolean;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

/**
 * Employment binds a worker and an employer; money going both ways with a part due later, or a
 * pledge, is a loan; every other agreement is a contract or an agreement.
 */
function decisionOfLegs(legs: readonly LegShape[]): HighRiskDecisionType {
  if (legs.some((leg) => leg.kind === 'employ')) return '雇人应聘';
  const pays = legs.filter((leg) => leg.kind === 'pay' || leg.kind === 'pay-every');
  if (
    legs.some((leg) => leg.kind === 'pledge') ||
    (pays.some((leg) => leg.fromProposer) &&
      pays.some((leg) => !leg.fromProposer) &&
      pays.some((leg) => leg.deferred))
  )
    return '借入借出';
  return '签约或约定';
}

type TemplateLike = {
  readonly id: string;
  readonly label?: string;
  readonly legs: readonly { readonly kind: string; readonly from: string; readonly due?: string }[];
};

function templatesOf(manifest: OpenSocietyManifest): readonly TemplateLike[] {
  const agreements = manifest.townDefinition?.gen2?.agreements as unknown;
  if (!isRecord(agreements) || !Array.isArray(agreements.templates)) return [];
  return agreements.templates as readonly TemplateLike[];
}

/** The legs a proposal names: a template of the town's definition, or the legs written out. */
function proposedLegs(
  manifest: OpenSocietyManifest,
  args: Readonly<Record<string, unknown>>,
): readonly LegShape[] | undefined {
  const templateId = text(args.template);
  if (templateId !== undefined) {
    const bare = (label: string) => label.replace(/[（(].*$/u, '').trim();
    const templates = templatesOf(manifest);
    const template =
      templates.find((t) => t.id === templateId) ??
      templates.find(
        (t) => t.label !== undefined && (t.label === templateId || bare(t.label) === templateId),
      );
    if (template === undefined) return undefined;
    return template.legs.map((leg) => ({
      kind: leg.kind,
      fromProposer: leg.from === 'proposer',
      deferred: leg.due !== undefined || leg.kind === 'pay-every',
    }));
  }
  if (!Array.isArray(args.legs)) return undefined;
  return args.legs.filter(isRecord).map((leg) => {
    const kind = leg.kind === 'payEvery' ? 'pay-every' : String(leg.kind);
    return {
      kind,
      fromProposer: leg.from === 'me' || kind === 'act',
      deferred:
        (leg.due !== undefined && leg.due !== null && leg.due !== '') || kind === 'pay-every',
    };
  });
}

/** The resident who answers for a party: an enterprise's owner, or the resident itself. */
function residentOfParty(state: OpenSocietyState, partyId: string): string | undefined {
  const enterpriseId = partyId.startsWith('enterprise:')
    ? partyId.slice('enterprise:'.length)
    : partyId;
  if (state.world.agents[partyId] !== undefined && state.residents[partyId] !== undefined)
    return partyId;
  const firm = state.world.enterprises[enterpriseId];
  return firm === undefined ? undefined : String(firm.ownerAgentId);
}

/** Whether the actor may act for this party now (themselves or a firm they may trade for). */
function actsForParty(state: OpenSocietyState, actorId: string, partyId: string): boolean {
  if (partyId === actorId) return true;
  if (partyId === PUBLIC_CREDITOR) return townRepresentativeOf(state.world) === actorId;
  const enterpriseId = partyId.startsWith('enterprise:')
    ? partyId.slice('enterprise:'.length)
    : partyId;
  const firm = state.world.enterprises[enterpriseId];
  return (
    firm !== undefined && firm.status === 'active' && enterpriseMayOperate(firm, actorId, 'trade')
  );
}

type Classified =
  | {
      readonly kind: 'action';
      readonly decisionType: HighRiskDecisionType;
      readonly capability: string;
      readonly counterpartyIds: readonly string[];
      readonly amountCents?: number;
    }
  | { readonly kind: 'authority-refused' }
  | undefined;

/** Feature operations that bind the resident to a named person, by the payload field naming them. */
const FEATURE_OPERATIONS: Readonly<
  Record<string, { readonly decisionType: HighRiskDecisionType; readonly party: string }>
> = {
  'bank.loan.offer': { decisionType: '借入借出', party: 'borrowerId' },
  'service.order': { decisionType: '签约或约定', party: 'counterpartyId' },
};

/** What a resolved request is, for the four guarded kinds of decision; undefined otherwise. */
export function classifyHighRiskRequest(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  request: OpenToolRequest,
): Classified {
  const args = request.arguments;
  const counterparties = (ids: readonly (string | undefined)[]) => [
    ...new Set(
      ids
        .map((id) => (id === undefined ? undefined : residentOfParty(state, id)))
        .filter((id): id is string => id !== undefined && id !== actorId),
    ),
  ];
  switch (request.name) {
    case 'agreements.propose': {
      const to = text(args.to);
      if (to === undefined) return undefined;
      const legs = proposedLegs(manifest, args);
      if (legs === undefined) return undefined;
      return {
        kind: 'action',
        decisionType: decisionOfLegs(legs),
        capability: request.name,
        counterpartyIds: counterparties([to]),
      };
    }
    case 'agreements.respond': {
      // Only a yes binds; no, a counter or a withdrawal binds nobody.
      if (args.answer !== 'accept') return undefined;
      const ref = text(args.ref);
      const agreement = ref === undefined ? undefined : state.agreements?.agreements[ref];
      if (agreement === undefined || agreement.status !== 'open') return undefined;
      if (!actsForParty(state, actorId, agreement.counterpartyId))
        return { kind: 'authority-refused' };
      return {
        kind: 'action',
        decisionType: decisionOfLegs(
          agreement.legs.map((leg) => ({
            kind: leg.kind,
            fromProposer:
              ('from' in leg ? leg.from : leg.kind === 'act' ? leg.by : '') ===
              agreement.proposerId,
            deferred:
              ('due' in leg && leg.due !== undefined) ||
              leg.kind === 'pay-every' ||
              leg.kind === 'employ',
          })),
        ),
        capability: request.name,
        counterpartyIds: counterparties([agreement.proposerId]),
      };
    }
    case 'payments.transfer': {
      const target = text(args.targetId);
      if (target === undefined) return undefined;
      const asEnterpriseId = text(args.asEnterpriseId);
      if (asEnterpriseId !== undefined && !actsForParty(state, actorId, asEnterpriseId))
        return { kind: 'authority-refused' };
      // The world's own reading of the amount the resident wrote (元 → cents).
      const cents = residentMoneyArguments(request.name, args).amount;
      if (typeof cents !== 'number' || !Number.isFinite(cents) || cents <= 0) return undefined;
      return {
        kind: 'action',
        decisionType: '大额付款转账',
        capability: request.name,
        counterpartyIds: counterparties([target]),
        amountCents: cents,
      };
    }
    case 'world.join_enterprise': {
      const enterpriseId = text(args.enterpriseId);
      if (enterpriseId === undefined) return undefined;
      return {
        kind: 'action',
        decisionType: '雇人应聘',
        capability: request.name,
        counterpartyIds: counterparties([enterpriseId]),
      };
    }
    case 'feature.invoke': {
      const operation = text(args.operation);
      const known = operation === undefined ? undefined : FEATURE_OPERATIONS[operation];
      if (known === undefined) return undefined;
      const payload = isRecord(args.payload) ? args.payload : {};
      return {
        kind: 'action',
        decisionType: known.decisionType,
        capability: `feature:${operation}`,
        counterpartyIds: counterparties([text(payload[known.party])]),
      };
    }
    default:
      return undefined;
  }
}

/** The configured daily base wages of the town's occupations, in cents. */
function occupationBaseWages(manifest: OpenSocietyManifest): ReadonlyMap<string, number> {
  const occupations = (manifest.townDefinition as unknown as Record<string, unknown> | undefined)
    ?.society;
  const list =
    isRecord(occupations) && isRecord(occupations.occupations)
      ? occupations.occupations.occupations
      : undefined;
  const wages = new Map<string, number>();
  if (!Array.isArray(list)) return wages;
  for (const entry of list)
    if (
      isRecord(entry) &&
      typeof entry.name === 'string' &&
      typeof entry.baseWage === 'number' &&
      Number.isFinite(entry.baseWage) &&
      entry.baseWage > 0
    )
      wages.set(entry.name, entry.baseWage);
  return wages;
}

/** The large-payment threshold, from the most personal measure available. */
export function largePaymentThreshold(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  residentDailyIncomeCents: number | undefined,
): { readonly cents: number; readonly source: LargePaymentThresholdSource } | undefined {
  if (
    residentDailyIncomeCents !== undefined &&
    Number.isFinite(residentDailyIncomeCents) &&
    residentDailyIncomeCents > 0
  )
    return { cents: Math.round(residentDailyIncomeCents), source: 'resident-daily-income' };
  const wages = occupationBaseWages(manifest);
  const job = state.world.agents[actorId]?.job;
  const own = typeof job === 'string' ? wages.get(job) : undefined;
  if (own !== undefined) return { cents: own, source: 'occupation-base-wage' };
  const sorted = [...wages.values()].sort((a, b) => a - b);
  if (sorted.length === 0) return undefined;
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return { cents: Math.round(median), source: 'town-base-wage-median' };
}

/**
 * The check for one request the runtime already resolved. Reads committed state only; the same
 * viewer-scoped necessary query as every other entry, one per counterparty.
 */
export function checkHighRiskAction(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly actorId: string;
  readonly request: OpenToolRequest;
  /** The resident's own one-day income in cents, when the resident side has it. */
  readonly residentDailyIncomeCents?: number;
}): HighRiskActionCheck {
  const { state, manifest, actorId } = input;
  const base = { version: HIGH_RISK_ACTION_CHECK_VERSION, counterparties: [] };
  const classified = classifyHighRiskRequest(state, manifest, actorId, input.request);
  if (classified === undefined) return base;
  if (classified.kind === 'authority-refused') return { ...base, skipped: 'authority-refused' };
  const action = {
    decisionType: classified.decisionType,
    capability: classified.capability,
    counterpartyIds: classified.counterpartyIds,
    ...(classified.amountCents === undefined ? {} : { amountCents: classified.amountCents }),
  };
  let threshold: ReturnType<typeof largePaymentThreshold>;
  if (classified.decisionType === '大额付款转账') {
    threshold = largePaymentThreshold(state, manifest, actorId, input.residentDailyIncomeCents);
    if (threshold === undefined) return { ...base, skipped: 'large-threshold-config-gap' };
    if ((classified.amountCents ?? 0) < threshold.cents)
      return { ...base, skipped: 'below-large-threshold', threshold };
  }
  if (classified.counterpartyIds.length === 0)
    return {
      ...base,
      skipped: 'no-counterparty',
      ...(threshold === undefined ? {} : { threshold }),
    };
  return {
    ...base,
    action,
    ...(threshold === undefined ? {} : { threshold }),
    counterparties: classified.counterpartyIds.map((counterpartyId) => ({
      counterpartyId,
      name: displayNameOf(state, manifest, counterpartyId),
      facts: queryNecessaryFacts({
        state,
        manifest,
        viewerId: actorId,
        decisionType: classified.decisionType,
        counterpartyId,
      }),
    })),
  };
}
