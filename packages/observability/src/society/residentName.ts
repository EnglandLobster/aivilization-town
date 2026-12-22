/**
 * The name a reader shows for a resident's recorded display name, or none.
 *
 * Civ-g2 openings before the given-name fix recorded half of each town as `韩undefined`; those
 * towns keep their record, and readers write the surname with 某, the usual way to name someone
 * whose given name is not known. A name that only repeats the resident id (an old record's newcomer
 * the record never named) is no name at all.
 */
export function observedResidentName(
  displayName: string | undefined,
  residentId?: string,
): string | undefined {
  if (displayName === undefined || displayName.trim() === '' || displayName === residentId)
    return undefined;
  return repairRecordedNames(displayName);
}

/** Recorded free text that embeds such a legacy name (a product a resident named after itself). */
export const repairRecordedNames = (text: string) =>
  text.replace(/(\p{Script=Han})undefined/gu, '$1某');
