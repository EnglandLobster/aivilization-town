export * from './physicalHousingRest';
export * from './outsideValvePolicy';
export * from './openLabor';
export * from './housingOccupancy';
export * from './residentImmigration';
export * from './outsideTrader';
export * from './townSafeguards';
export * from './residentVitality';
export * from './residentEstate';
export * from './publicHousing';
export * from './housingChoice';
export * from './agentActions';
export * from './agentActionsW1';
export * from './bulletin';
export * from './commands';
export * from './conflict';
export * from './credit';
export * from './events';
export * from './enterprise';
export * from './economicPolicies';
export * from './matters';
export * from './areas';
export * from './projection';
export * from './mood';
export * from './policyReadViews';
export * from './regionalMarkets';
export * from './renewableResources';
export * from './serviceQuality';
export * from './spatial';
export { countAgentsAtLocation, countTransitReservations } from './locationOccupancy';
export * from './townRoadNetwork';
export * from './streetFootfall';
export * from './townPulse';
export * from './weather';

export type WorldModuleStatus = {
  readonly packageName: '@aivilization/world';
  readonly owns: 'server-authoritative-command-event-projection';
};

export * from './accountingFacts';
export * from './residentCommerce';
export * from './residentParticipation';
export * from './residentRestTime';
export * from './residentRest';
export * from './residentTimeSettlement';
export * from './worldEventBatch';
export * from './w1Events';
export * from './w1Ports';
export * from './w1Applier';
export * from './w1Terms';
export * from './useSpace';
export * from './ports';
export * from './processSessionPort';
export * from './handlers/productionProcess';
export * from './projectionReducers/registry';
export * from './projectionDraft';
export * from './handlers/w1Slots';
export * from './handlers/landTenure';
export * from './handlers/sectorTax';
export * from './handlers/skillTiers';
export * from './handlers/reports';
export * from './handlers/diningService';
export {
  clinicOnCallRoster,
  clinicStaffOnDuty,
  commoditySatietyRecovery,
} from './handlers/physiology';
export * from './residentStudy';
export * from './residentStudyModel';
export * from './residentLabor';
export * from './residentLaborModel';

export * from './residentCommonAccounts';

export * from './residentMaterials';

export * from './residentPremises';
export * from './premisesAccess';
export * from './residentFacilityUse';
export * from './townFacilities';
export * from './handlers/builtStock';
export * from './handlers/utilityNetwork';
export * from './handlers/wasteStock';
export * from './handlers/environmentField';
export * from './bApplier';
export * from './uApplier';
export * from './vApplier';
export * from './handlers/visitors';
export * from './handlers/pensionTransfers';
export * from './handlers/sectorSubsidy';

export * from './residentPublicGovernance';

export {
  enableResidentExtractionEvent,
  assertResidentExtractionCompatibility,
} from './residentExtraction';
export * from './productiveEmployment';
export * from './productiveEmploymentModel';
export { productionEmployer } from './productiveCompensation';
export * from './educationAuthority';

export * from './productiveWages';

export * from './townCatalogs';
export * from './publicLabor';
export * from './publicLaborModel';

export * from './enterpriseControl';
export { enablePublicEmploymentEvent, publicEmploymentWorldPolicies } from './publicEmployment';

export * from './resourcePrincipals';
export * from './materialCommandCodec';
export * from './principalCollectivePort';

export * from './premisesPrincipals';
export * from './premisesPrincipalCommandCodec';

export { hasEnterprisePrincipalAssets } from './principalResourceObligations';

export * from './residentExitPreservation';

export * from './residentExitCapture';

export * from './residentEstateCredit';
export * from './residentSuccession';
export * from './residentSuccessionResources';
export * from './householdCareTransfer';
export * from './residentHouseholdSuccession';

export * from './residentAdmission';

export * from './laborCompensationSource';

export * from './residentEmploymentDeparture';
export * from './publicPayment';
export * from './publicOffices';
export * from './publicRelief';
export * from './publicTransit';
export * from './publicServices';
export * from './residentLogistics';
export * from './publicCourts';
export * from './agreementSettlement';
export * from './clinicCare';
export * from './publicInfra';
export * from './residencePermit';
export * from './residentEstateTitles';
export * from './townDefinition';
export * from './definitionAudit';
export * from './definitionAuditV2';
export * from './handlers/hazard';
export * from './handlers/insurance';
export * from './handlers/statistics';
export * from './handlers/outsidePort';
export * from './handlers/lifeCourse';
export * from './handlers/definitionTransfers';
export * from './townSpatial';
export * from './townFounding';
export * from './townPopulation';
export * from './townInstitutions';
export * from './townFeatures';
export * from './townScale';
export * from './w2aEvents';
export * from './w2Terms';
export * from './w2aPorts';
export * from './w2bEvents';
export * from './w2bTerms';
export * from './w2bCommerceTerms';
export * from './w2bCommerceEvents';
export * from './w2bCommerceApplier';
export * from './handlers/commerceFreedom';
export * from './w2bProjection';
export * from './handlers/research';
export * from './handlers/mastery';
export * from './applierRegistry';
export * from './worldAppliers';
export * from './kApplier';
export * from './handlers/attributes';
export * from './definitionAuditV3';
export * from './gApplier';
export * from './handlers/charter';
export * from './handlers/charterCommonAccounts';
export * from './handlers/charterPorts';
export * from './hApplier';
export * from './handlers/skillTiersV2';
export * from './handlers/partnership';
export * from './handlers/lowCashReminder';
export * from './cApplier';
export * from './handlers/presenceServiceV2';
export * from './handlers/householdDurables';

