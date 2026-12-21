/**
 * `insolvency-procedure-v2` operations: file, accept, dismiss, claim, review, rule, plan, vote,
 * tally, liquidate, distribute and read (RFC W3 §4 D5).
 *
 * Each parses its payload, verifies what only committed state can tell (the default facts an
 * applicant cites) and calls the `world` handler, which composes the `credit` decision with
 * custody, the charter suspension and the adjudicated grant in one commit.
 */
import { admittedClaims } from '@aivilization/credit';
import { insolvencyInventoryFromLedger } from '@aivilization/enterprise';
import {
  handleInsolvencyAcceptCommand,
  handleInsolvencyClaimCommand,
  handleInsolvencyDismissCommand,
  handleInsolvencyDistributeCommand,
  handleInsolvencyFileCommand,
  handleInsolvencyLiquidateCommand,
  handleInsolvencyPlanCommand,
  handleInsolvencyReviewCommand,
  handleInsolvencyRulingCommand,
  handleInsolvencyTallyCommand,
  handleInsolvencyVoteCommand,
  readW3InstitutionState,
  type LiquidationLotRequest,
} from '@aivilization/world';
import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';
import {
  charterGrantsOf,
  isAmount,
  isName,
  isPositive,
  isRecord,
  isWhole,
  names,
  outcomeOf,
  read,
  refuse,
  verifyDefaultFacts,
  w3Command,
  w3Of,
} from './context';
import { enabledW4FeaturesOf } from '../manifestFeatures';

function terms(context: FeatureOperationContext) {
  return w3Of(context)?.insolvency;
}

function caseIdOf(context: FeatureOperationContext): string | undefined {
  const caseId = context.payload['caseId'];
  return isName(caseId) ? caseId : undefined;
}

export function insolvencyFile(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = terms(context);
  if (clause === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['debtorId'])) return refuse('insolvency:debtorId');
  const refs = names(p['factRefs']);
  if (refs === undefined) return refuse('insolvency:factRefs');
  const checked = verifyDefaultFacts(context, {
    debtorId: p['debtorId'],
    applicantId: context.actorId,
    refs,
    graceDays: clause.acceptanceGraceDays ?? 0,
  });
  if (checked.unresolved.length > 0)
    return refuse(`insolvency:unresolved-fact:${checked.unresolved[0]}`);
  return outcomeOf(
    context,
    'feature.insolvency-file',
    handleInsolvencyFileCommand({
      command: w3Command(context),
      projection: context.state.world,
      caseId: `case:${context.requestId}`,
      debtorId: p['debtorId'],
      verifiedDefaultFactRefs: checked.verified,
      // W4.F: a filing against a commercial bank opens its resolution (the creditor path, D7).
      ...(enabledW4FeaturesOf(context.manifest).includes('bank-resolution-v1') &&
      context.definition.w4?.banking?.bankResolution !== undefined
        ? { bankResolution: true }
        : {}),
    }),
  );
}

export function insolvencyAccept(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = terms(context);
  if (clause === undefined) return refuse('feature-not-defined');
  const caseId = caseIdOf(context);
  if (caseId === undefined) return refuse('insolvency:caseId');
  const administratorId = context.payload['administratorId'];
  if (!isName(administratorId)) return refuse('insolvency:administratorId');
  const entry = readW3InstitutionState(context.state.world)?.insolvency?.[caseId];
  if (entry === undefined) return refuse('insolvency:unknown-case');
  // The procedural ground is re-read from committed state at acceptance, never trusted.
  const checked = verifyDefaultFacts(context, {
    debtorId: entry.record.debtorId,
    applicantId: entry.applicantId,
    refs: entry.factRefs,
    graceDays: clause.acceptanceGraceDays ?? 0,
  });
  return outcomeOf(
    context,
    'feature.insolvency-accept',
    handleInsolvencyAcceptCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms: clause,
      caseId,
      administratorId,
      overdueBeyondGrace: checked.overdueBeyondGrace,
      grants: charterGrantsOf(context),
    }),
  );
}

export function insolvencyDismiss(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = terms(context);
  if (clause === undefined) return refuse('feature-not-defined');
  const caseId = caseIdOf(context);
  if (caseId === undefined) return refuse('insolvency:caseId');
  return outcomeOf(
    context,
    'feature.insolvency-dismiss',
    handleInsolvencyDismissCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms: clause,
      caseId,
      byJudge: true,
    }),
  );
}

