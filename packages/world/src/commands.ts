import { asAgentId, asLocationId, type AgentId, type LocationId } from '@aivilization/sim-core';
import type { decideChangePartners, JobPostingWords } from '@aivilization/enterprise';

export type AgentEatPayload = {
  readonly commodityName: string;
  readonly quantity: number;
};

export type AgentConsumePayload = {
  readonly commodityName: string;
  readonly quantity: number;
};

export type AgentMoveToPayload = {
  readonly targetLocationId: LocationId;
  /** How they want to go; absent: the way that costs them least time and money. */
  readonly by?: 'walk' | 'ebike' | 'bus';
  /** The most they pay for it. */
  readonly maxFareCents?: number;
  readonly reason?: string;
};

export type AgentStudyPayload = {
  readonly durationSeconds: number;
  readonly educationRatePerSecond: number;
};

export type AgentSleepPayload = {
  readonly durationSeconds: number;
};

export type AgentSeeDoctorPayload = {
  readonly durationSeconds: number;
};

export type AgentWorkPayload = {
  readonly occupationName: string;
  readonly laborSeconds: number;
  readonly enterpriseId?: string;
  /** firm-production-v1: the firm's recipe this work makes (its stock in, its stock out). */
  readonly recipeId?: string;
};

export type AgentFoundEnterprisePayload = {
  readonly enterpriseId: string;
  readonly name: string;
  readonly occupationName: string;
  readonly initialCapital: number;
  /** Where it does business: the place the founder stands at (a free workplace). */
  readonly placeId?: string;
  /** The trade it is in (an `industryTag` of the town's production table). */
  readonly industryTag?: string;
  /** Opened by several: what they signed (the town writes it from their agreement). */
  readonly partners?: FoundingPartners;
};

/** Who holds what of a firm opened together, who runs it, up to what alone, and who signed. */
export type FoundingPartners = Omit<Parameters<typeof decideChangePartners>[0], 'enterprise'>;

export type AgentJoinEnterprisePayload = {
  readonly enterpriseId: string;
  /** Signed again by one of its staff: they stay, at the wage of now (written by the settlement). */
  readonly newTerms?: true;
  /** Its owner signed for them. */
  readonly agreed?: true;
};

/** firm-production-v1: what the firm's work makes from now on (a recipe of its trade). */
export type AgentSetProductionLinePayload = {
  readonly enterpriseId: string;
  readonly recipeId: string;
};

export type AgentFundEnterprisePayload = {
  readonly enterpriseId: string;
  readonly amount: number;
};

export type AgentCloseEnterprisePayload = {
  readonly enterpriseId: string;
};

export type AgentSetEnterpriseJobPostingPayload = {
  readonly enterpriseId: string;
  readonly wageOffer: number;
  readonly openSlots: number;
  /** What the job is; absent: the firm's own trade. */
  readonly occupationName?: string;
  readonly says?: JobPostingWords;
};

export type AgentLeaveEnterprisePayload = {
  readonly enterpriseId: string;
  /** The time of their contract is over (written by the town); absent: they gave notice. */
  readonly why?: 'term';
  /** What they said with it. */
  readonly words?: string;
};

export type AgentLayoffEnterpriseEmployeePayload = {
  readonly enterpriseId: string;
  readonly employeeAgentId: AgentId;
  /** What the owner said with it. */
  readonly words?: string;
};

export type AgentDepositPayload = {
  readonly amount: number;
};

export type AgentWithdrawPayload = {
  readonly amount: number;
};

export type AgentRequestLoanPayload = {
  readonly amount: number;
};

export type AgentExportCommodityPayload = {
  readonly commodityName: string;
  readonly quantity: number;
  /**
   * Settle the trade on an enterprise's cash and inventory instead of the
   * agent's. The acting agent must own or be employed by the enterprise.
   */
  readonly asEnterpriseId?: string;
};

export type AgentImportCommodityPayload = {
  readonly commodityName: string;
  readonly quantity: number;
  readonly asEnterpriseId?: string;
};

export function assertAgentExportCommodityPayload(payload: unknown): AgentExportCommodityPayload {
  return assertExternalTradePayload(payload, 'AgentExportCommodity');
}

export function assertAgentImportCommodityPayload(payload: unknown): AgentImportCommodityPayload {
  return assertExternalTradePayload(payload, 'AgentImportCommodity');
}

