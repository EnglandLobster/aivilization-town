/**
 * W4 block Ⅱ's `feature.invoke` runner: the 15 metro operations (RFC W4 §6 操作).
 *
 * `w4FeatureOperations.ts` dispatches here only after the town's manifest enabled the operation's
 * key. Each operation parses its payload, reads committed state, calls the owning `world` handler
 * and returns a refusal, a read or one commit's effects; a malformed or unauthorised call is refused
 * by a stable name and commits nothing. No direct function and no tool is added: every act is an
 * operation of `feature.invoke` / `town feature`. A name outside this block's catalog returns
 * `undefined`.
 */
import { reasonOfError } from '@aivilization/sim-core';
import {
  branchNetworkOf,
  branchReportOf,
  districtBudgetReading,
  fiscalLedgerReading,
  handleBranchCloseCommand,
  handleBranchManagerCommand,
  handleBranchOpenCommand,
  handleBranchReceiveCommand,
  handleBranchTransferCommand,
  handleDistrictActCommand,
  handleSchoolEnrollCommand,
  handleServiceAdmitCommand,
  handleServiceDischargeCommand,
  handleServiceReferCommand,
  handleTaxPayCommand,
  servicesDirectory,
  taxStatementOf,
  taxpayersOf,
  type W4MetroTerms,
} from '@aivilization/world';
import type { FeatureOperationContext, FeatureOperationOutcome } from './featureOperations';
import {
  isAmount,
  isName,
  isPositive,
  isRecord,
  outcomeOf,
  read,
  refuse,
  w3Command,
} from './institutions/context';
import { W4_METRO_FEATURE_OPERATION_KEYS, type W4MetroFeatureOperation } from './w4MetroCatalog';

export function isW4MetroFeatureOperation(name: string): name is W4MetroFeatureOperation {
  return Object.hasOwn(W4_METRO_FEATURE_OPERATION_KEYS, name);
}

const PERIOD = /^\d{4}-\d{2}$/u;

function metroOf(context: FeatureOperationContext): W4MetroTerms | undefined {
  return context.definition.w4?.metro;
}

function optionalPeriod(value: unknown): string | undefined | null {
  if (value === undefined) return undefined;
  return typeof value === 'string' && PERIOD.test(value) ? value : null;
}

// --- tax-collection-v1 -------------------------------------------------------------------------

function taxStatement(context: FeatureOperationContext): FeatureOperationOutcome {
  if (metroOf(context)?.tax === undefined) return refuse('tax:not-configured');
  const period = optionalPeriod(context.payload.period);
  if (period === null) return refuse('tax:period');
  // Your own statement and those of the enterprises you own; nobody else's.
  const world = context.state.world;
  return read(
    Object.fromEntries(
      taxpayersOf(world, context.actorId).map((taxpayerId) => [
        taxpayerId,
        taxStatementOf(world, taxpayerId, period),
      ]),
    ),
  );
}

function taxPay(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = metroOf(context)?.tax;
  if (terms === undefined) return refuse('tax:not-configured');
  const { assessmentId, amount } = context.payload;
  if (!isName(assessmentId)) return refuse('tax:assessmentId');
  if (amount !== undefined && !isPositive(amount)) return refuse('tax:amount');
  return outcomeOf(
    context,
    'feature.tax-pay',
    handleTaxPayCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms,
      assessmentId,
      ...(amount === undefined ? {} : { amount }),
    }),
  );
}

function taxLedger(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = metroOf(context)?.tax;
  if (terms === undefined) return refuse('tax:not-configured');
  const period = optionalPeriod(context.payload.period);
  if (period === null) return refuse('tax:period');
  return read(fiscalLedgerReading(context.state.world, terms, period));
}

// --- tiered-public-services-v1 -------------------------------------------------------------------

function directory(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = metroOf(context)?.publicServices;
  if (terms === undefined) return refuse('service:not-configured');
  const line = context.payload.line;
  if (line !== undefined && line !== 'care' && line !== 'schooling') return refuse('service:line');
  return read({
    tiers: servicesDirectory(context.state.world, context.definition, terms, line),
    emergencyHealthThreshold: terms.emergencyHealthThreshold,
  });
}

function serviceRefer(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = metroOf(context)?.publicServices;
  if (terms === undefined) return refuse('service:not-configured');
  const { residentId, toTierId } = context.payload;
  if (!isName(residentId)) return refuse('service:residentId');
  if (!isName(toTierId)) return refuse('service:toTierId');
  return outcomeOf(
    context,
    'feature.service-refer',
    handleServiceReferCommand({
      command: w3Command(context),
      projection: context.state.world,
      definition: context.definition,
      terms,
      residentId,
      toTierId,
    }),
  );
}

