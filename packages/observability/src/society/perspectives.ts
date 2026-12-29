/** Small, typed observer extracts. Never serialize an event payload or a model request. */
export type TownIncident = {
  commit: number;
  at: number;
  topic: '人生' | '案件' | '买卖' | '驿站' | '赶集' | '记录';
  title: string;
  people: string[];
  location?: string;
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
  temperament: string[];
  self: string;
  impressions: { name: string; source: string; text: string }[];
  doors: string[];
  /** When they last set their notebook in order; the worries are of that time. */
  notedAt?: number;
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