function assertExternalTradePayload(
  payload: unknown,
  commandType: string,
): AgentExportCommodityPayload {
  if (!isRecord(payload)) {
    throw new Error(`${commandType} payload must be an object`);
  }
  const commodityName = payload['commodityName'];
  const quantity = payload['quantity'];
  const asEnterpriseId = payload['asEnterpriseId'];
  assertBoundedNonEmptyString(commodityName, `${commandType} commodityName`, 128);
  assertPositiveFinite(quantity, `${commandType} quantity`);
  assertOptionalEnterpriseId(asEnterpriseId, `${commandType} asEnterpriseId`);
  return {
    commodityName: commodityName.trim(),
    quantity,
    ...(asEnterpriseId === undefined ? {} : { asEnterpriseId: asEnterpriseId.trim() }),
  };
}

export function assertAgentDepositPayload(payload: unknown): AgentDepositPayload {
  return assertBankAmountPayload(payload, 'AgentDeposit');
}

export function assertAgentWithdrawPayload(payload: unknown): AgentWithdrawPayload {
  return assertBankAmountPayload(payload, 'AgentWithdraw');
}

export function assertAgentRequestLoanPayload(payload: unknown): AgentRequestLoanPayload {
  return assertBankAmountPayload(payload, 'AgentRequestLoan');
}

function assertBankAmountPayload(
  payload: unknown,
  commandType: string,
): { readonly amount: number } {
  if (!isRecord(payload)) {
    throw new Error(`${commandType} payload must be an object`);
  }
  const amount = payload['amount'];
  assertPositiveFinite(amount, `${commandType} amount`);
  return { amount };
}

export type AgentGiveResourcePayload = {
  readonly targetAgentId: AgentId;
  readonly commodityName: string;
  readonly quantity: number;
  readonly note?: string;
};

export type AgentApplyJobPayload = {
  readonly occupationName: string;
};

export type AgentApplyEducationExamPayload = {
  readonly targetLevel: number;
};

export type AgentUpgradeResidentialTierPayload = {
  readonly targetResidentialTier: number;
  /** The family who live with them; whoever of these lives elsewhere is passed over. */
  readonly housemateIds?: readonly string[];
};

export type AgentChooseResidencePayload = {
  readonly locationId: LocationId;
};

export type AdvanceSimulationTimePayload = {
  readonly deltaMs: number;
};

export function assertAgentEatPayload(payload: unknown): AgentEatPayload {
  if (!isRecord(payload)) {
    throw new Error('AgentEat payload must be an object');
  }
  const commodityName = payload['commodityName'];
  const quantity = payload['quantity'];
  if (typeof commodityName !== 'string' || commodityName.trim().length === 0) {
    throw new Error('AgentEat commodityName must not be empty');
  }
  assertPositiveFinite(quantity, 'AgentEat quantity');

  return {
    commodityName,
    quantity,
  };
}

export function assertAgentConsumePayload(payload: unknown): AgentConsumePayload {
  if (!isRecord(payload)) {
    throw new Error('AgentConsume payload must be an object');
  }
  const commodityName = payload['commodityName'];
  const quantity = payload['quantity'];
  assertBoundedNonEmptyString(commodityName, 'AgentConsume commodityName', 128);
  assertPositiveFinite(quantity, 'AgentConsume quantity');
  return { commodityName: commodityName.trim(), quantity };
}

export function assertAgentMoveToPayload(payload: unknown): AgentMoveToPayload {
  if (!isRecord(payload)) {
    throw new Error('AgentMoveTo payload must be an object');
  }
  const targetLocationId = payload['targetLocationId'];
  const { reason, by, maxFareCents } = payload;
  if (typeof targetLocationId !== 'string' || targetLocationId.trim().length === 0) {
    throw new Error('AgentMoveTo targetLocationId must not be empty');
  }
  if (reason !== undefined && (typeof reason !== 'string' || reason.trim().length === 0)) {
    throw new Error('AgentMoveTo reason must not be empty');
  }
  if (by !== undefined && by !== 'walk' && by !== 'ebike' && by !== 'bus') {
    throw new Error('AgentMoveTo by must be walk, ebike or bus');
  }
  if (
    maxFareCents !== undefined &&
    !(typeof maxFareCents === 'number' && Number.isFinite(maxFareCents) && maxFareCents >= 0)
  ) {
    throw new Error('AgentMoveTo maxFareCents must not be negative');
  }
  return {
    targetLocationId: asLocationId(targetLocationId),
    ...(by === undefined ? {} : { by }),
    ...(maxFareCents === undefined ? {} : { maxFareCents }),
    ...(reason === undefined ? {} : { reason: reason.trim() }),
  };
}

