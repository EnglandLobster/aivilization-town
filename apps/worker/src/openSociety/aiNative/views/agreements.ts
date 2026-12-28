/**
 * The `agreements` table.
 */
import { agreementParties, isBetweenSeveral } from '@aivilization/agreements';
import { agreementStatusText } from '../../agreements/agreementStatus';
import { partyIdsFor } from '../../agreements/agreementPolicy';
import { attended, termsText, waitingForText } from '../../agreements/agreementViews';
import { affairsElsewhereLines } from '../../migration/affairsElsewhere';
import { computeActorCreditFacts } from '../../justiceCredit';
import { centsToYuan, formatTownTime, residentNameOf } from '../selfHeal';
import { type AiQueryArgs, type AiQueryInput, dayMsOf } from './shared';

export function queryAgreements(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const dayMs = dayMsOf(input.policies);
  const ag = state.agreements;
  if (ag === undefined) {
    return {
      topic: 'agreements',
      asOf: formatTownTime(state.world.clock.now, dayMs),
      agreements: [],
      obligations: [],
    };
  }
  const mine = partyIdsFor(state, actorId);
  const mineOrAll = (parties: readonly string[]) =>
    args.scope === 'mine' || args.scope === 'open' ? parties.some((id) => mine.includes(id)) : true;
  const agreements = Object.values(ag.agreements)
    .filter((a) => {
      if (!mineOrAll(agreementParties(a))) return false;
      if (args.scope === 'open' && a.status !== 'open' && a.status !== 'accepted') return false;
      if (args.filter !== undefined && a.id !== args.filter) return false;
      return true;
    })
    .sort((a, b) => b.proposedAt - a.proposedAt)
    .map((a) => {
      // One other's record says something about the deal; of several, each is read on their own.
      const counterpartyId = isBetweenSeveral(a)
        ? undefined
        : a.proposerId === actorId
          ? a.counterpartyIds[0]
          : a.proposerId;
      const cpCredit =
        counterpartyId === undefined || state.world.agents[counterpartyId] === undefined
          ? undefined
          : computeActorCreditFacts(state, counterpartyId);
      return {
        id: a.id,
        status: a.status === 'ended' ? agreementStatusText(a) : a.status,
        from: a.proposerId,
        fromName: residentNameOf(state, a.proposerId, input.manifest),
        to: a.counterpartyIds.join('、'),
        toName: a.counterpartyIds.map((id) => residentNameOf(state, id, input.manifest)).join('、'),
        text: a.text,
        ...(a.replaces === undefined ? {} : { replaces: a.replaces }),
        terms: termsText(state, input.manifest, input.policies, a, actorId),
        ...(isBetweenSeveral(a) && a.status === 'open'
          ? { waitingFor: waitingForText(state, input.manifest, a, actorId) }
          : {}),
        proposedAt: formatTownTime(a.proposedAt, dayMs),
        ...(cpCredit === undefined
          ? {}
          : {
              counterpartyCreditRecord: {
                onTimeFulfilledCount: cpCredit.onTimeFulfilledCount,
                defaultedCount: cpCredit.defaultedCount,
                courtLostCount: cpCredit.courtLostCount,
                unpaidJudgmentDebtYuan: cpCredit.unpaidJudgmentDebtYuan,
                totalOutstandingDebtYuan: cpCredit.totalOutstandingDebtYuan,
                hasDishonestRecord: cpCredit.hasDishonestRecord,
              },
            }),
      };
    });
  const obligations = Object.values(ag.obligations)
    .filter((o) => {
      if (!mineOrAll([o.debtorId, o.creditorId])) return false;
      if (args.scope === 'open' && o.status !== 'open' && o.status !== 'defaulted') return false;
      if (args.filter !== undefined && o.id !== args.filter && o.source.id !== args.filter)
        return false;
      return true;
    })
    .sort((a, b) => a.dueAt - b.dueAt)
    .map((o) => ({
      id: o.id,
      source: o.source,
      status: o.status,
      debtorId: o.debtorId,
      creditorId: o.creditorId,
      content:
        o.content.kind === 'money'
          ? { kind: 'money', amountYuan: centsToYuan(o.content.amountCents) }
          : o.content.kind === 'wages'
            ? {
                kind: 'wages',
                enterpriseId: o.content.enterpriseId,
                everyDays: o.content.everyMs / dayMs,
                until: formatTownTime(o.content.until, dayMs),
              }
            : o.content,
      ...(o.priceCents === undefined ? {} : { priceYuan: centsToYuan(o.priceCents) }),
      dueAt: formatTownTime(o.dueAt, dayMs),
      ...(o.lossId === undefined ? {} : { lossId: o.lossId }),
      ...attended(state, input.manifest, o, actorId, dayMs),
    }));
  const elsewhere = affairsElsewhereLines(state, actorId, dayMs).filter(
    (line) => args.filter === undefined || line.includes(args.filter),
  );
  return {
    topic: 'agreements',
    asOf: formatTownTime(state.world.clock.now, dayMs),
    agreements,
    obligations,
    ...(elsewhere.length === 0 ? {} : { inOtherTowns: elsewhere }),
  };
}
