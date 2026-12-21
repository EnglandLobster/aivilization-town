import { type TownDefinition } from '@aivilization/worker';

/**
 * The `init` gate (RFC §4 D14, Track D). Definition audit v2 was removed in Item 157; county-g2
 * towns are validated at founding by `assertTownDefinition`.
 */
export function assertDefinitionAuditGate(_definition: TownDefinition): void {
  void _definition;
}
