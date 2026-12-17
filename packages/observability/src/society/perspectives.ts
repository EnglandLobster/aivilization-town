/** Small, typed observer extracts. Never serialize an event payload or a model request. */
export type TownIncident = {
  commit: number;
  at: number;
  topic: '人生' | '案件' | '买卖' | '驿站' | '酒席' | '聚会' | '赶集' | '记录';
  title: string;
  people: string[];
  location?: string;
  milestone?: true;
};
export type TownScene = {
  location: string;
  title: string;
  kind: 'banquet' | 'mourning' | 'cards' | 'dance' | 'gathering';
  people: string[];
};
export type WitnessLine = {
  commit: number;
  at: number;
  label: '事件事实' | '居民自述' | '旁观推断';
  source: string;
  recordId?: string;
  text: string;
};
export type ResidentLens = {
  id: string;
  name: string;
  moments: TownIncident[];
  temperament: string[];
  self: string;
  impressions: { name: string; source: string; text: string }[];
  doors: string[];
  worries: string[];
  intentions: { horizon: string; status: string; text: string }[];
  obligations: { person: string; text: string; due: number }[];
  notes: WitnessLine[];
  evidence: WitnessLine[];
  wakes: { id: string; at: number; commit: number; lines: WitnessLine[] }[];
};
export type TownPerspectives = {
  schema: 'town-perspectives-v1';
  at: number;
  commit: number;
  facts: TownIncident[];
  residents: ResidentLens[];
};
