import {
  createTownManifest,
  OPEN_SOCIETY_MAX_RESIDENTS,
  TOWN_REPLY_WAKE,
  townLifeFeatures,
  type OpenSocietyManifest,
} from '@aivilization/worker';
import { integer, print, type OperatorCommand } from './command';
import { openOperatorRuntime } from './runtime';

type Founding = NonNullable<Parameters<typeof createTownManifest>[0]>;

/** Every town is founded whole: people meet, talk, keep habits, go hungry, remember. */
export function foundingManifest(input: Partial<Founding>): OpenSocietyManifest {
  const life = townLifeFeatures();
  return createTownManifest({
    ...life,
    interrupts: { ...life.interrupts, replyWake: TOWN_REPLY_WAKE },
    socialNeed: true,
    vitality: true,
    residentMemory: true,
    ...input,
  });
}

/** The county town of 2024 with so many residents, laid out by the seed. */
export const townManifest = (count: number, seed?: string): OpenSocietyManifest =>
  foundingManifest({
    count,
    initialization: 'settled',
    ...(seed === undefined ? {} : { seed }),
  });

/** `init`: founds a town. */
export const initCommand: OperatorCommand = {
  name: 'init',
  help: [
    '  init    --root DIR [--count 40] [--seed STRING]   (one town, 40 to 300 residents; the same seed founds the same town)',
  ],
  run({ root, values }) {
    const { runtime } = openOperatorRuntime(
      root,
      townManifest(integer(values.count ?? '40', 1, OPEN_SOCIETY_MAX_RESIDENTS), values.seed),
    );
    try {
      print({
        root,
        residents: runtime.manifest.residents.map((resident) => resident.id),
        townDefinition: runtime.manifest.provenance.townDefinition,
      });
    } finally {
      runtime.close();
    }
  },
};