function serviceAdmit(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = metroOf(context)?.publicServices;
  if (terms === undefined) return refuse('service:not-configured');
  const { residentId, tierId, referralId } = context.payload;
  if (!isName(residentId)) return refuse('service:residentId');
  if (!isName(tierId)) return refuse('service:tierId');
  if (referralId !== undefined && !isName(referralId)) return refuse('service:referralId');
  return outcomeOf(
    context,
    'feature.service-admit',
    handleServiceAdmitCommand({
      command: w3Command(context),
      projection: context.state.world,
      definition: context.definition,
      terms,
      residentId,
      tierId,
      ...(referralId === undefined ? {} : { referralId }),
    }),
  );
}

function serviceDischarge(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = metroOf(context)?.publicServices;
  if (terms === undefined) return refuse('service:not-configured');
  const { episodeId } = context.payload;
  if (!isName(episodeId)) return refuse('service:episodeId');
  return outcomeOf(
    context,
    'feature.service-discharge',
    handleServiceDischargeCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms,
      episodeId,
    }),
  );
}

function schoolEnroll(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = metroOf(context)?.publicServices;
  if (terms === undefined) return refuse('service:not-configured');
  const { tierId, placeId } = context.payload;
  if (!isName(tierId)) return refuse('service:tierId');
  if (!isName(placeId)) return refuse('service:placeId');
  return outcomeOf(
    context,
    'feature.school-enroll',
    handleSchoolEnrollCommand({
      command: w3Command(context),
      projection: context.state.world,
      definition: context.definition,
      terms,
      tierId,
      placeId,
    }),
  );
}

// --- multi-branch-enterprise-v1 -----------------------------------------------------------------

function branchOpen(context: FeatureOperationContext): FeatureOperationOutcome {
  const metro = metroOf(context);
  const terms = metro?.branches;
  if (terms === undefined) return refuse('branch:not-configured');
  const { enterpriseId, premisesId } = context.payload;
  if (!isName(enterpriseId)) return refuse('branch:enterpriseId');
  if (!isName(premisesId)) return refuse('branch:premisesId');
  return outcomeOf(
    context,
    'feature.branch-open',
    handleBranchOpenCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms,
      ...(metro?.tax === undefined ? {} : { tax: metro.tax }),
      enterpriseId,
      placeId: premisesId,
    }),
  );
}

function branchClose(context: FeatureOperationContext): FeatureOperationOutcome {
  if (metroOf(context)?.branches === undefined) return refuse('branch:not-configured');
  const { enterpriseId, branchId } = context.payload;
  if (!isName(enterpriseId)) return refuse('branch:enterpriseId');
  if (!isName(branchId)) return refuse('branch:branchId');
  return outcomeOf(
    context,
    'feature.branch-close',
    handleBranchCloseCommand({
      command: w3Command(context),
      projection: context.state.world,
      enterpriseId,
      branchId,
    }),
  );
}

function branchManager(context: FeatureOperationContext): FeatureOperationOutcome {
  if (metroOf(context)?.branches === undefined) return refuse('branch:not-configured');
  const { enterpriseId, branchId, managerId } = context.payload;
  if (!isName(enterpriseId)) return refuse('branch:enterpriseId');
  if (!isName(branchId)) return refuse('branch:branchId');
  if (!isName(managerId)) return refuse('branch:managerId');
  return outcomeOf(
    context,
    'feature.branch-manager',
    handleBranchManagerCommand({
      command: w3Command(context),
      projection: context.state.world,
      enterpriseId,
      branchId,
      managerId,
    }),
  );
}

function stockLines(
  value: unknown,
): readonly { readonly commodity: string; readonly quantity: number }[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > 32) return undefined;
  const lines: { commodity: string; quantity: number }[] = [];
  for (const line of value) {
    if (!isRecord(line) || !isName(line.commodity) || !isPositive(line.quantity)) return undefined;
    lines.push({ commodity: line.commodity, quantity: line.quantity });
  }
  return lines;
}