// W2b block 2: adjudication and commons handlers, real port bindings and the optional sidecar.
export * from './handlers/commons';
export * from './w2bSidecar';
export { applyW2bCommonsEvent } from './w2bCommonsApplier';

// W3 Wave 0 contracts and the three block applier seams.
export * from './w3Events';
export * from './w3Terms';
export * from './w3Ports';
export { applyW3InstitutionEvent } from './w3InstitutionApplier';
// W3 block Ⅰ: the institutions sidecar, handlers and port bindings.
export { W3_INSTITUTION_EVENT_TYPES } from './w3InstitutionApplier';
export * from './w3InstitutionSidecar';
export * from './w3InstitutionPortBindings';
export * from './handlers/custody';
export * from './handlers/insolvency';
export * from './handlers/claims';
export * from './handlers/constitution';
export * from './handlers/publicDebt';
export { applyW3PropertyEvent } from './w3PropertyApplier';
// W3 block Ⅱ: its slice, additive events, handlers and port bindings.
export * from './w3PropertyApplierState';
export * from './w3PropertyEvents';
export * from './w3PropertyPortBindings';
// W3.F: every block's real port bindings composed over one projection and definition.
export * from './w3PortBindings';
export * from './handlers/property';
export * from './handlers/landGrant';
export * from './handlers/permits';
export * from './handlers/composite';
export * from './handlers/patents';
export * from './handlers/franchise';
// W3.F: the judicial sale of real property across blocks Ⅰ and Ⅱ.
export * from './handlers/judicialPropertySale';
export { applyW3CityEvent } from './w3CityApplier';
// W3 block Ⅲ (city): districts, transit, diffusion, carriage, migrants, naturalization.
export * from './handlers/districts';
export * from './handlers/cityEvents';
export * from './handlers/transit';
export * from './handlers/diffusion';
export * from './handlers/carriage';
export * from './handlers/migrants';
export * from './handlers/naturalization';

// W4 Wave 0 contracts, ports and the two block barrels (RFC W4 §6 S3–S5, S17). Blocks add exports
// only to their own barrel (`w4Banking.ts`, `w4Metro.ts`); this index does not change during W4.
export * from './w4Events';
export * from './w4Terms';
export * from './w4Ports';
export * from './w4PortBindings';
export * from './w4Banking';
export * from './w4Metro';
// W5 Wave 0 contracts, ports and the two block barrels (RFC W5 §6 S1–S6, S17). Blocks add exports
// only to their own barrel (`interTownTrade.ts`, `interTownMigration.ts`); this index does not change
// during W5.
export * from './civTerms';
export * from './gen2Terms';
export * from './industryTerms';
export * from './interTownEvents';
export * from './civilizationDefinition';
export * from './civPresence';
export * from './w5Ports';
export * from './interTownTrade';
export * from './handlers/interTownTradeV2';
export * from './interTownMigration';
export * from './procurement';
export {
  applyEnterpriseOrgEvent,
  ENTERPRISE_DELEGATED_AUDIT_LIMIT,
  makeEnterpriseOrgEvent,
  PIECE_BONUS_SETTLED_LIMIT,
  readEnterpriseDelegatedAudit,
  readEnterpriseDelegatedAuditFor,
  readEnterprisePieceBonusSettled,
  readStandingSupplyAlerts,
  readStandingSupplyContracts,
  STANDING_SUPPLY_ALERT_LIMIT,
  type EnterpriseDelegatedActionRecordedPayload,
  type EnterprisePieceBonusPaidPayload,
  type StandingSupplyContractAlertedPayload,
  type StandingSupplyContractSettledPayload,
  type StandingSupplyContractUpdatedPayload,
} from './enterpriseOrg';
export {
  applyEnterprisePolicyEvent,
  closeEnterpriseRefusal,
  enterpriseRestockAlertKey,
  fundEnterpriseRefusal,
  handleSetEnterpriseOperatingPolicyCommand,
  hasActiveFormalEmployment,
  joinEnterpriseRefusal,
  payDividendRefusal,
  postEnterpriseJobRefusal,
  readEnterpriseRestockAlerts,
  validateEnterprisePlaceBinding,
  type EnterpriseAutoRestockAlertReason,
  type EnterpriseAutoRestockAlertedPayload,
  type EnterpriseOperatingPolicyUpdatedPayload,
  type OrphanJobClearedPayload,
  type SetEnterpriseOperatingPolicyResult,
} from './handlers/enterprise';
export { resolveEnterpriseTradingPlaceId, unplacedStartupFallbackPlace } from './townFacilities';
export {
  townBankDepositRefusal,
  townBankLoanEligibility,
  townBankRepayDefaultedLoanRefusal,
  townBankWithdrawableCents,
  townBankWithdrawRefusal,
} from './handlers/credit';
export { resolveSleepRecoveryMultiplier } from './handlers/physiology';
export * from './firmProduction';
export * from './standingCrops';
export * from './outwork';
export * from './leisure';
export * from './leisureEvents';
export * from './townRules';
export * from './onlineTrade';
export * from './logistics';
export * from './marketCalendar';
export * from './outsiderFlow';
export * from './stateOwned';
export * from './publicAppointments';

export * from './industryEvents';
export * from './industryProjection';
export * from './industryInventory';
export * from './handlers/industry';
export * from './serviceEvents';
export * from './serviceProjection';

export * from './associativeRecall';
export * from './goodsAccounts';
export * from './demandCallEvents';
export * from './demandCallProjection';
export * from './handlers/demandCalls';

export * from './industryFactoryModel';
export * from './industryFactoryEvents';
export * from './industryFactory';