export function insolvencyClaim(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = terms(context);
  if (clause === undefined) return refuse('feature-not-defined');
  const caseId = caseIdOf(context);
  if (caseId === undefined) return refuse('insolvency:caseId');
  const p = context.payload;
  if (!isName(p['tier'])) return refuse('insolvency:tier');
  if (!isWhole(p['amount'])) return refuse('insolvency:amount');
  const refs = names(p['factRefs']);
  const lots = names(p['collateralLotIds']);
  if (refs === undefined || refs.length === 0) return refuse('insolvency:factRefs');
  if (lots === undefined) return refuse('insolvency:collateralLotIds');
  return outcomeOf(
    context,
    'feature.insolvency-claim',
    handleInsolvencyClaimCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms: clause,
      caseId,
      claimId: `claim:${context.requestId}`,
      tier: p['tier'],
      amount: p['amount'],
      factRefs: refs,
      ...(lots.length === 0 ? {} : { collateralLotIds: lots }),
    }),
  );
}

export function insolvencyReview(context: FeatureOperationContext): FeatureOperationOutcome {
  if (terms(context) === undefined) return refuse('feature-not-defined');
  const caseId = caseIdOf(context);
  const p = context.payload;
  if (caseId === undefined || !isName(p['claimId'])) return refuse('insolvency:payload');
  if (p['verdict'] !== 'admit' && p['verdict'] !== 'dispute') return refuse('insolvency:verdict');
  if (p['admittedAmount'] !== undefined && !isWhole(p['admittedAmount']))
    return refuse('insolvency:admittedAmount');
  return outcomeOf(
    context,
    'feature.insolvency-review',
    handleInsolvencyReviewCommand({
      command: w3Command(context),
      projection: context.state.world,
      caseId,
      claimId: p['claimId'],
      verdict: p['verdict'],
      ...(p['admittedAmount'] === undefined ? {} : { admittedAmount: p['admittedAmount'] }),
    }),
  );
}

export function insolvencyRule(context: FeatureOperationContext): FeatureOperationOutcome {
  if (terms(context) === undefined) return refuse('feature-not-defined');
  const caseId = caseIdOf(context);
  const p = context.payload;
  if (caseId === undefined || !isName(p['claimId'])) return refuse('insolvency:payload');
  if (!(typeof p['admittedAmount'] === 'number' && Number.isSafeInteger(p['admittedAmount'])))
    return refuse('insolvency:admittedAmount');
  return outcomeOf(
    context,
    'feature.insolvency-rule',
    handleInsolvencyRulingCommand({
      command: w3Command(context),
      projection: context.state.world,
      caseId,
      claimId: p['claimId'],
      admittedAmount: p['admittedAmount'],
    }),
  );
}

export function insolvencyPlan(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = terms(context);
  if (clause === undefined) return refuse('feature-not-defined');
  const caseId = caseIdOf(context);
  if (caseId === undefined) return refuse('insolvency:caseId');
  const p = context.payload;
  if (p['kind'] !== 'liquidation' && p['kind'] !== 'reorganization')
    return refuse('insolvency:kind');
  const raw = p['reorganizationLines'];
  if (raw !== undefined && !Array.isArray(raw)) return refuse('insolvency:reorganizationLines');
  const lines = (raw ?? []) as unknown[];
  for (const line of lines)
    if (
      !isRecord(line) ||
      !isName(line['creditorId']) ||
      !['reduce', 'extend', 'equity'].includes(line['treatment'] as string) ||
      !isWhole(line['amount'])
    )
      return refuse('insolvency:reorganization-line');
  return outcomeOf(
    context,
    'feature.insolvency-plan',
    handleInsolvencyPlanCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms: clause,
      caseId,
      kind: p['kind'],
      ...(raw === undefined
        ? {}
        : {
            reorganizationLines: (lines as Record<string, unknown>[]).map((line) => ({
              creditorId: line['creditorId'] as string,
              treatment: line['treatment'] as 'reduce' | 'extend' | 'equity',
              amount: line['amount'] as number,
            })),
          }),
    }),
  );
}

export function insolvencyVote(context: FeatureOperationContext): FeatureOperationOutcome {
  if (terms(context) === undefined) return refuse('feature-not-defined');
  const caseId = caseIdOf(context);
  if (caseId === undefined) return refuse('insolvency:caseId');
  if (typeof context.payload['approve'] !== 'boolean') return refuse('insolvency:approve');
  return outcomeOf(
    context,
    'feature.insolvency-vote',
    handleInsolvencyVoteCommand({
      command: w3Command(context),
      projection: context.state.world,
      caseId,
      approve: context.payload['approve'],
    }),
  );
}

