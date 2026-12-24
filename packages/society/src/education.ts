export type EducationInvestmentInventory = Readonly<Record<string, number>>;

export type EducationInvestmentPolicy = {
  readonly currencyCostPerHour: number;
  readonly inventoryCostsPerHour: EducationInvestmentInventory;
};
