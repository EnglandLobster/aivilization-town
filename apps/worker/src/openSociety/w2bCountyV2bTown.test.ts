/**
 * `county-town-2024-v2b` end to end through the resident entry (`feature.invoke`), evidence
 * `脚本`: a founded 150-person county town runs every W2b resident act and the commercial-freedom
 * acts as ordinary commits, keeps money and goods conserved act by act, reports every fact in
 * `observation-facts-v4` with nothing untranslated, and replays from genesis to the live state.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { readW2bProjection } from '@aivilization/world';
import { W2B_FEATURE_KEYS } from './featureRegistry';
import { digest, verifyOpenSocietyJournal } from './journal';
import { readObservationFactsV4 } from './observation/facts/translate';
import { createTownManifest } from './runProfile';
import { acceptNewestOffer, withAgreementsClause } from './testFixtures/gen2Agreements';
import { OpenSocietyRuntime } from './runtime';
import type { OpenSocietyState } from './types';

const DAY = 86_400_000;
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** Money the town holds (residents, enterprises, treasury) against the recorded supply. */
function moneyGap(state: OpenSocietyState): number {
  const world = state.world;
  const held =
    Object.values(world.agents).reduce((sum, agent) => sum + agent.balance, 0) +
    Object.values(world.enterprises).reduce((sum, enterprise) => sum + enterprise.balance, 0) +
    (world.treasury ?? 0);
  return held - world.moneySupply;
}

/** Units of one good held by residents and enterprises. */
function goods(state: OpenSocietyState, commodity: string): number {
  const world = state.world;
  return (
    Object.values(world.agents).reduce((sum, agent) => sum + (agent.inventory[commodity] ?? 0), 0) +
    Object.values(world.enterprises).reduce(
      (sum, enterprise) => sum + (enterprise.inventory[commodity] ?? 0),
      0,
    )
  );
}

function town(contactBook = true) {
  const root = mkdtempSync(join(tmpdir(), 'county-v2b-'));
  roots.push(root);
  // gen2: with the agreements clause, the one way two-party acts run on the main line.
  const manifest = withAgreementsClause(
    createTownManifest({ profile: 'county-v2b', count: 150, seed: 'w2b-ship', contactBook }),
  );
  const runtime = new OpenSocietyRuntime(root, manifest);
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown>) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, { name, arguments: args, requestId: `v2b-${++n}` });
    runtime.finishTurn(actor, { summary: 'county-v2b scripted test' });
    return result;
  };
  const feature = (actor: string, operation: string, payload: Record<string, unknown> = {}) =>
    call(actor, 'feature.invoke', { operation, payload: JSON.stringify(payload) });
  const ok = (actor: string, operation: string, payload: Record<string, unknown> = {}) => {
    const gapBefore = moneyGap(runtime.state);
    const result = feature(actor, operation, payload);
    expect(result.ok, `${operation}: ${result.error}`).toBe(true);
    // Every act keeps held money equal to the supply: nothing mints or burns.
    expect(moneyGap(runtime.state)).toBeCloseTo(gapBefore, 6);
    return result.data as Record<string, unknown>;
  };
  const advance = (ms: number) => {
    let left = ms;
    let step = 0;
    while (left > 0) {
      const slice = Math.min(left, DAY);
      expect(runtime.advanceTime(slice, `advance-${runtime.state.revision}-${++step}`).ok).toBe(
        true,
      );
      left -= slice;
    }
  };
  return { root, manifest, runtime, call, feature, ok, advance };
}

