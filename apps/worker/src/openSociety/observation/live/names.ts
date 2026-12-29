/** Everybody and everything a reader of the page meets, by what people call it. */
import { observedResidentName } from '@aivilization/observability';
import { BUILDERS_PARTY, parseEnterprisePartyId, TOWN_PARTY } from '@aivilization/world';
import { TOWN_BANK_ACCOUNT_OWNER_ID } from '@aivilization/credit';
import { residentIdentity } from '../../residentIdentity';
import type { OpenSocietyManifest, OpenSocietyState } from '../../types';

/** The marks a made good's name and the town's own sentences carry for residents are not for readers. */
export const plainWords = (text: string): string =>
  text.replace(/#[0-9a-f]{8}/gu, '').replace(/（[a-z]+[-:][\w:.-]+）/gu, '');

export function namesFor(state: OpenSocietyState, manifest: OpenSocietyManifest) {
  const { world } = state;
  const isPerson = (id: string) =>
    Object.hasOwn(state.residents, id) || residentIdentity(state, manifest, id) !== undefined;
  const offices = world.publicGovernance?.authority.offices?.offices ?? [];
  const towns = manifest.townDefinition?.civ?.trade?.federation?.townNames ?? {};
  const known = (id: string): string | undefined => {
    const firm = world.enterprises[parseEnterprisePartyId(id) ?? id];
    if (firm !== undefined) return `「${plainWords(firm.name)}」`;
    if (id === TOWN_PARTY) return '镇上';
    if (id === TOWN_BANK_ACCOUNT_OWNER_ID) return '镇银行';
    if (id === BUILDERS_PARTY) return '普通楼的房东';
    return observedResidentName(residentIdentity(state, manifest, id)?.displayName, id);
  };
  const name = (id: string): string =>
    known(id) ?? (id.startsWith('enterprise:') ? '一家店' : '一位居民');
  const office = (id: string) => offices.find((one) => one.id === id)?.title ?? '公职';
  const place = (id: string) =>
    world.locations[id]?.name ??
    Object.values(world.locations)
      .find((one) => one.name.includes(id))
      ?.name.replace(`（${id}）`, '') ??
    '一块地';
  return Object.assign(name, {
    isPerson,
    office,
    place,
    town: (id: string) => towns[id] ?? id,
    /** A sentence kept with the town's own numbers in it, with names in their place. */
    inText: (text: string) =>
      plainWords(text)
        .replace(/[A-Za-z][\w:-]{3,}/gu, (id) => {
          const title = offices.find((one) => one.id === id)?.title;
          return known(id) ?? title ?? world.locations[id]?.name ?? id;
        })
        .replace(/企业 (?=「)/gu, '')
        .replace(/ ?(「[^」]*」) ?/gu, '$1'),
  });
}
