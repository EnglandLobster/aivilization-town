import { matchesRequirement, type Requirement } from '@aivilization/industry';
import type { TownDefinition } from '@aivilization/world';
import { parseEnterprisePartyId } from '@aivilization/world';
import { residentIdentity } from '../residentIdentity';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { timeText, yuanText } from '../units/humanUnits';

const DAY_MS = 86_400_000;