export function insolvencyTally(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = terms(context);
  if (clause === undefined) return refuse('feature-not-defined');
  const caseId = caseIdOf(context);
  if (caseId === undefined) return refuse('insolvency:caseId');
  return outcomeOf(
    context,
    'feature.insolvency-tally',
    handleInsolvencyTallyCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms: clause,
      caseId,
    }),
  );
}

export function insolvencyLiquidate(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = terms(context);
  const custody = w3Of(context)?.custody;
  if (clause === undefined || custody === undefined) return refuse('feature-not-defined');
  const caseId = caseIdOf(context);
  if (caseId === undefined) return refuse('insolvency:caseId');
  const raw = context.payload['lots'];
  if (!Array.isArray(raw)) return refuse('insolvency:lots');
  const lots: LiquidationLotRequest[] = [];
  for (const line of raw as unknown[]) {
    // A property lot (W3.F): a registered property the debtor holds, sold on the same ladder.
    if (isRecord(line) && line['propertyId'] !== undefined) {
      if (
        !isName(line['propertyId']) ||
        !isPositive(line['startingPrice']) ||
        !isPositive(line['floorPrice'])
      )
        return refuse('insolvency:lot');
      lots.push({
        propertyId: line['propertyId'],
        startingPrice: line['startingPrice'],
        floorPrice: line['floorPrice'],
      });
      continue;
    }
    if (
      !isRecord(line) ||
      !isName(line['commodity']) ||
      !isPositive(line['quantity']) ||
      !isPositive(line['startingPrice']) ||
      !isPositive(line['floorPrice'])
    )
      return refuse('insolvency:lot');
    lots.push({
      commodity: line['commodity'],
      quantity: line['quantity'],
      startingPrice: line['startingPrice'],
      floorPrice: line['floorPrice'],
    });
  }
  return outcomeOf(
    context,
    'feature.insolvency-liquidate',
    handleInsolvencyLiquidateCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms: clause,
      custodyTerms: custody,
      caseId,
      lots,
    }),
  );
}

export function insolvencyDistribute(context: FeatureOperationContext): FeatureOperationOutcome {
  const clause = terms(context);
  if (clause === undefined) return refuse('feature-not-defined');
  const caseId = caseIdOf(context);
  if (caseId === undefined) return refuse('insolvency:caseId');
  const fee = context.payload['fee'] ?? 0;
  if (!isAmount(fee) || !Number.isSafeInteger(fee)) return refuse('insolvency:fee');
  return outcomeOf(
    context,
    'feature.insolvency-distribute',
    handleInsolvencyDistributeCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms: clause,
      caseId,
      fee,
    }),
  );
}

/** A case as the public record shows it: status, claims, plan, tally, auctions and inventory. */
export function insolvencyRead(context: FeatureOperationContext): FeatureOperationOutcome {
  if (terms(context) === undefined) return refuse('feature-not-defined');
  const state = readW3InstitutionState(context.state.world);
  const caseId = caseIdOf(context);
  if (caseId === undefined)
    return read({
      cases: Object.values(state?.insolvency ?? {}).map((entry) => ({
        caseId: entry.record.caseId,
        debtorId: entry.record.debtorId,
        status: entry.record.status,
      })),
    });
  const entry = state?.insolvency?.[caseId];
  if (entry === undefined) return refuse('insolvency:unknown-case');
  const ledger = state?.ledgers?.[entry.record.debtorId];
  return read({
    record: entry.record,
    administratorId: entry.administratorId ?? null,
    claimsCloseAt: entry.claimsCloseAt ?? null,
    votingClosesAt: entry.votingClosesAt ?? null,
    claims: Object.values(entry.claims),
    admitted: admittedClaims(entry).map((claim) => claim.claimId),
    plan: entry.plan ?? null,
    tally: entry.tally ?? null,
    path: entry.path ?? null,
    auctions: entry.auctionIds.map((id) => state?.auctions?.[id]?.reading ?? null),
    distribution: entry.distribution ?? null,
    inventory:
      ledger === undefined
        ? null
        : insolvencyInventoryFromLedger(ledger, context.state.world.clock.now),
  });
}
