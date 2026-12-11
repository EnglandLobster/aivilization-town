/**
 * `constitution-grammar-v1` and `public-debt-v1` operations: propose, vote, decide and read a
 * measure; propose a debt resolution, issue under it, subscribe, place with outside subscribers,
 * read the debt; and spend from the treasury under the constitution (RFC W3 §4 D6–D7).
 */
import {
  CONSTITUTION_GRAMMAR_VERSION,
  currentProcedure,
  publicDebtReading,
  type ConstitutionComponent,
} from '@aivilization/governance';
import {
  constitutionStateOf,
  handleConstitutionBallotCommand,
  handleConstitutionDecideCommand,
  handleConstitutionProposeCommand,
  handleDebtResolutionProposeCommand,
  handlePublicDebtIssueCommand,
  handlePublicDebtPlaceOutsideCommand,
  handlePublicDebtSubscribeCommand,
  handlePublicSpendCommand,
  readW3InstitutionState,
  trailingOwnRevenue,
} from '@aivilization/world';
import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';
import {
  isName,
  isPositive,
  isRecord,
  names,
  outcomeOf,
  read,
  refuse,
  w3Command,
  w3Of,
} from './context';

function constitutionTerms(context: FeatureOperationContext) {
  const w3 = w3Of(context);
  return w3?.constitution === undefined || w3.higherLaw === undefined
    ? undefined
    : { terms: w3.constitution, higherLaw: w3.higherLaw };
}

export function constitutionPropose(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = constitutionTerms(context);
  if (clause === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (
    !Array.isArray(p['components']) ||
    p['components'].length === 0 ||
    !p['components'].every(isRecord)
  )
    return refuse('constitution:components');
  const repeals = names(p['repeals']);
  if (repeals === undefined) return refuse('constitution:repeals');
  const { state } = constitutionStateOf(context.state.world, clause.terms);
  const procedure = currentProcedure(state, clause.terms);
  const notice = p['publicNoticeDays'] ?? procedure.noticeDays;
  const supermajority = p['supermajorityBps'] ?? procedure.supermajorityBps;
  if (!(typeof notice === 'number' && Number.isSafeInteger(notice) && notice >= 0))
    return refuse('constitution:publicNoticeDays');
  if (!(typeof supermajority === 'number' && Number.isSafeInteger(supermajority)))
    return refuse('constitution:supermajorityBps');
  const retroactiveFrom = p['retroactiveFrom'];
  if (
    retroactiveFrom !== undefined &&
    !(typeof retroactiveFrom === 'number' && Number.isSafeInteger(retroactiveFrom))
  )
    return refuse('constitution:retroactiveFrom');
  return outcomeOf(
    context,
    'feature.constitution-propose',
    handleConstitutionProposeCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms: clause.terms,
      higherLaw: clause.higherLaw,
      amendment: {
        version: CONSTITUTION_GRAMMAR_VERSION,
        amendmentId: `amendment:${context.requestId}`,
        proposerId: context.actorId,
        components: p['components'] as unknown as ConstitutionComponent[],
        publicNoticeDays: notice,
        supermajorityBps: supermajority,
        proposedAt: context.state.world.clock.now,
      },
      repeals,
      ...(retroactiveFrom === undefined ? {} : { retroactiveFrom: retroactiveFrom }),
    }),
  );
}

export function constitutionVote(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = constitutionTerms(context);
  if (clause === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['measureId'])) return refuse('constitution:measureId');
  if (typeof p['approve'] !== 'boolean') return refuse('constitution:approve');
  return outcomeOf(
    context,
    'feature.constitution-vote',
    handleConstitutionBallotCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms: clause.terms,
      measureId: p['measureId'],
      approve: p['approve'],
    }),
  );
}

export function constitutionDecide(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = constitutionTerms(context);
  if (clause === undefined) return refuse('feature-not-defined');
  const measureId = context.payload['measureId'];
  if (!isName(measureId)) return refuse('constitution:measureId');
  return outcomeOf(
    context,
    'feature.constitution-decide',
    handleConstitutionDecideCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms: clause.terms,
      higherLaw: clause.higherLaw,
      measureId,
    }),
  );
}

export function constitutionRead(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = constitutionTerms(context);
  if (clause === undefined) return refuse('feature-not-defined');
  const { state } = constitutionStateOf(context.state.world, clause.terms);
  const measureId = context.payload['measureId'];
  if (isName(measureId)) {
    const measure = state.measures[measureId];
    if (measure === undefined) return refuse('constitution:unknown-measure');
    const ballots = Object.values(measure.ballots);
    return read({
      measureId,
      kind: measure.kind,
      phase: measure.phase,
      noticeEndsAt: measure.proposedAt + measure.publicNoticeDays * 86_400_000,
      approvals: ballots.filter(Boolean).length,
      ballots: ballots.length,
    });
  }
  return read({
    revision: state.revision,
    components: Object.values(state.components),
    procedure: currentProcedure(state, clause.terms),
    refusals: state.refusals,
    higherLaw: clause.higherLaw.rules,
    suspendedComponentIds: state.suspendedComponentIds,
  });
}