export function assertAgentStudyPayload(payload: unknown): AgentStudyPayload {
  if (!isRecord(payload)) {
    throw new Error('AgentStudy payload must be an object');
  }
  const durationSeconds = payload['durationSeconds'];
  const educationRatePerSecond = payload['educationRatePerSecond'];
  assertNonNegativeFinite(durationSeconds, 'AgentStudy durationSeconds');
  assertNonNegativeFinite(educationRatePerSecond, 'AgentStudy educationRatePerSecond');

  return {
    durationSeconds,
    educationRatePerSecond,
  };
}

export function assertAgentSleepPayload(payload: unknown): AgentSleepPayload {
  if (!isRecord(payload)) {
    throw new Error('AgentSleep payload must be an object');
  }
  const durationSeconds = payload['durationSeconds'];
  assertNonNegativeFinite(durationSeconds, 'AgentSleep durationSeconds');

  return {
    durationSeconds,
  };
}

export function assertAgentSeeDoctorPayload(payload: unknown): AgentSeeDoctorPayload {
  if (!isRecord(payload)) {
    throw new Error('AgentSeeDoctor payload must be an object');
  }
  const durationSeconds = payload['durationSeconds'];
  assertNonNegativeFinite(durationSeconds, 'AgentSeeDoctor durationSeconds');

  return {
    durationSeconds,
  };
}

export function assertAgentWorkPayload(payload: unknown): AgentWorkPayload {
  if (!isRecord(payload)) {
    throw new Error('AgentWork payload must be an object');
  }
  const occupationName = payload['occupationName'];
  const laborSeconds = payload['laborSeconds'];
  const enterpriseId = payload['enterpriseId'];
  if (typeof occupationName !== 'string' || occupationName.trim().length === 0) {
    throw new Error('AgentWork occupationName must not be empty');
  }
  assertPositiveFinite(laborSeconds, 'AgentWork laborSeconds');
  assertOptionalEnterpriseId(enterpriseId, 'AgentWork enterpriseId');
  const recipeId = payload['recipeId'];
  if (recipeId !== undefined) assertBoundedNonEmptyString(recipeId, 'AgentWork recipeId', 96);

  return {
    occupationName,
    laborSeconds,
    ...(enterpriseId === undefined ? {} : { enterpriseId: enterpriseId.trim() }),
    ...(typeof recipeId === 'string' ? { recipeId: recipeId.trim() } : {}),
  };
}

export function assertAgentFoundEnterprisePayload(payload: unknown): AgentFoundEnterprisePayload {
  if (!isRecord(payload)) {
    throw new Error('AgentFoundEnterprise payload must be an object');
  }
  const enterpriseId = payload['enterpriseId'];
  const name = payload['name'];
  const occupationName = payload['occupationName'];
  const initialCapital = payload['initialCapital'];
  assertEnterpriseId(enterpriseId, 'AgentFoundEnterprise enterpriseId');
  assertBoundedNonEmptyString(name, 'AgentFoundEnterprise name', 160);
  assertBoundedNonEmptyString(occupationName, 'AgentFoundEnterprise occupationName', 128);
  assertNonNegativeFinite(initialCapital, 'AgentFoundEnterprise initialCapital');
  const placeId = payload['placeId'];
  const industryTag = payload['industryTag'];
  const partners = payload['partners'];
  if (placeId !== undefined)
    assertBoundedNonEmptyString(placeId, 'AgentFoundEnterprise placeId', 96);
  if (industryTag !== undefined)
    assertBoundedNonEmptyString(industryTag, 'AgentFoundEnterprise industryTag', 64);
  return {
    enterpriseId: enterpriseId.trim(),
    name: name.trim(),
    occupationName: occupationName.trim(),
    initialCapital,
    ...(typeof placeId === 'string' ? { placeId: placeId.trim() } : {}),
    ...(typeof industryTag === 'string' ? { industryTag: industryTag.trim() } : {}),
    ...(isRecord(partners) ? { partners: partners as FoundingPartners } : {}),
  };
}

export function assertAgentSetProductionLinePayload(
  payload: unknown,
): AgentSetProductionLinePayload {
  if (!isRecord(payload)) throw new Error('AgentSetProductionLine payload must be an object');
  const enterpriseId = payload['enterpriseId'];
  const recipeId = payload['recipeId'];
  assertEnterpriseId(enterpriseId, 'AgentSetProductionLine enterpriseId');
  assertBoundedNonEmptyString(recipeId, 'AgentSetProductionLine recipeId', 96);
  return {
    enterpriseId: enterpriseId.trim(),
    recipeId: recipeId.trim(),
  };
}

