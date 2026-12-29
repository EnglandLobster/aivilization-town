/**
 * The manifests of `../manifest` and `../runProfile`, for tests: founding a county grows its houses
 * and prices its land, which takes seconds, and most tests found the same few. Each founding is worked
 * out once in a process; every test gets a copy of its own.
 */
import { createOpenSocietyManifest as openSocietyManifest } from '../manifest';
import { createTownManifest as townManifest } from '../runProfile';
import type { OpenSocietyManifest } from '../types';

type Options = Parameters<typeof openSocietyManifest>[0];
const founded = new Map<string, OpenSocietyManifest>();
const once =
  (kind: string, found: (options: Options) => OpenSocietyManifest) =>
  (options: Options = {}): OpenSocietyManifest => {
    const key = `${kind} ${JSON.stringify(options)}`;
    const known = founded.get(key) ?? found(options);
    founded.set(key, known);
    return structuredClone(known);
  };

export const createOpenSocietyManifest = once('open', openSocietyManifest);
export const createTownManifest = once('town', townManifest);