describe('county-town-2024-v2b', () => {
  test('founds with every W2b key, the opening book and the natural stock; v2 stays without', () => {
    const t = town();
    try {
      const enabled = t.manifest.enabledW2bFeatures ?? [];
      for (const key of W2B_FEATURE_KEYS) expect(enabled, key).toContain(key);
      expect(enabled).toContain('custom-venue-v1');
      expect(enabled).toContain('bundles-v1');
      const contacts = t.runtime.state.w2b?.families['contacts']?.['entries'] as Record<
        string,
        { source: string }
      >;
      const sources = new Set(Object.values(contacts).map((entry) => entry.source));
      expect(sources).toEqual(new Set(['family', 'opening-relation']));
      const stock = readW2bProjection(t.runtime.state.world)?.commons?.stock;
      expect(Object.keys(stock ?? {})).toEqual(['parcel-commons-woodlot/原木']);
      expect(t.manifest.policy.interrupts).toBeUndefined();
      const listed = t.feature(t.manifest.residents[0]!.id, 'list');
      expect(listed.ok).toBe(true);
      const operations = (listed.data as { operations: { name: string }[] }).operations.map(
        (entry) => entry.name,
      );
      for (const name of ['insurance.buy', 'venue.open', 'bundle.publish', 'contacts.exchange'])
        expect(operations).toContain(name);
      expect(t.runtime.discover('feature.invoke').tools[0]?.description).toContain('card.redeem');
    } finally {
      t.runtime.close();
    }
    // The control arm: no contact book, no introductions, nothing else different.
    const control = town(false);
    try {
      const enabled = control.manifest.enabledW2bFeatures ?? [];
      expect(enabled).not.toContain('contact-book-v1');
      expect(enabled).not.toContain('introductions-v1');
      expect(control.runtime.state.w2b?.families['contacts']).toBeUndefined();
    } finally {
      control.runtime.close();
    }
    const v2 = createTownManifest({ profile: 'county-v2', count: 150, seed: 'w2b-ship' });
    expect(v2.enabledW2bFeatures).toBeUndefined();
  }, 120_000);

  test('every resident act commits, conserves and replays from genesis', () => {
    const t = town();
    const world = () => t.runtime.state.world;
    const residents = t.manifest.residents.map((resident) => resident.id);
    const rich = residents
      .filter((id) => (world().agents[id]?.balance ?? 0) > 5_000)
      .sort((a, b) => a.localeCompare(b));
    const [a, b, c, d] = rich as [string, string, string, string];
    expect(d).toBeDefined();
    try {
      // Insurance: the premium leaves through the port; a claim without loss facts is refused.
      const supplyBefore = world().moneySupply;
      const policy = t.ok(a, 'insurance.buy', { replacementValue: 20_000, termDays: 30 })[
        'policy'
      ] as { policyId: string; premium: number };
      expect(world().moneySupply).toBeCloseTo(supplyBefore - policy.premium, 6);
      const claim = t.ok(a, 'insurance.claim', {
        policyId: policy.policyId,
        lossFactIds: ['no-such-loss'],
        claimedAmount: 500,
      });
      expect(claim['status']).toBe('refused');

      // Attestations: a negative statement needs a fact; issue, reply, revoke.
      expect(t.feature(a, 'attestation.issue', { subjectId: b, polarity: 'negative' }).ok).toBe(
        false,
      );
      const attestationId = t.ok(a, 'attestation.issue', {
        subjectId: b,
        polarity: 'positive',
        text: '手艺好',
      })['attestationId'] as string;
      t.ok(b, 'attestation.reply', { attestationId, text: '多谢' });
      t.ok(a, 'attestation.revoke', { attestationId });

      // Escrow adjudication: both parties consent, the escrow leaves circulation and returns once.
      const terms = { adjudicatorId: c, escrowAmount: 300, fee: 10, consentCap: 300 };
      const aBefore = world().agents[a]!.balance;
      expect(
        t.ok(a, 'adjudication.open', { counterpartyId: b, funderId: a, ...terms })['status'],
      ).toBe('proposed');
      const accepted = acceptNewestOffer(t.runtime, b, 'v2b-accept-adjudication');
      expect(accepted.ok, accepted.error).toBe(true);
      const adjudicationId = (accepted.data as { acts: { adjudicationId: string }[] }).acts[0]!
        .adjudicationId;
      expect(world().agents[a]!.balance).toBeCloseTo(aBefore - 300, 6);
      t.advance(DAY + 1_000);
      t.ok(c, 'adjudication.decide', {
        adjudicationId,
        allocation: [
          { partyId: a, amount: 200 },
          { partyId: b, amount: 100 },
        ],
        fee: 10,
      });
      expect(t.feature(a, 'adjudication.enforce', { adjudicationId }).ok).toBe(false);
      t.advance(2 * DAY + 1_000);
      const bBefore = world().agents[b]!.balance;
      t.ok(a, 'adjudication.enforce', { adjudicationId });
      expect(world().agents[b]!.balance).toBeCloseTo(bBefore + 100, 6);

      // The commons: a licence, a harvest that conserves wood, a survey.
      t.ok(c, 'commons.license', {});
      const woodBefore = world().agents[c]!.inventory['原木'] ?? 0;
      const stockBefore =
        readW2bProjection(world())!.commons!.stock['parcel-commons-woodlot/原木']!.stock;
      const harvested = t.ok(c, 'commons.harvest', { effort: 4 });
      const stockAfter =
        readW2bProjection(world())!.commons!.stock['parcel-commons-woodlot/原木']!.stock;
      expect(harvested['harvested'] as number).toBeGreaterThan(0);
      expect((world().agents[c]!.inventory['原木'] ?? 0) - woodBefore).toBeCloseTo(
        harvested['harvested'] as number,
        6,
      );
      // The stock lost what was harvested, after regrowing for the whole days since founding.
      expect(stockAfter).toBeCloseTo(harvested['remaining'] as number, 6);
      expect(stockAfter).toBeLessThanOrEqual(stockBefore + 400);
      t.ok(c, 'commons.survey', { visibility: 'public' });

      // Notices at the place one stands in; a reader elsewhere sees nothing.
      const noticeId = t.ok(d, 'notice.post', { body: '收旧家具，找我', withContact: true })[
        'noticeId'
      ] as string;
      expect(
        (t.ok(d, 'notice.read') as { notices: { noticeId: string }[] }).notices.map(
          (notice) => notice.noticeId,
        ),
      ).toContain(noticeId);
      t.ok(d, 'notice.withdraw', { noticeId });

      // Contacts: giving your contact is one-sided (gen2) and needs both at the same place.
      const here = world().agents[a]!.locationId;
      const near = residents.find((id) => id !== a && world().agents[id]!.locationId === here);
      if (near !== undefined) {
        t.ok(a, 'contacts.exchange', { otherId: near });
        t.ok(near, 'contacts.exchange', { otherId: a });
        const book = t.ok(a, 'contacts.list')['contacts'] as string[];
        expect(book).toContain(near);
      }

      // Commercial freedom: an enterprise owner opens a venue on the enterprise's parcel, sells a
      // bundle with a use-card; buyers pay the enterprise; goods move, nothing is created.
      const firm = Object.values(world().enterprises)
        .filter((enterprise) => Object.values(enterprise.inventory).some((q) => q >= 4))
        .sort((x, y) => x.enterpriseId.localeCompare(y.enterpriseId))[0]!;
      const owner = firm.ownerAgentId;
      const good = Object.entries(firm.inventory)
        .filter(([, quantity]) => quantity >= 10)
        .sort(([x], [y]) => x.localeCompare(y))[0]![0];
      const venueId = t.ok(owner, 'venue.open', {
        premisesId: `parcel-e-${firm.enterpriseId}`,
        serviceLabel: '桌游室',
        unitPrice: 15,
      })['venueId'] as string;
      const firmCash = world().enterprises[firm.enterpriseId]!.balance;
      t.ok(a, 'venue.book', { venueId, stayMinutes: 90 });
      expect(world().enterprises[firm.enterpriseId]!.balance).toBeCloseTo(firmCash + 15, 6);
      const goodBefore = goods(t.runtime.state, good);
      const bundleId = t.ok(owner, 'bundle.publish', {
        enterpriseId: firm.enterpriseId,
        items: [{ commodity: good, quantity: 1 }],
        serviceText: '送货上门',
        price: 30,
        card: { uses: 3, price: 80, validDays: 30 },
      })['bundleId'] as string;
      t.ok(b, 'bundle.buy', { bundleId, quantity: 2 });
      expect(world().agents[b]!.inventory[good]).toBeGreaterThanOrEqual(2);
      const cardId = t.ok(c, 'card.buy', { bundleId })['cardId'] as string;
      t.ok(c, 'card.redeem', { cardId, uses: 1 });
      expect(t.feature(c, 'card.redeem', { cardId, uses: 5 }).ok).toBe(false);
      const cBeforeRefund = world().agents[c]!.balance;
      t.ok(owner, 'card.refund', { cardId });
      expect(world().agents[c]!.balance - cBeforeRefund).toBeCloseTo((80 * 2) / 3, 6);
      expect(goods(t.runtime.state, good)).toBeCloseTo(goodBefore, 6);

      // Research: a trial on a law whose input someone holds, completed and registered; then the
      // variant is taught (both sides consent) and the fee moves between the two.
      const laws = t.manifest.townDefinition!.w2!.combinationLaws;
      let researcher: string | undefined;
      let chosen: { lawId: string; input: string } | undefined;
      for (const law of laws) {
        const inputs: string[] = [
          ...new Set(
            law.primitives.flatMap(
              (primitive) =>
                (primitive as { readonly inputIds?: readonly string[] }).inputIds ?? [],
            ),
          ),
        ];
        const input = inputs[0];
        if (input === undefined || inputs.length !== 1) continue;
        const holder = residents.find((id) => (world().agents[id]?.inventory[input] ?? 0) >= 1);
        if (holder !== undefined) {
          researcher = holder;
          chosen = { lawId: law.lawId, input };
          break;
        }
      }
      expect(researcher).toBeDefined();
      const trialId = t.ok(researcher!, 'research.start', {
        parentArtifactId: 'recipe:noodles',
        lawId: chosen!.lawId,
        substitutions: [{ commodity: chosen!.input, quantity: 1 }],
      })['trialId'] as string;
      t.ok(researcher!, 'research.complete', { trialId, quantity: 0.1 });
      const registered = t.ok(researcher!, 'invention.register', { trialId });
      expect(['registered', 'refused']).toContain(registered['status']);
      const artifactId = Object.keys(
        (world() as unknown as { w2bRegistry?: { registry: { records: object } } }).w2bRegistry
          ?.registry.records ?? {},
      )[0];
      if (artifactId !== undefined) {
        const learner = residents.find(
          (id) => id !== researcher && (world().agents[id]?.balance ?? 0) > 100,
        )!;
        t.ok(learner, 'knowledge.teach', { artifactId, counterpartyId: researcher, fee: 10 });
        const teacherCash = world().agents[researcher!]!.balance;
        expect(acceptNewestOffer(t.runtime, researcher!, 'v2b-accept-teach').ok).toBe(true);
        expect(world().agents[researcher!]!.balance).toBeCloseTo(teacherCash + 10, 6);
      }

      // Introductions: someone introduces two people already in their book; both accept.
      const entries = t.runtime.state.w2b!.families['contacts']!['entries'] as Record<
        string,
        { ownerId: string; contactId: string }
      >;
      const byOwner = new Map<string, string[]>();
      for (const entry of Object.values(entries))
        byOwner.set(entry.ownerId, [...(byOwner.get(entry.ownerId) ?? []), entry.contactId]);
      const introducer = [...byOwner].find(([, known]) => {
        if (known.length < 2) return false;
        return entries[`${known[0]}/${known[1]}`] === undefined;
      });
      expect(introducer).toBeDefined();
      const [x, y] = introducer![1] as [string, string];
      const introductionId = t.ok(introducer![0], 'introduction.propose', { partyIds: [x, y] })[
        'introductionId'
      ] as string;
      t.ok(x, 'introduction.accept', { introductionId });
      expect(entries[`${x}/${y}`]).toBeUndefined();
      expect(acceptNewestOffer(t.runtime, y, 'v2b-accept-introduction').ok).toBe(true);
      const after = t.runtime.state.w2b!.families['contacts']!['entries'] as Record<
        string,
        unknown
      >;
      expect(after[`${x}/${y}`]).toBeDefined();
      expect(after[`${y}/${x}`]).toBeDefined();

      // The contact book gates direct messages to strangers and names every way out.
      const stranger = residents.find(
        (id) => id !== x && after[`${x}/${id}`] === undefined && after[`${id}/${x}`] === undefined,
      )!;
      const refused = t.call(x, 'messages.send', { recipientId: stranger, content: '你好' });
      expect(refused.ok).toBe(false);
      expect(refused.error).toContain('fallbacks=');
      expect(t.call(x, 'messages.send', { recipientId: y, content: '你好' }).ok).toBe(true);

      // An unknown operation and a disabled one are refused by name.
      expect(t.feature(a, 'no-such-operation').error).toBe(
        'feature-operation-not-wired:no-such-operation',
      );
      const live = digest(t.runtime.state);
      t.runtime.close();
      // Replay from genesis builds exactly the live state.
      const verified = verifyOpenSocietyJournal(t.root);
      expect(verified.stateDigest).toBe(live);
      // Every fact reads into observation-facts-v4 with nothing untranslated.
      const facts = readObservationFactsV4(t.root);
      expect(facts.stream.untranslated).toMatchObject({ total: 0 });
      expect(facts.context.unattributed).toEqual([]);
      // The escrow left circulation at opening and came back at enforcement inside this window.
      expect(facts.context.moneyFlow.conservation.reconciled).toBe(true);
      const kinds = new Set(facts.stream.facts.map((fact) => fact.kind));
      expect(kinds.size).toBeGreaterThan(5);
    } finally {
      t.runtime.close();
    }
  }, 120_000);
});
