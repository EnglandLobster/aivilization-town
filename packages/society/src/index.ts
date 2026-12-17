export * from './physicalHousingRest';
export * from './housingOccupancy';
export * from './housingInstitution';
export * from './housingChoice';
export * from './education';
export * from './educationSystem';
export * from './educationExam';
export * from './calendar';
export * from './collectiveAction';
export * from './conditions';
export * from './consumption';
export * from './discourse';
export * from './definitionAudit';
export * from './healthcare';
export * from './moodIllness';
export * from './mealExperienceV2';
export * from './householdLedger';
export * from './governance';
export * from './landValue';
export * from './lifecycle';
export * from './migration';
export * from './lifestyle';
export * from './occupation-catalog';
export * from './occupation';
export * from './physiology';
export * from './elapsedPhysiology';
export * from './residentRest';
export * from './sessionRetention';
export * from './elapsedStudy';
export * from './residentLabor';
export * from './publicBudget';
export * from './recruitment';
export * from './residential';
export * from './residence';
export * from './housingConstruction';
export * from './serviceQuality';
export * from './social';
export * from './activity';
export * from './skillTiers';
export * from './skillTier';
export * from './tax';
export * from './wage';
export * from './welfare';
export * from './wellbeing';

export type SocietyModuleStatus = {
  readonly packageName: '@aivilization/society';
  readonly owns: 'education-occupation-relationships';
};

export * from './residentRhythm';
export * from './productivePhysiology';
export * from './educationAuthority';

export * from './publicLabor';
export * from './publicLaborBody';

export * from './publicEmployment';

export * from './residentSuccessionModel';
export * from './residentSuccession';
export * from './successionControlExecutionModel';
export * from './successionControlExecution';

export * from './residentAdmission';
export * from './residentImmigration';
export * from './residentVitality';

export * from './openLabor';

export * from './publicRelief';

export * from './publicTransit';
export * from './publicServices';
export * from './publicServiceProvision';
export * from './townLogistics';
export * from './townTerms';
export * from './lifeCourse';
export * from './skillTiersV2';
export * from './visitors';
export * from './visitors/index';
export * from './leisure';
export * from './interruptPreferences';
export * from './attributes/attributeReveal';
export * from './attributes/attributeExperience';

export * from './exposure';

export * from './injury';

// W2b contract and monthly law: craft mastery inside a certificate tier.
export * from './mastery';
export * from './mastery/index';

// W3 Wave 0 contracts: cross-district lines, migrant labour access and naturalization.
export * from './transit/crossDistrictTransit';
export * from './migrantLabor';
export * from './naturalization/index';

// W4 Wave 0 contract (block Ⅱ): tiered public services (care and schooling tiers as data).
export * from './publicServices/contracts';
// W4 block Ⅱ: the decisions of tiered care and schooling.
export * from './publicServices/tiers';

// W5 Wave 0 contract (block Ⅱ): inter-town migration.
export * from './migration/contracts';
