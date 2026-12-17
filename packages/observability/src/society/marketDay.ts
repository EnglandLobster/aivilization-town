/**
 * Read-only market-day facts for the fishbowl export (`society-observation-v1.marketDay` and
 * `town-atlas-v1.marketDay`). Derived only from the definition's calendar terms and committed
 * market/festival crowd facts; absent on towns without the market-calendar clause.
 */
export type SocietyMarketDayCrowdCounts = {
  readonly marketDayExpected: number;
  readonly marketDayServed: number;
  readonly festivalExpected: number;
  readonly festivalServed: number;
};

export type SocietyMarketDayFestival = {
  readonly festivalId: string;
  readonly name: string;
  readonly phase: 'before' | 'day' | 'after' | 'upcoming';
  readonly dateSolar: string;
  readonly dateLunar: string;
  readonly daysUntil: number;
  readonly dayOffset: number;
  readonly demandMultiplierBps: number;
  readonly shoppersPerDay: number;
  readonly typicalHouseholdSpendCents: number;
  readonly categories: readonly {
    readonly id: string;
    readonly label: string;
    readonly spendShareBps: number;
    readonly goods: readonly string[];
  }[];
};

export type SocietyMarketDay = {
  readonly dayIndex: number;
  readonly dayNumber: number;
  readonly solarDate: string;
  readonly lunarText: string;
  readonly isMarketDay: boolean;
  readonly marketPlaces: readonly string[];
  readonly stallFeeCents: number;
  readonly usualDayCrowd: number;
  readonly marketDayCrowd: number;
  readonly openStalls: number;
  readonly stallPlaces?: readonly string[];
  readonly nextMarketDay?: {
    readonly dayIndex: number;
    readonly dayNumber: number;
    readonly lunarText: string;
    readonly daysUntil: number;
  };
  readonly crowd: {
    readonly today: SocietyMarketDayCrowdCounts;
    readonly yesterday: SocietyMarketDayCrowdCounts;
  };
  readonly festival?: SocietyMarketDayFestival;
  readonly nextFestival?: SocietyMarketDayFestival;
};
