import { expect, test } from 'vitest';
import { kinshipWord, type Lineage } from './kinship';

/** [sex, years, parents] */
const people: Record<string, readonly ['female' | 'male', number, readonly string[]]> = {
  gran: ['female', 76, []],
  dad: ['male', 42, ['gran']],
  uncle: ['male', 38, ['gran']],
  mum: ['female', 40, []],
  boy: ['male', 12, ['dad', 'mum']],
  girl: ['female', 6, ['dad', 'mum']],
  lodger: ['male', 30, []],
};
const couples = [['dad', 'mum']];
const lineage: Lineage = {
  parentsOf: (id) => people[id]![2],
  partnersOf: (id) =>
    couples
      .filter((two) => two.includes(id))
      .flat()
      .filter((one) => one !== id),
  genderOf: (id) => people[id]![0],
  ageDaysOf: (id) => people[id]![1] * 365,
};

// A trial run's twelve-year-old called his little sister aunt: they were told only "relative".
test.each([
  ['boy', 'girl', '妹妹'],
  ['girl', 'boy', '哥哥'],
  ['girl', 'gran', '奶奶'],
  ['gran', 'girl', '孙女'],
  ['boy', 'uncle', '叔叔'],
  ['uncle', 'boy', '侄子'],
  ['mum', 'gran', '婆婆'],
  ['gran', 'mum', '儿媳'],
  ['mum', 'dad', '丈夫'],
  ['dad', 'girl', '女儿'],
  ['uncle', 'mum', '哥哥的妻子'],
  ['mum', 'uncle', '丈夫的弟弟'],
  ['boy', 'lodger', undefined],
])('to %s, %s is %s', (viewer, other, word) => {
  expect(kinshipWord(lineage, viewer, other)).toBe(word);
});
