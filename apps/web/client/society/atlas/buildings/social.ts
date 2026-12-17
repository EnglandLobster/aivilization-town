import type { BuildingModel } from '../models';
import {
  type Miniatures,
  awning,
  cream,
  door,
  fir,
  gold,
  roof,
  wood,
  windowPane,
  slate,
  snow,
  walls,
  clock,
  red,
} from './architecture';

export function parcel(m: Miniatures, x: number, y: number, z: number, size: number) {
  m.box('#d0853f', x, y, z, size, size * 0.84, size);
  m.box(cream, x, y, z, size * 0.18, size * 0.86, size * 1.01);
  m.box(cream, x, y, z, size * 1.01, size * 0.86, size * 0.18);
}

/** A postal clock house, loading arcade, enamel lockers and a brass parcel finial. */
export const postHouse: BuildingModel = (m) => {
  const navy = '#175174';
  walls(m, '#f7ba4c', -0.95, 1.55, 4, 3.6, 4.1);
  roof(m, -0.95, 3.6, -0.5, 4, 4.1, 1.5, navy, true);
  windowPane(m, -1.94, 1.5, 1.58, 1.4, 1.65, navy);
  door(m, 0, 1.58, navy);
  awning(m, -0.95, 2.62, 1.6, 4.08, navy);
  m.sign('快递驿站', -0.95, 3.17, 1.65, 3.4, 0.84, navy);
  walls(m, navy, 2, 0.43, 2.1, 5.36, 3.18);
  m.part('hip', navy, 2, 6, -1.16, 2.65, 1.45, 3.65);
  m.part('hip', snow, 2, 6.37, -1.16, 2.08, 1.1, 2.85);
  clock(m, 2, 4.18, 0.55, 1.65);
  parcel(m, 2, 7.22, -1.16, 1.12);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 4; j++) {
      const x = 1.4 + i * 0.62,
        y = 0.45 + j * 0.65;
      m.box(i === 1 ? gold : '#69a5bb', x, y, 0.65, 0.58, 0.6, 0.36);
      m.box(wood, x + 0.14, y, 0.85, 0.18, 0.06, 0.04);
    }
  for (let j = 0; j < 3; j++)
    parcel(m, 1.7 + 0.75 * (j % 2), 0.4 + 0.63 * Math.floor(j / 2), 1.6, 0.73);
  return 7.8;
};

export const cardHouse: BuildingModel = (m, site) => {
  walls(m, '#934e48', 0, 1.65, 5.7, 4.4, 4.4);
  roof(m, 0, 4.4, -0.55, 5.7, 4.4, 1.6, fir);
  door(m, 0, 1.69, fir);
  for (const x of [-1.7, 1.7]) windowPane(m, x, 1.56, 1.67, 1.5, 1.65);
  awning(m, 0, 2.72, 1.72, 5.68, fir);
  m.sign(site.name, 0, 3.68, 1.77, 4.22, 0.84, fir);
  for (const i of [-1, 0, 1]) {
    m.box(cream, i * 1.12, 5.7, 0.46, 1.06, 1.44, 0.36, -i * 0.24);
    m.box(i ? red : slate, i * 1.12, 5.7, 0.67, 0.46, 0.46, 0.05, 0.785);
  }
  return 6.7;
};
