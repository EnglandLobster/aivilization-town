/**
 * Pins of the v0 town tables that live outside `@aivilization/content` (town-definition refactor,
 * step 0 guard rails; the content tables are pinned in packages/content/src/v0TablePins.test.ts).
 *
 * HOW TO UPDATE THESE PINS. The refactor (specs/TOWN_DEFINITION_REFACTOR.md) must leave every v0
 * value unchanged. A step may update a pin here only when it ADDS a field without changing any
 * existing value, and its commit message must say which pin moved and why. Changing an existing
 * value is a new town definition, never an edit of v0. Run this file to see the new digests.
 * money-cents-v1 moved TOWN_DISTRICT_ENDOWMENT, INTERDEPENDENT_ECONOMY and officeRosters once: the
 * same amounts, written in whole cents.
 */
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import { processedGoods } from '@aivilization/economy';
import { createPremisesPolicy, PUBLIC_LAND_USE_POLICY } from '@aivilization/premises';
import { expect, test } from 'vitest';
import { digest } from './journal';
import { presetPublicOffices } from './publicGovernancePolicy';
import { INTERDEPENDENT_ECONOMY, TOWN_FEATURES, TOWN_INFRASTRUCTURE } from './runProfile';

/** The office roster for every combination of the six switches that shape it (2^6 rosters). */
function everyOfficeRoster() {
  return Array.from({ length: 2 ** 6 }, (_, mask) => {
    const on = (bit: number) => (mask & (1 << bit)) !== 0;
    const options: Parameters<typeof presetPublicOffices>[0] = {
      immigration: on(0),
      relief: on(1),
      transit: on(2),
      services: on(3),
      logistics: on(4),
      courts: on(5),
    };
    return { options, offices: presetPublicOffices(options) };
  });
}

test('v0 tables outside content are byte-stable', () => {
  expect({
    // premises: construction materials, caps and rates (resident-premises-v2) and public land use.
    // Step 6a: the calibration is v0 definition data (`premises.policy`); same policy, same pin.
    PREMISES_POLICY: digest(createPremisesPolicy(TOWN_DEFINITION_V0.premises.policy)),
    PUBLIC_LAND_USE_POLICY: digest(PUBLIC_LAND_USE_POLICY),
    // What each district brings (treasury, bank, market pools), and the goods the
    // raw-materials-only outside market leaves out. Step 6a: v0 definition data
    // (`founding.endowment`) and derived from its goods; same values, same pins.
    TOWN_DISTRICT_ENDOWMENT: digest(TOWN_DEFINITION_V0.founding.endowment),
    PROCESSED_COMMODITIES: digest([...processedGoods(TOWN_DEFINITION_V0.economy.goods)].sort()),
    // oS/runProfile.ts: the profile feature bundle, the interdependent economy, the umbrella.
    TOWN_FEATURES: digest(TOWN_FEATURES),
    INTERDEPENDENT_ECONOMY: digest(INTERDEPENDENT_ECONOMY),
    TOWN_INFRASTRUCTURE: digest(TOWN_INFRASTRUCTURE),
    // oS/publicGovernancePolicy.ts: the public offices (seats, actions, terms, salaries).
    officeRosters: digest(everyOfficeRoster()),
  }).toEqual({
    PREMISES_POLICY: 'f8741e959acc1f36b923623eee4114aa3e6aff8100c3fcadde40dd1dca5e618b',
    PUBLIC_LAND_USE_POLICY: 'e19efb48ad7cb4e1486f4b16252e5d9b00cfc7fef7b717c3822053d2d553181f',
    TOWN_DISTRICT_ENDOWMENT: '75d29034cb782031034f5222b4db1f4dd2e51bbcddb91444c329fc8fdbffb18e',
    PROCESSED_COMMODITIES: '733249baa1bfbaefedb77bf883d9871f4017d4b2bb8561682f9fabaddd4f8e66',
    TOWN_FEATURES: 'c51ce14f69552f47eabec6d82b8e782190154de57990dfebf07d4a566f6b2244',
    INTERDEPENDENT_ECONOMY: 'd7912dedc01a2a5242a3ff2e089b411839e2ed9beb6b184f8c1394c1dc278cca',
    TOWN_INFRASTRUCTURE: '524385e1ad5cd4b517a41c7730f0e3ab15cda60e6dd3c909672d2c08212fbeb9',
    officeRosters: '72fa20c33eb6164e81704d8482a808b43da2b8b095b822764563b883b7ac8d05',
  });
});