export function assertAgentJoinEnterprisePayload(payload: unknown): AgentJoinEnterprisePayload {
  if (!isRecord(payload)) {
    throw new Error('AgentJoinEnterprise payload must be an object');
  }
  const enterpriseId = payload['enterpriseId'];
  assertEnterpriseId(enterpriseId, 'AgentJoinEnterprise enterpriseId');
  return {
    enterpriseId: enterpriseId.trim(),
    ...(payload['newTerms'] === true ? { newTerms: true } : {}),
    ...(payload['agreed'] === true ? { agreed: true } : {}),
  };
}

export function assertAgentFundEnterprisePayload(payload: unknown): AgentFundEnterprisePayload {
  if (!isRecord(payload)) {
    throw new Error('AgentFundEnterprise payload must be an object');
  }
  const enterpriseId = payload['enterpriseId'];
  const amount = payload['amount'];
  assertEnterpriseId(enterpriseId, 'AgentFundEnterprise enterpriseId');
  assertPositiveFinite(amount, 'AgentFundEnterprise amount');
  return { enterpriseId: enterpriseId.trim(), amount };
}

export function assertAgentCloseEnterprisePayload(payload: unknown): AgentCloseEnterprisePayload {
  if (!isRecord(payload)) {
    throw new Error('AgentCloseEnterprise payload must be an object');
  }
  const enterpriseId = payload['enterpriseId'];
  assertEnterpriseId(enterpriseId, 'AgentCloseEnterprise enterpriseId');
  return { enterpriseId: enterpriseId.trim() };
}

export function assertAgentSetEnterpriseJobPostingPayload(
  payload: unknown,
): AgentSetEnterpriseJobPostingPayload {
  if (!isRecord(payload)) {
    throw new Error('AgentSetEnterpriseJobPosting payload must be an object');
  }
  const enterpriseId = payload['enterpriseId'];
  const wageOffer = payload['wageOffer'];
  const openSlots = payload['openSlots'];
  assertEnterpriseId(enterpriseId, 'AgentSetEnterpriseJobPosting enterpriseId');
  assertPositiveFinite(wageOffer, 'AgentSetEnterpriseJobPosting wageOffer');
  assertNonNegativeInteger(openSlots, 'AgentSetEnterpriseJobPosting openSlots');
  const occupationName = payload['occupationName'];
  if (occupationName !== undefined)
    assertBoundedNonEmptyString(occupationName, 'AgentSetEnterpriseJobPosting occupationName', 100);
  const given = isRecord(payload['says']) ? payload['says'] : {};
  const says: Record<string, string> = {};
  for (const [name, most] of [
    ['workFrom', 5],
    ['workUntil', 5],
    ['words', 400],
  ] as const) {
    const said = given[name];
    if (said === undefined) continue;
    assertBoundedNonEmptyString(said, `AgentSetEnterpriseJobPosting ${name}`, most);
    says[name] = said.trim();
  }
  return {
    enterpriseId: enterpriseId.trim(),
    wageOffer,
    openSlots,
    ...(occupationName === undefined ? {} : { occupationName: occupationName.trim() }),
    ...(Object.keys(says).length === 0 ? {} : { says }),
  };
}

export function assertAgentLeaveEnterprisePayload(payload: unknown): AgentLeaveEnterprisePayload {
  if (!isRecord(payload)) {
    throw new Error('AgentLeaveEnterprise payload must be an object');
  }
  const enterpriseId = payload['enterpriseId'];
  assertEnterpriseId(enterpriseId, 'AgentLeaveEnterprise enterpriseId');
  return {
    enterpriseId: enterpriseId.trim(),
    ...(payload['why'] === 'term' ? { why: 'term' } : {}),
    ...wordsIn(payload),
  };
}

function wordsIn({ words }: Readonly<Record<string, unknown>>): { readonly words?: string } {
  if (words === undefined) return {};
  assertBoundedNonEmptyString(words, 'words', 400);
  return { words: words.trim() };
}

export function assertAgentLayoffEnterpriseEmployeePayload(
  payload: unknown,
): AgentLayoffEnterpriseEmployeePayload {
  if (!isRecord(payload)) {
    throw new Error('AgentLayoffEnterpriseEmployee payload must be an object');
  }
  const enterpriseId = payload['enterpriseId'];
  const employeeAgentId = payload['employeeAgentId'];
  assertEnterpriseId(enterpriseId, 'AgentLayoffEnterpriseEmployee enterpriseId');
  assertBoundedNonEmptyString(
    employeeAgentId,
    'AgentLayoffEnterpriseEmployee employeeAgentId',
    128,
  );
  return {
    enterpriseId: enterpriseId.trim(),
    employeeAgentId: asAgentId(employeeAgentId.trim()),
    ...wordsIn(payload),
  };
}

