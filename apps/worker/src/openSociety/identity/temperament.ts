/**
 * `resident-temperament-v1`: a resident's founding tendencies, written as gentle natural-language
 * phrases derived deterministically from the town's founding seed and the resident id.
 *
 * Objective identity (age, household, job, property, roles) stays a read-only projection of
 * committed world events (`residentIdentity`/`residentStanding`). Temperament is a separate slice:
 * no numbers, no good/evil or greed scores, and nothing in the runtime reads these phrases to make
 * a decision or change behavior by formula. The resident sees them as starting points; their own
 * self-cognition lives in the memory-v2 「我」 block and can shade over time.
 */
export const RESIDENT_TEMPERAMENT_VERSION = 'resident-temperament-v1';

export type TemperamentDimension = 'risk' | 'curiosity' | 'material' | 'competition';

export type ResidentTemperament = {
  readonly version: typeof RESIDENT_TEMPERAMENT_VERSION;
  /** 风险偏好 */
  readonly risk: string;
  /** 好奇心 */
  readonly curiosity: string;
  /** 物质欲望（以日常取舍的淡语表达，不评分） */
  readonly material: string;
  /** 竞争意识 */
  readonly competition: string;
};

/** Curated gentle phrases: each a tendency, never a verdict or a score. */
const PHRASES: Readonly<Record<TemperamentDimension, readonly string[]>> = {
  risk: [
    '遇事先看一看再动，拿不准时宁愿稳一点。',
    '愿意试试新路子，也接受有时候会落空。',
    '熟门熟路的事很稳，遇到新机会也会心动。',
    '不太爱冒险，但被逼到份上也能咬牙试一试。',
  ],
  curiosity: [
    '对身边的新鲜事和别人的活法容易起兴趣。',
    '更愿意把心思放在熟悉的人和事上，偶尔也看看外面。',
    '遇到没弄明白的事，总想多问一句、多看一眼。',
    '对新地方新行当有点好奇，听人说起会多留意。',
  ],
  material: [
    '对钱和东西看得实在，日子过得安稳就挺好。',
    '日子过得去就行，花钱时更看重值不值。',
    '想着把家底攒厚一点，也在意日子过得体面。',
    '手头宽裕些心里才踏实，平常也会算着花。',
  ],
  competition: [
    '不爱跟人争，能避开就避开。',
    '别人做到的事，自己也想试试看。',
    '在意自家在镇上的位置，愿意把事做得更出挑些。',
    '不主动比高低，但轮到自己头上就不肯落在后头。',
  ],
};

/** Stable 32-bit string hash (FNV-1a); only picks a phrase index, never exposed or scored. */
function hash(input: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    value ^= input.charCodeAt(i);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

const pick = (dimension: TemperamentDimension, seed: string, actorId: string): string => {
  const options = PHRASES[dimension];
  return options[hash(`${seed}\u0000${actorId}\u0000${dimension}`) % options.length]!;
};

/** The deterministic founding temperament of one resident. Pure: same seed and id, same words. */
export function foundingTemperament(seed: string, actorId: string): ResidentTemperament {
  return {
    version: RESIDENT_TEMPERAMENT_VERSION,
    risk: pick('risk', seed, actorId),
    curiosity: pick('curiosity', seed, actorId),
    material: pick('material', seed, actorId),
    competition: pick('competition', seed, actorId),
  };
}

/** Whether a value is a resident-temperament-v1 slice. */
export function isResidentTemperament(value: unknown): value is ResidentTemperament {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    record.version === RESIDENT_TEMPERAMENT_VERSION &&
    typeof record.risk === 'string' &&
    typeof record.curiosity === 'string' &&
    typeof record.material === 'string' &&
    typeof record.competition === 'string'
  );
}