export function debtPropose(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = constitutionTerms(context);
  if (clause === undefined || w3Of(context)?.publicDebt === undefined)
    return refuse('feature-not-defined');
  const p = context.payload;
  const purpose = names(p['purpose']);
  if (!isPositive(p['principal'])) return refuse('public-debt:principal');
  if (!(typeof p['couponBps'] === 'number' && Number.isSafeInteger(p['couponBps'])))
    return refuse('public-debt:couponBps');
  if (!(typeof p['termDays'] === 'number' && Number.isSafeInteger(p['termDays'])))
    return refuse('public-debt:termDays');
  if (purpose === undefined || purpose.length === 0) return refuse('public-debt:purpose');
  return outcomeOf(
    context,
    'feature.debt-propose',
    handleDebtResolutionProposeCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms: clause.terms,
      measureId: `resolution:${context.requestId}`,
      resolution: {
        principal: p['principal'],
        couponBps: p['couponBps'],
        termDays: p['termDays'],
        purpose,
      },
    }),
  );
}

export function debtIssue(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = constitutionTerms(context);
  const debt = w3Of(context)?.publicDebt;
  if (clause === undefined || debt === undefined) return refuse('feature-not-defined');
  const resolutionId = context.payload['resolutionId'];
  if (!isName(resolutionId)) return refuse('public-debt:resolutionId');
  return outcomeOf(
    context,
    'feature.debt-issue',
    handlePublicDebtIssueCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms: debt,
      constitutionTerms: clause.terms,
      higherLaw: clause.higherLaw,
      resolutionId,
    }),
  );
}

export function debtSubscribe(context: FeatureOperationContext): FeatureOperationOutcome {
  if (w3Of(context)?.publicDebt === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['issuanceId'])) return refuse('public-debt:issuanceId');
  if (!isPositive(p['amount'])) return refuse('public-debt:amount');
  // A commercial bank subscribes from its vault through an officer (the handler checks the
  // `bank.liquidity` grant and BC3, W4.F); an enterprise through its owner; anyone else for
  // themselves.
  if (p['bankId'] !== undefined) {
    if (!isName(p['bankId'])) return refuse('public-debt:bankId');
    return outcomeOf(
      context,
      'feature.debt-subscribe',
      handlePublicDebtSubscribeCommand({
        command: w3Command(context),
        projection: context.state.world,
        issuanceId: p['issuanceId'],
        subscriberId: `bank:${p['bankId']}`,
        amount: p['amount'],
        ...(context.definition.w4?.banking?.regulator === undefined
          ? {}
          : { bankRegulator: context.definition.w4.banking.regulator }),
      }),
    );
  }
  const subscriberId = p['enterpriseId'] ?? context.actorId;
  if (!isName(subscriberId)) return refuse('public-debt:enterpriseId');
  if (subscriberId !== context.actorId) {
    const enterprise = context.state.world.enterprises[subscriberId];
    if (enterprise === undefined || enterprise.ownerAgentId !== context.actorId)
      return refuse('public-debt:not-the-owner');
  }
  return outcomeOf(
    context,
    'feature.debt-subscribe',
    handlePublicDebtSubscribeCommand({
      command: w3Command(context),
      projection: context.state.world,
      issuanceId: p['issuanceId'],
      subscriberId,
      amount: p['amount'],
    }),
  );
}

export function debtPlaceOutside(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = constitutionTerms(context);
  const debt = w3Of(context)?.publicDebt;
  if (clause === undefined || debt === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['issuanceId'])) return refuse('public-debt:issuanceId');
  if (!isPositive(p['amount'])) return refuse('public-debt:amount');
  return outcomeOf(
    context,
    'feature.debt-place-outside',
    handlePublicDebtPlaceOutsideCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms: debt,
      constitutionTerms: clause.terms,
      issuanceId: p['issuanceId'],
      amount: p['amount'],
    }),
  );
}

export function debtRead(context: FeatureOperationContext): FeatureOperationOutcome {
  const debt = w3Of(context)?.publicDebt;
  if (debt === undefined) return refuse('feature-not-defined');
  const ledger = readW3InstitutionState(context.state.world)?.publicDebt;
  const reading =
    ledger === undefined
      ? null
      : publicDebtReading(ledger, trailingOwnRevenue(debt, context.state.world));
  return read({
    reading,
    status: ledger?.status ?? 'current',
    upperLevelAdvance: ledger?.upperLevelAdvance ?? 0,
    ceiling: {
      maxMultipleOfTrailingRevenue: debt.maxMultipleOfTrailingRevenue,
      absoluteCap: debt.absoluteCap,
      annualDebtServiceBps: debt.annualDebtServiceBps,
      trailingRevenue: trailingOwnRevenue(debt, context.state.world),
    },
    issues: Object.values(ledger?.issues ?? {}).map((issue) => ({
      issuanceId: issue.issuance.issuanceId,
      principal: issue.issuance.principal,
      couponBps: issue.issuance.couponBps,
      termDays: issue.issuance.termDays,
      subscribed: issue.subscribed,
      paidCount: issue.paidCount,
      retired: issue.retired,
    })),
  });
}

export function publicSpend(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = constitutionTerms(context);
  const debt = w3Of(context)?.publicDebt;
  if (clause === undefined || debt === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['service'])) return refuse('public-spend:service');
  if (!isName(p['payeeId'])) return refuse('public-spend:payeeId');
  if (!isPositive(p['amount'])) return refuse('public-spend:amount');
  if (p['institutionId'] !== undefined && !isName(p['institutionId']))
    return refuse('public-spend:institutionId');
  return outcomeOf(
    context,
    'feature.public-spend',
    handlePublicSpendCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms: debt,
      constitutionTerms: clause.terms,
      higherLaw: clause.higherLaw,
      service: p['service'],
      payeeId: p['payeeId'],
      amount: p['amount'],
      ...(p['institutionId'] === undefined ? {} : { institutionId: p['institutionId'] }),
    }),
  );
}
