/**
 * A visit to another town and back, while the towns stop between their commits and the ledger's
 * checkpoint and mail comes twice; and the families of the county. Every
 * town's own books must close at the end, each cent under its name.
 */
import { isResidentPresent, readCivMigration, readCivPresence } from '@aivilization/world';
import { afterEach, describe, expect, test } from 'vitest';
import { canMessage } from '../openSociety/communicationTools';
import { familyOf } from '../openSociety/household/family';
import { legalCapacityOf } from '../openSociety/lifeCourse/legalCapacity';
import { OpenSocietyRuntime } from '../openSociety/runtime';
import { residentStanding } from '../openSociety/standing/residentStanding';
import { resultsToTell } from '../openSociety/toldResults';
import { civLedgerEnvelopes } from './civLedger';
import {
  SELLER,
  BUYER,
  BRICKS,
  PRICE_CENTS,
  buys,
  audits,
  County,
  bricksOnTheCounter,
  towns,
  closeCounties,
} from './countyFixture';

afterEach(closeCounties);

describe('a visit to another town', () => {
  const adultsAlone = ({ state }: OpenSocietyRuntime) =>
    Object.keys(state.world.agents)
      .sort()
      .filter(
        (id) =>
          legalCapacityOf(state, id) === 'full' &&
          familyOf(state, id).every((one) => legalCapacityOf(state, one.id) === 'full') &&
          state.world.agents[id]!.balance > 50_000,
      );
  const isThere = (county: County, town: string, id: string) =>
    county.town(town).state.residents[id] !== undefined &&
    isResidentPresent(county.town(town).state.world, id);
  const placeOf = (county: County, town: string, id: string) =>
    readCivPresence(county.town(town).state.world)?.residents[id]?.status ?? 'present';

  test('there and back by go_to, with an order on the road, through a power cut every hour', async () => {
    const { county, counterId } = await bricksOnTheCounter([SELLER, BUYER]);
    const [visitor] = adultsAlone(county.town(BUYER)) as [string];
    const home = county.town(BUYER).state.world.agents[visitor]!;
    const total = home.balance;
    const residence = home.residenceLocationId;
    buys(county, BUYER, counterId, BRICKS);
    await county.until(13);
    const gone = county.call(BUYER, visitor, 'go_to', { destination: '岭口镇', mode: 'transit' });
    expect(gone, JSON.stringify(gone)).toMatchObject({ ok: true });
    let back: unknown;
    let letter: string | undefined;
    const lettersHome = () =>
      Object.values(county.town(BUYER).state.information.messages).filter(
        (one) => one.recipientId === visitor && one.content === '路上小心。',
      );
    for (let cuts = 0; cuts < 25; cuts += 1) {
      await county.stopsBeforeCheckpoint();
      await county.until(county.state.epoch + 1);
      // Written while they are on the bus home already: it goes there, and after them back.
      if (back !== undefined && letter === undefined && !isThere(county, SELLER, visitor)) {
        adultsAlone(county.town(BUYER)).find(
          (id) =>
            id !== visitor &&
            county.call(BUYER, id, 'talk', { to_person: visitor, text: '路上小心。' }).ok,
        );
        letter = lettersHome()[0]?.id;
      }
      if (back === undefined && isThere(county, SELLER, visitor)) {
        expect(placeOf(county, BUYER, visitor)).toBe('away');
        // They read of what they have at home as theirs still, not as lost.
        const there = county.town(SELLER);
        const { visiting } = residentStanding(
          there.state,
          there.manifest,
          visitor,
          there['policies'](),
        );
        expect(visiting).toMatchObject({
          homeTown: '城关镇（chengguan）',
          residence: county.town(BUYER).state.world.locations[residence!]!.name,
        });
        expect(resultsToTell(there.state, visitor)).toEqual([]);
        const answer = county.call(SELLER, visitor, 'go_to', { destination: '城关镇' });
        // After the last bus it says when the next one goes, and they stay.
        if (answer.ok) back = answer;
        else expect(JSON.stringify(answer)).toContain('下一班');
      }
      if (letter !== undefined && placeOf(county, BUYER, visitor) === 'present') break;
    }
    expect(back).toBeDefined();
    await county.until(county.state.epoch + 6);
    expect(placeOf(county, BUYER, visitor)).toBe('present');
    expect(letter).toBeDefined();
    expect(lettersHome().map((one) => one.id)).toEqual([letter]);
    expect(county.town(BUYER).state.residents[visitor]!.unreadMessageIds).toContain(letter);
    const { fares, returned } = Object.values(
      readCivMigration(county.town(BUYER).state.world)!.journeys,
    ).reduce(
      (sum, { journey, status }) => ({
        fares: sum.fares + journey.fareCents,
        returned: sum.returned + (journey.returning && status === 'arrived' ? 1 : 0),
      }),
      { fares: 0, returned: 0 },
    );
    expect(returned).toBe(1);
    expect(fares).toBeGreaterThan(0);
    const now = county.town(BUYER).state.world.agents[visitor]!;
    expect(now.residenceLocationId).toBe(residence);
    expect(now.balance).toBeLessThanOrEqual(total);
    expect(county.trade(BUYER).flows[SELLER]).toMatchObject({
      arrived: { 砖: BRICKS },
      escrowPaidCents: PRICE_CENTS,
      refundsCents: 0,
    });
    expect(county.trade(SELLER).flows[BUYER]).toMatchObject({
      dispatched: { 砖: BRICKS },
      settlementsCents: PRICE_CENTS,
    });
    // Mail that comes again settles nothing twice.
    const heads = Object.values(county.runtimes).map(({ journal }) => journal.headHash);
    for (const envelope of civLedgerEnvelopes(county.ledger.records()).filter(
      ({ deliverAt, toTown }) => deliverAt <= county.now() && county.members.includes(toTown),
    ))
      for (const receipt of county.town(envelope.toTown).receiveFederationEnvelopes([envelope]))
        expect(receipt).toMatchObject({
          ok: false,
          error: expect.stringContaining('civ-envelope-duplicate') as string,
        });
    expect(Object.values(county.runtimes).map(({ journal }) => journal.headHash)).toEqual(heads);
    expect(audits(county)).toEqual([]);
  }, 120_000);

  test('what stands in the way is said before they set off, and families are known in both towns', async () => {
    const county = new County();
    for (const [id, town] of Object.entries(towns)) {
      const { state } = county.town(id);
      const { people, parentsOf } = town.civ!.migration!.relatives!;
      expect(Object.keys(parentsOf).length).toBeGreaterThan(0);
      for (const [child, parents] of Object.entries(parentsOf))
        for (const parent of parents) {
          const there = county.town(people.find((one) => one.id === parent)!.townId).state;
          const relation = (of: typeof state, from: string, to: string) =>
            familyOf(of, from).find((one) => one.id === to)?.relation;
          expect(relation(state, child, parent)).toMatch(/^(父亲|母亲)，\d+ 岁，住在/u);
          expect(relation(there, parent, child)).toMatch(/^(儿子|女儿)，\d+ 岁，住在/u);
          expect([canMessage(state, child, parent), canMessage(there, parent, child)]).toEqual([
            true,
            true,
          ]);
        }
    }
    await county.until(19);
    const runtime = county.town(BUYER);
    const [visitor] = adultsAlone(runtime) as [string];
    const late = county.call(BUYER, visitor, 'go_to', { destination: 'lingkou' });
    expect(JSON.stringify(late)).toMatch(/last-bus-gone.*第 2 天 07:30/u);
    await county.until(31);
    const short = county.call(BUYER, visitor, 'go_to', {
      destination: 'lingkou',
      cash_yuan: 10_000_000,
    });
    expect(JSON.stringify(short)).toContain('migration:fare-short');
    expect(runtime.state.residents[visitor]!.body?.intent?.status).not.toBe('active');
  });
});
