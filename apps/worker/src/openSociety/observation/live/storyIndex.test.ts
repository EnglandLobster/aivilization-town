import type { Agreement } from '@aivilization/agreements';
import { expect, test } from 'vitest';
import { initialOpenSocietyState } from '../../state';
import { createOpenSocietyManifest } from '../../testFixtures/manifests';
import { smallCounty } from '../../testFixtures/smallTownDefinition';
import type { OpenSocietyCommit } from '../../types';
import { foldRows, StoryIndex } from './storyIndex';

test('agreements are one matter only where a later one names an earlier one between the same people', () => {
  const manifest = createOpenSocietyManifest({ definition: smallCounty(3), seed: 'stories' });
  const [a, b, c] = manifest.residents.map(({ id }) => id) as [string, string, string];
  const index = new StoryIndex(manifest, new Map(), 86_400_000, () => '一块地');
  const opening = initialOpenSocietyState(manifest);
  const agreements: Record<string, Agreement> = {};
  const propose = (id: string, from: string, to: string, text: string) => {
    const at = opening.world.clock.now;
    const agreement: Agreement = {
      id,
      proposerId: from,
      counterpartyIds: [to],
      text,
      legs: [{ kind: 'deed', from, to, text, due: at + 1 }],
      status: 'open',
      proposedAt: at,
      expiresAt: at + 1,
    };
    agreements[id] = agreement;
    const sequence = Object.keys(agreements).length;
    const state = {
      ...opening,
      agreements: { ...opening.agreements!, agreements: { ...agreements } },
    };
    const commit = {
      sequence,
      actorId: from,
      agreementEvents: [{ type: 'AgreementChanged', change: 'proposed', agreement }],
    } as unknown as OpenSocietyCommit;
    index.record(commit, opening, state);
  };
  propose('A1', a, b, '每天送十份面');
  propose('A2', b, a, '照 A1 办，改成每天五份');
  propose('A3', a, b, '另外帮我看店');
  propose('A4', a, c, 'A1 那样也给你送');

  const matters = (commit: number) => index.read(commit).map(({ id, rows }) => [id, rows.length]);
  expect(matters(1)).toEqual([['deal:A1', 1]]);
  expect(matters(4)).toEqual([
    ['deal:A1', 2],
    ['deal:A3', 1],
    ['deal:A4', 1],
  ]);
  expect(index.read(1)[0]!.rows[0]).toMatchObject({
    people: [a, b],
    words: [{ who: manifest.residents[0]!.displayName, text: '每天送十份面' }],
  });
});

test('only rows of one mark right after one another are told as one', () => {
  const row = (commit: number, mark: string, cents: number) => ({
    commit,
    at: commit,
    kind: 'money' as const,
    text: `${cents}`,
    people: ['a'],
    fold: { mark, cents, text: '{n} 次共 {sum}' },
  });
  expect(
    foldRows([
      row(1, 'paid', 10_000),
      row(2, 'paid', 20_000),
      row(3, 'missed', 0),
      row(4, 'paid', 4),
    ]).map(({ commit, text }) => [commit, text]),
  ).toEqual([
    [2, '2 次共 300 元'],
    [3, '0'],
    [4, '4'],
  ]);
});