function branchTransfer(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = metroOf(context)?.branches;
  if (terms === undefined) return refuse('branch:not-configured');
  const { enterpriseId, fromBranchId, toBranchId, transferId } = context.payload;
  if (!isName(enterpriseId)) return refuse('branch:enterpriseId');
  // Taking delivery of an arrived transfer at the receiving branch.
  if (transferId !== undefined) {
    if (!isName(transferId)) return refuse('branch:transferId');
    return outcomeOf(
      context,
      'feature.branch-transfer',
      handleBranchReceiveCommand({
        command: w3Command(context),
        projection: context.state.world,
        enterpriseId,
        transferId,
      }),
    );
  }
  if (!isName(fromBranchId)) return refuse('branch:fromBranchId');
  if (!isName(toBranchId)) return refuse('branch:toBranchId');
  const lines = stockLines(context.payload.lines);
  if (lines === undefined) return refuse('branch:lines');
  return outcomeOf(
    context,
    'feature.branch-transfer',
    handleBranchTransferCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms,
      enterpriseId,
      fromBranchId,
      toBranchId,
      lines,
    }),
  );
}

function branchReport(context: FeatureOperationContext): FeatureOperationOutcome {
  if (metroOf(context)?.branches === undefined) return refuse('branch:not-configured');
  const { enterpriseId } = context.payload;
  if (!isName(enterpriseId)) return refuse('branch:enterpriseId');
  const world = context.state.world;
  const enterprise = world.enterprises[enterpriseId];
  if (enterprise === undefined) return refuse('branch:unknown-branch');
  const network = branchNetworkOf(world, enterpriseId);
  const mayRead =
    enterprise.ownerAgentId === context.actorId ||
    Object.values(network.branches).some(
      (branch) => branch.closedAt === undefined && branch.managerId === context.actorId,
    );
  // Segment accounts are the enterprise's own books: the owner and its branch managers read them.
  if (!mayRead) return refuse('branch:not-a-branch-manager');
  return read({ enterpriseId, ...branchReportOf(world, enterpriseId) });
}

// --- district-administration-v1 ----------------------------------------------------------------

function districtBudget(context: FeatureOperationContext): FeatureOperationOutcome {
  if (metroOf(context)?.districtAdmin === undefined) return refuse('district:not-configured');
  const { districtId } = context.payload;
  if (!isName(districtId)) return refuse('district:districtId');
  const reading = districtBudgetReading(context.state.world, districtId);
  if (reading === undefined) return refuse('district:no-office');
  return read(reading);
}

function districtAct(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = metroOf(context)?.districtAdmin;
  if (terms === undefined) return refuse('district:not-configured');
  const { officeId, act, subjectId, detail, payeeId, amount } = context.payload;
  if (!isName(officeId)) return refuse('district:officeId');
  if (!isName(act)) return refuse('district:act');
  if (subjectId !== undefined && !isName(subjectId)) return refuse('district:subjectId');
  if (detail !== undefined && (typeof detail !== 'string' || detail.length > 500))
    return refuse('district:detail');
  if (payeeId !== undefined && !isName(payeeId)) return refuse('district:payeeId');
  if (amount !== undefined && (!isAmount(amount) || amount === 0)) return refuse('district:amount');
  return outcomeOf(
    context,
    'feature.district-act',
    handleDistrictActCommand({
      command: w3Command(context),
      projection: context.state.world,
      definition: context.definition,
      terms,
      officeId,
      act,
      ...(subjectId === undefined ? {} : { subjectId }),
      ...(detail === undefined ? {} : { detail }),
      ...(payeeId === undefined ? {} : { payeeId }),
      ...(amount === undefined ? {} : { amount }),
    }),
  );
}

const OPERATIONS: Readonly<
  Record<W4MetroFeatureOperation, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'tax.statement': taxStatement,
  'tax.pay': taxPay,
  'tax.ledger': taxLedger,
  'services.directory': directory,
  'service.refer': serviceRefer,
  'service.admit': serviceAdmit,
  'service.discharge': serviceDischarge,
  'school.enroll': schoolEnroll,
  'branch.open': branchOpen,
  'branch.close': branchClose,
  'branch.manager': branchManager,
  'branch.transfer': branchTransfer,
  'branch.report': branchReport,
  'district.budget': districtBudget,
  'district.act': districtAct,
};

/**
 * Run one metro operation, or `undefined` for a name this block does not own. The dispatch already
 * refused a key the manifest did not enable; a thrown domain error is a refusal, never a partial
 * commit.
 */
export function runW4MetroFeatureOperation(
  operation: string,
  context: FeatureOperationContext,
): FeatureOperationOutcome | undefined {
  if (!isW4MetroFeatureOperation(operation)) return undefined;
  try {
    return OPERATIONS[operation](context);
  } catch (error) {
    return {
      kind: 'refused',
      reason: reasonOfError(error),
    };
  }
}
