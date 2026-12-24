export const TOWN_WEATHER_KINDS = [
  'sunny',
  'cloudy',
  'windy',
  'rainy',
  'stormy',
  'snowy',
  'foggy',
] as const;

export type TownWeatherKind = (typeof TOWN_WEATHER_KINDS)[number];
