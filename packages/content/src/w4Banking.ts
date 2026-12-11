/**
 * W4 block Ⅰ's barrel in `content` (W4 Wave 0, RFC W4 §6 S17).
 *
 * The `metro2024V4` entry exports this file once; block Ⅰ adds its content exports here and nowhere
 * else. (The root `index.ts` is pinned value by value by `v0TablePins.test.ts`, so W4 values reach
 * consumers through the `@aivilization/content/metro2024V4` entry instead.)
 */
export { METRO_V4_BANKING_CALIBRATION, METRO_V4_REGULATOR } from './metro2024V4/clauses/banking';
export { METRO_V4_INSOLVENCY_CALIBRATION } from './metro2024V4/clauses/insolvency';