export function assertAgentGiveResourcePayload(payload: unknown): AgentGiveResourcePayload {
  if (!isRecord(payload)) {
    throw new Error('AgentGiveResource payload must be an object');
  }
  const targetAgentId = payload['targetAgentId'];
  const commodityName = payload['commodityName'];
  const quantity = payload['quantity'];
  const note = payload['note'];
  if (typeof targetAgentId !== 'string' || targetAgentId.trim().length === 0) {
    throw new Error('AgentGiveResource targetAgentId must not be empty');
  }
  if (typeof commodityName !== 'string' || commodityName.trim().length === 0) {
    throw new Error('AgentGiveResource commodityName must not be empty');
  }
  assertPositiveFinite(quantity, 'AgentGiveResource quantity');
  if (note !== undefined && (typeof note !== 'string' || note.trim().length === 0)) {
    throw new Error('AgentGiveResource note must not be empty');
  }
  return {
    targetAgentId: asAgentId(targetAgentId.trim()),
    commodityName: commodityName.trim(),
    quantity,
    ...(note === undefined ? {} : { note: note.trim() }),
  };
}

export function assertAgentApplyJobPayload(payload: unknown): AgentApplyJobPayload {
  if (!isRecord(payload)) {
    throw new Error('AgentApplyJob payload must be an object');
  }
  const occupationName = payload['occupationName'];
  if (typeof occupationName !== 'string' || occupationName.trim().length === 0) {
    throw new Error('AgentApplyJob occupationName must not be empty');
  }

  return {
    occupationName,
  };
}

export function assertAgentApplyEducationExamPayload(
  payload: unknown,
): AgentApplyEducationExamPayload {
  if (!isRecord(payload)) {
    throw new Error('AgentApplyEducationExam payload must be an object');
  }
  const targetLevel = payload['targetLevel'];
  if (typeof targetLevel !== 'number' || !Number.isInteger(targetLevel)) {
    throw new Error('AgentApplyEducationExam targetLevel must be an integer');
  }

  return { targetLevel };
}

export function assertAgentUpgradeResidentialTierPayload(
  payload: unknown,
): AgentUpgradeResidentialTierPayload {
  if (!isRecord(payload)) {
    throw new Error('AgentUpgradeResidentialTier payload must be an object');
  }
  const targetResidentialTier = payload['targetResidentialTier'];
  assertPositiveInteger(targetResidentialTier, 'AgentUpgradeResidentialTier targetResidentialTier');

  const housemateIds = payload['housemateIds'];
  if (housemateIds === undefined) return { targetResidentialTier };
  if (!Array.isArray(housemateIds) || housemateIds.some((id) => typeof id !== 'string'))
    throw new Error('AgentUpgradeResidentialTier housemateIds must be resident IDs');
  return { targetResidentialTier, housemateIds: housemateIds as readonly string[] };
}

export function assertAgentChooseResidencePayload(payload: unknown): AgentChooseResidencePayload {
  if (!isRecord(payload)) {
    throw new Error('AgentChooseResidence payload must be an object');
  }
  const locationId = payload['locationId'];
  if (typeof locationId !== 'string' || locationId.trim().length === 0) {
    throw new Error('AgentChooseResidence locationId must not be empty');
  }
  return { locationId: asLocationId(locationId.trim()) };
}

export function assertAdvanceSimulationTimePayload(payload: unknown): AdvanceSimulationTimePayload {
  if (!isRecord(payload)) {
    throw new Error('AdvanceSimulationTime payload must be an object');
  }
  const deltaMs = payload['deltaMs'];
  assertNonNegativeFinite(deltaMs, 'AdvanceSimulationTime deltaMs');

  return {
    deltaMs,
  };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertPositiveFinite(value: unknown, name: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be positive`);
  }
}

function assertPositiveInteger(value: unknown, name: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
}

function assertNonNegativeInteger(value: unknown, name: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative integer`);
  }
}

function assertNonNegativeFinite(value: unknown, name: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be non-negative`);
  }
}

function assertBoundedNonEmptyString(
  value: unknown,
  name: string,
  maximumLength: number,
): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${name} must not be empty`);
  }
  if (value.trim().length > maximumLength) {
    throw new Error(`${name} must not exceed ${maximumLength} characters`);
  }
}

function assertOptionalEnterpriseId(
  value: unknown,
  name: string,
): asserts value is string | undefined {
  if (value === undefined) {
    return;
  }
  assertEnterpriseId(value, name);
}

function assertEnterpriseId(value: unknown, name: string): asserts value is string {
  assertBoundedNonEmptyString(value, name, 128);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value)) {
    throw new Error(`${name} contains unsupported characters`);
  }
}
