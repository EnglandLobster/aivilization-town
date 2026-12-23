import { activeMaterialWorkstations } from './residentMaterials';
import {
  applyPremisesEvent,
  premisesStorageCapacity,
  premisesWorkstationCapacity,
  premisesServiceFacilityCapacity,
  type PremisesFacilityUsePolicy,
} from '@aivilization/premises';
import { materialLocationStorageUsage } from '@aivilization/materials';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { WorldProjection } from './projection';
import { mayOperateWorldPremises, premisesAtLocation } from './premisesAccess';
import { laborWorkstationsInUse, stationsInUse } from './townFacilities';
import type { ResidentPremisesPayload } from './residentPremises';
