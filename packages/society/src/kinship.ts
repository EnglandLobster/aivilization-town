/**
 * What one resident is to another in the family, in the words people use. Only parentage, couples,
 * sex and age are recorded; every relation follows from them, so it cannot disagree with itself.
 */
export type Lineage = {
  readonly parentsOf: (id: string) => readonly string[];
  readonly partnersOf: (id: string) => readonly string[];
  readonly genderOf: (id: string) => 'female' | 'male' | undefined;
  readonly ageDaysOf: (id: string) => number | undefined;
};

/** [male, female, not recorded] */
type Words = readonly [string, string, string];
const PARENT: Words = ['父亲', '母亲', '父母'];
const CHILD: Words = ['儿子', '女儿', '孩子'];
const PARTNER: Words = ['丈夫', '妻子', '伴侣'];

/** What `other` is to `viewer` (`妹妹`), or undefined when the records show no relation. */
export function kinshipWord(lineage: Lineage, viewer: string, other: string): string | undefined {
  if (viewer === other) return undefined;
  const { parentsOf, partnersOf, genderOf, ageDaysOf } = lineage;
  const word = ([male, female, unknown]: Words, id = other) =>
    genderOf(id) === 'male' ? male : genderOf(id) === 'female' ? female : unknown;
  const isParent = (parent: string, child: string) => parentsOf(child).includes(parent);
  const older = (a: string, b: string) => (ageDaysOf(a) ?? 0) > (ageDaysOf(b) ?? 0);
  const siblings = (a: string, b: string) =>
    a !== b && parentsOf(a).some((parent) => isParent(parent, b));
  const siblingWord = (of: string, id: string) =>
    older(id, of) ? word(['哥哥', '姐姐', '兄姐'], id) : word(['弟弟', '妹妹', '弟妹'], id);

  const partners = partnersOf(viewer);
  if (partners.includes(other)) return word(PARTNER);
  if (isParent(other, viewer)) return word(PARENT);
  if (isParent(viewer, other)) return word(CHILD);
  if (siblings(viewer, other)) return siblingWord(viewer, other);

  for (const parent of parentsOf(viewer)) {
    const through = genderOf(parent) === 'female';
    if (isParent(other, parent))
      return word(through ? ['外公', '外婆', '外祖父母'] : ['爷爷', '奶奶', '祖父母']);
    if (siblings(parent, other))
      return through
        ? word(['舅舅', '姨妈', '母亲的兄弟姐妹'])
        : word([older(other, parent) ? '伯伯' : '叔叔', '姑姑', '父亲的兄弟姐妹']);
  }
  for (const parent of parentsOf(other)) {
    if (isParent(viewer, parent))
      return word(
        genderOf(parent) === 'female' ? ['外孙', '外孙女', '外孙辈'] : ['孙子', '孙女', '孙辈'],
      );
    if (siblings(viewer, parent))
      return word(
        genderOf(parent) === 'female' ? ['外甥', '外甥女', '外甥辈'] : ['侄子', '侄女', '侄辈'],
      );
    if (partnersOf(parent).includes(viewer)) return `${word(PARTNER, parent)}的${word(CHILD)}`;
  }
  for (const partner of partners) {
    if (isParent(other, partner))
      return genderOf(partner) === 'female'
        ? word(['岳父', '岳母', '岳父母'])
        : word(['公公', '婆婆', '公婆']);
    if (siblings(partner, other))
      return `${word(PARTNER, partner)}的${siblingWord(partner, other)}`;
  }
  for (const partner of partnersOf(other)) {
    if (isParent(viewer, partner)) return word(['女婿', '儿媳', '孩子的伴侣']);
    if (siblings(viewer, partner)) return `${siblingWord(viewer, partner)}的${word(PARTNER)}`;
    if (isParent(partner, viewer)) return `${word(PARENT, partner)}的${word(PARTNER)}`;
  }
  return undefined;
}

/** Age as one knows it of family and of children (`6 岁`). */
export const ageText = (ageDays: number): string =>
  ageDays < 365 ? '不满 1 岁' : `${Math.floor(ageDays / 365)} 岁`;

/** Age as it looks: a child's near enough, a grown person's by the decade (`30 多岁`). */
export function apparentAgeText(ageDays: number): string {
  const years = Math.floor(ageDays / 365);
  if (years < 3) return `${ageText(ageDays)}的幼儿，还不会谈事`;
  if (years < 18) return `${years} 岁的孩子`;
  return years < 20 ? '不到 20 岁' : `${Math.floor(years / 10) * 10} 多岁`;
}
