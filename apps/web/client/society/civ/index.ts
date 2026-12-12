/**
 * The multi-town view of `/ui/society` (RFC W5 §5, §6 S13). Block Ⅱ owns `civ/**`. Wave 0 decides
 * only whether a location asks for it (`?civ=1`); nothing renders it yet, so the society view is
 * unchanged.
 */
export function isCivSocietyView(search: string): boolean {
  return new URLSearchParams(search).get('civ') === '1';
}

// Block Ⅱ: the comparison read model and its table.
export * from './model';
export { CivView } from './CivView';
