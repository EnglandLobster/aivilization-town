/**
 * The multi-town view of `/ui/society` (RFC W5 §5, §6 S13): `?civ=1` asks for it, and the society
 * app then renders `CivApp` instead of the single-town microscope (W5.F).
 */
export function isCivSocietyView(search: string): boolean {
  return new URLSearchParams(search).get('civ') === '1';
}

// Block Ⅱ: the comparison read model and its table.
export * from './model';
export { CivView } from './CivView';
export { CivApp, civObserveUrl } from './CivApp';
