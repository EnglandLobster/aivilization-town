/**
 * W5.F P0 audit pin: a civilization member's ids carry the town's namespace (`bl:ctv2-r052`). Every
 * domain id grammar a resident id (or a namespaced place, bank or stock id) passes through accepts
 * the colon and still refuses whitespace, path separators and prototype keys; the parsers that read
 * a speaker or a mention back out of a key keep the whole namespaced id.
 */
import { expect, test } from 'vitest';
import { validControllerId } from '@aivilization/authority';
import { collectiveId, coordinationId } from '@aivilization/collaboration';
import { commonAccountId } from '@aivilization/economy';
import { validInformationId } from '@aivilization/information';
import { materialId } from '@aivilization/materials';
import { replyWakeSpeaker } from './interrupts/replyWake';
import { MENTION, mentionedMember } from './publicRegistries';

const VALIDATORS: Readonly<Record<string, (id: string) => boolean>> = {
  validControllerId,
  materialId,
  commonAccountId,
  collectiveId,
  coordinationId,
  validInformationId,
};

test('every domain id grammar accepts a namespaced id and keeps its safety boundary', () => {
  for (const [name, valid] of Object.entries(VALIDATORS)) {
    for (const id of ['bl:ctv2-r052', 'qs:bank-1', 'r-1', 'a_b'])
      expect(valid(id), `${name} ${id}`).toBe(true);
    for (const id of [
      ':bl',
      ' bl:r1',
      'bl:r 1',
      'bl/r1',
      '../r1',
      'bl\\r1',
      'bl.r1',
      'constructor',
    ])
      expect(valid(id), `${name} ${id}`).toBe(false);
    expect(valid(`a${'b'.repeat(96)}`), `${name} length`).toBe(false);
  }
});

test('a reply wake names the whole namespaced speaker', () => {
  const statement = 'spk-0123456789abcdef01234567';
  expect(replyWakeSpeaker(`interrupt:in-person:speaker:bl:ctv2-r052:${statement}`)).toBe(
    'bl:ctv2-r052',
  );
  expect(replyWakeSpeaker('interrupt:in-person:speaker:bl:ctv2-r052')).toBe('bl:ctv2-r052');
  expect(replyWakeSpeaker(`interrupt:in-person:speaker:alice:${statement}`)).toBe('alice');
});

test('a mention names a namespaced member, and an un-namespaced one exactly as before', () => {
  const named = (content: string, members: readonly string[]) =>
    [...content.matchAll(MENTION)].map((m) => mentionedMember(m[1]!, members));
  expect(named('@bl:ctv2-r052 你好', ['bl:ctv2-r052'])).toEqual(['bl:ctv2-r052']);
  expect(named('@bob: hi @bob:hi @carol', ['bob'])).toEqual(['bob', 'bob', undefined]);
});
