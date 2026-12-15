import { seed } from '../layout';
import type { BuildingModel } from '../models';
import {
  awning,
  barrel,
  bench,
  brick,
  chimney,
  cream,
  door,
  fir,
  garland,
  gold,
  oak,
  pine,
  roof,
  sidePanes,
  sides,
  slate,
  snow,
  terrace,
  walls,
  windowPane,
  wood,
} from './architecture';

// The shell and the finished facade occupy the same foundation, facing the street.
export const worksite: BuildingModel = (m, site) => {
  const width = site.building?.uses?.[0] === 'residential' ? 5.2 : 6;
  m.box('#978779', 0, 0.24, 0, width + 0.35, 0.35, 4.7);
  for (const side of sides) {
    m.box(brick, side * (width / 2 - 0.14), 0.94, 0, 0.28, 1.2, 4.4);
    for (const z of [-2, 0, 2]) {
      m.box(oak, side * (width / 2 - 0.16), 1.86, z, 0.23, 3.4, 0.23);
      m.box(wood, 0, 3.5, z, width, 0.22, 0.18);
      for (const i of sides) m.box(oak, 1.45 * i, 4.19, z, 3.35, 0.16, 0.2, -i * 0.45);
    }
    m.box(oak, side * (width / 2 - 0.16), 3.39, 0, 0.24, 0.27, 4.7);
    for (const x of [-2.8, -1.4, 0, 1.4, 2.8])
      m.part('post', slate, x, 1.76, side * 2.49, 0.09, 3.4, 0.09);
    m.box(oak, 0, 2.1, side * 2.5, 5.9, 0.14, 0.59);
    m.box(gold, 0, 3.24, side * 2.5, 5.8, 0.08, 0.08);
    for (const x of [-2.1, -0.7, 0.7, 2.1])
      m.box(slate, x, 1.19, side * 2.5, 2.17, 0.08, 0.08, side * 0.85);
    m.box(gold, side * 1.98, 0.67, 3.48, 2.8, 0.27, 0.16);
    for (let i = -3; i <= 3; i++)
      m.box(slate, side * 1.98 + 0.38 * i, 0.67, 3.58, 0.2, 0.26, 0.05, 0.4);
    for (const x of [1, 3]) m.box(wood, side * x, 0.45, 3.48, 0.11, 0.87, 0.13);
    m.bulb(side * 3, 1, 3.48, 0.23);
  }
  m.box(wood, 0, 4.89, 0, 0.22, 0.24, 4.52);
  for (let i = 0; i < 5; i++)
    for (let j = 0; j < 4; j++)
      m.box(
        i % 2 ? brick : '#cb6842',
        -2.8 + j * 0.52 + (i % 2) * 0.19,
        0.24 + 0.25 * i,
        2.96,
        0.48,
        0.22,
        0.44,
      );
  for (const x of [1.4, 1.87]) m.box(wood, x, 1.63, 2.94, 0.08, 3.19, 0.08, 0, 0, -0.33);
  for (let i = 1; i <= 8; i++) m.box(oak, 1.63, 0.35 * i, 3.47 - 0.12 * i, 0.56, 0.07, 0.08);
  barrel(m, 2.64, 2.98, 0.96, slate);
  m.sign('施工中', 0, 2.77, 2.64, 2.04, 0.65, '#9e431b');
  return 5;
};

export const newBuilding: BuildingModel = (m, site) => {
  const b = site.building!;
  const variant = seed(b.id);
  const trim = [fir, '#953533', '#2d527b', '#764355'][variant % 4]!;
  const home = b.uses?.[0] === 'residential';
  const shop = b.uses?.[0] === 'commercial' || b.uses?.[0] === 'mixed';
  const width = home ? 5.2 : 6;
  const levels = Math.max(1, Math.min(b.floors ?? 1, 4));
  const top = levels * 2.6 + 0.9;
  const masonry = home
    ? ['#d19d71', '#b97857', '#d7bb98']
    : shop
      ? ['#b8593e', '#b8734c', '#92504a']
      : ['#8397a2', '#97a2a1', '#778a9e'];
  walls(m, masonry[(variant >>> 3) % masonry.length]!, 0, 2.2, width, top, 4.4);
  for (let i = 0; i < levels; i++) {
    const y = i * 2.6 + 1.52;
    sidePanes(m, width / 2, 0, y, 2 + ((variant >>> 6) % 2));
    if (i > 0) {
      m.box(cream, 0, y - 1.29, 2.25, width + 0.13, 0.13, 0.26);
      for (const x of [-1.75, 0, 1.75]) windowPane(m, x, y, 2.25, 1.03, 1.31, trim);
    }
  }
  if (home) {
    roof(m, 0, top, 0, width, 4.4, 1.72, trim, (variant >>> 7) % 2 === 1);
    chimney(m, -1.7, -0.76, top + 1.72);
    door(m, -0.88, 2.25, trim);
    windowPane(m, 1.21, 1.62, 2.27, 1.64, 1.22);
    roof(m, -0.88, 2.52, 2.79, 1.75, 1.21, 0.63, trim);
    for (const side of sides) m.box(wood, -0.88 + 0.92 * side, 1.31, 3.28, 0.14, 2.54, 0.14);
    garland(m, 0, top - 0.2, 2.37, width - 0.35);
    pine(m, -3.19, 1.7, 3.1);
    bench(m, 1.48, 3.06);
    return top + 2.08;
  }
  terrace(m, 0, top, 0, width, 4.4, slate);
  if (shop) {
    door(m, 0, 2.22, trim);
    for (const side of sides) {
      const x = 1.79 * side;
      windowPane(m, x, 1.53, 2.24, 1.7, 1.65, trim);
      awning(m, x, 2.72, 2.24, 2.08, trim, 5 + 2 * ((variant >>> 8) % 3));
      for (let i = 0; i < 7; i++)
        m.box(i % 2 ? cream : '#e9c097', side * 2.89, 0.48 + 0.45 * i, 2.23, 0.39, 0.25, 0.17);
      m.box(trim, side * 2.63, 0.4, 3.23, 0.64, 0.6, 0.64);
      pine(m, side * 2.63, 3.23, 1.59);
    }
    m.box(trim, 0, top + 0.37, 2.13, 4.42, 0.88, 0.31);
    m.box(snow, 0, top + 0.86, 2.13, 4.63, 0.14, 0.42);
    m.sign('商 用 楼', 0, top + 0.36, 2.34, 3.63, 0.76, trim);
    garland(m, 0, top - 0.27, 2.44, width - 0.5);
    for (const side of sides) m.bulb(side * 0.83, 2.59, 2.55, 0.23);
    // A snow-capped glass lantern and raised masonry parapet.
    m.box(slate, 0, top + 0.54, -0.41, 3.55, 0.48, 1.99);
    windowPane(m, 0, top + 0.64, 0.59, 3.31, 0.48);
    roof(m, 0, top + 0.99, -0.41, 3.63, 2.19, 0.69, trim, true);
    return top + 2;
  }
  for (let i = 0; i < 8; i++)
    m.box(i % 2 ? slate : '#536777', -0.84, 0.39 + i * 0.28, 2.25, 3.2, 0.27, 0.14);
  door(m, 1.93, 2.24, trim);
  for (const x of [-2, -0.64, 0.72, 2.08]) windowPane(m, x, top - 0.59, 2.26, 1, 0.48);
  for (let i = 0; i < 3; i++) m.box(oak, -1.85 + 0.86 * i, 0.53, 3.08, 0.81, 0.82, 0.81);
  return top + 0.5;
};
