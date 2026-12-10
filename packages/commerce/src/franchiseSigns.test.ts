import { describe, expect, test } from 'vitest';
import {
  decidePostFranchiseSign,
  emptyFranchiseSignBoard,
  franchiseSignShownAt,
  franchiseSignsDue,
  withFranchiseSign,
  withFranchiseSignWithdrawn,
} from './franchiseSigns';

const AGREEMENT = {
  agreementId: 'fr-1',
  templateId: 'fmt-1',
  franchiseeId: 'r-2',
  startsAt: 10,
  endsAt: 50,
};

describe('franchise sign board', () => {
  const post = (patch: Partial<Parameters<typeof decidePostFranchiseSign>[0]> = {}) =>
    decidePostFranchiseSign({
      board: emptyFranchiseSignBoard(),
      signId: 's-1',
      outletId: 'venue-1',
      posterId: 'r-2',
      agreement: AGREEMENT,
      outletHeldByFranchisee: true,
      at: 20,
      ...patch,
    });

  test('the sign exists only inside the window, on the franchisee’s own outlet', () => {
    const posted = post();
    expect(posted).toMatchObject({ accepted: true, sign: { validFrom: 20, validTo: 50 } });
    expect(post({ posterId: 'r-3' })).toMatchObject({ reason: 'franchise:poster-not-franchisee' });
    expect(post({ at: 50 })).toMatchObject({ reason: 'franchise:sign-after-expiry' });
    expect(post({ at: 5 })).toMatchObject({ reason: 'franchise:sign-before-start' });
    expect(post({ outletHeldByFranchisee: false })).toMatchObject({
      reason: 'franchise:outlet-not-held',
    });
    expect(post({ agreement: undefined })).toMatchObject({ reason: 'franchise:unknown-agreement' });
  });

  test('a sign comes down exactly once at the end of its agreement', () => {
    const posted = post();
    if (!posted.accepted) throw new Error(posted.reason);
    const board = withFranchiseSign(emptyFranchiseSignBoard(), posted.sign, 20);
    expect(franchiseSignShownAt(board.signs['s-1']!, 49)).toBe(true);
    expect(franchiseSignsDue(board, 0, 49)).toEqual([]);
    expect(franchiseSignsDue(board, 0, 50)).toEqual([{ signId: 's-1', at: 50 }]);
    const down = withFranchiseSignWithdrawn(board, 's-1', 50);
    expect(franchiseSignsDue(down, 0, 100)).toEqual([]);
    expect(franchiseSignShownAt(down.signs['s-1']!, 30)).toBe(false);
    expect(() => withFranchiseSignWithdrawn(down, 's-1', 51)).toThrow('franchise-sign-withdrawn');
    expect(
      decidePostFranchiseSign({
        board,
        signId: 's-2',
        outletId: 'venue-1',
        posterId: 'r-2',
        agreement: AGREEMENT,
        outletHeldByFranchisee: true,
        at: 21,
      }),
    ).toMatchObject({ reason: 'franchise:outlet-already-signed' });
  });
});
