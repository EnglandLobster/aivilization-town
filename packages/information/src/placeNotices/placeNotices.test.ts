import { describe, expect, test } from 'vitest';
import {
  decidePostNotice,
  decideReadNotice,
  decideWithdrawNotice,
  emptyPlaceNotices,
  readableNotices,
  withNotice,
  withWithdrawal,
} from './index';

const terms = {
  version: 'place-notices-v1' as const,
  defaultDurationMs: 1_000,
  maxBodyChars: 20,
};

const post = (overrides: Partial<Parameters<typeof decidePostNotice>[1]> = {}) =>
  decidePostNotice(terms, {
    noticeId: 'notice-1',
    placeId: 'tea-house',
    authorId: 'r-a',
    authorPlaceId: 'tea-house',
    postedAt: 100,
    body: 'selling flour',
    contactId: 'r-a',
    ...overrides,
  });

describe('place notices', () => {
  test('a notice can only be posted by someone at the place', () => {
    expect(post().accepted).toBe(true);
    expect(post({ authorPlaceId: 'inn' })).toEqual({ accepted: false, reason: 'not-present' });
    expect(post({ body: 'x'.repeat(21) })).toEqual({ accepted: false, reason: 'body' });
  });

  test('reading needs presence; an expired or withdrawn notice is not readable', () => {
    const decision = post();
    if (!decision.accepted) throw new Error('expected notice');
    const notice = decision.notice;
    expect(
      decideReadNotice({ notice, readerId: 'r-b', readerPlaceId: 'tea-house', at: 200 }).accepted,
    ).toBe(true);
    expect(decideReadNotice({ notice, readerId: 'r-b', readerPlaceId: 'inn', at: 200 })).toEqual({
      accepted: false,
      reason: 'not-present',
    });
    expect(
      decideReadNotice({ notice, readerId: 'r-b', readerPlaceId: 'tea-house', at: 1_100 }),
    ).toEqual({
      accepted: false,
      reason: 'expired',
    });
    const withdrawn = decideWithdrawNotice({
      notice,
      actorId: 'controller',
      controllerId: 'controller',
      at: 300,
    });
    if (!withdrawn.accepted) throw new Error('expected withdrawal');
    expect(
      decideReadNotice({
        notice: withdrawn.notice,
        readerId: 'r-b',
        readerPlaceId: 'tea-house',
        at: 400,
      }),
    ).toEqual({
      accepted: false,
      reason: 'withdrawn',
    });
  });

  test('only the place controller may withdraw, and the posting fact stays', () => {
    const decision = post();
    if (!decision.accepted) throw new Error('expected notice');
    expect(
      decideWithdrawNotice({
        notice: decision.notice,
        actorId: 'r-a',
        controllerId: 'controller',
        at: 1,
      }),
    ).toEqual({ accepted: false, reason: 'not-place-controller' });
    let state = withNotice(emptyPlaceNotices(), decision.notice);
    state = withWithdrawal(state, 'notice-1', 300, 'controller');
    expect(state.notices['notice-1']?.withdrawnBy).toBe('controller');
    expect(
      readableNotices(state, { placeId: 'tea-house', readerPlaceId: 'tea-house', at: 400 }),
    ).toEqual([]);
  });

  test('a present reader sees live notices newest first', () => {
    const first = post();
    const second = post({ noticeId: 'notice-2', postedAt: 150 });
    if (!first.accepted || !second.accepted) throw new Error('expected notices');
    const state = withNotice(withNotice(emptyPlaceNotices(), first.notice), second.notice);
    const readable = readableNotices(state, {
      placeId: 'tea-house',
      readerPlaceId: 'tea-house',
      at: 400,
    });
    expect(readable.map((notice) => notice.noticeId)).toEqual(['notice-2', 'notice-1']);
    expect(readableNotices(state, { placeId: 'tea-house', readerPlaceId: null, at: 400 })).toEqual(
      [],
    );
  });
});
