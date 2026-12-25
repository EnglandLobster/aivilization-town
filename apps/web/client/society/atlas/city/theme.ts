import type { Style } from './buildings';
import type { Fleetlist, Vehicle } from './figures';

/** A piece of a delivered pack, `pack/name`. */
type Piece = string;
/** Something on the square: where on it in metres, how it is turned, how large, how far it shines. */
export type Show = {
  readonly piece: Piece;
  readonly x: number;
  readonly z: number;
  readonly turn?: number;
  readonly size?: number;
  readonly shines?: number;
  /** People walk round it at this distance. */
  readonly room?: number;
};
/** The light of an hour: the sun or the moon, the sky that lights the shadows, what the ground throws back. */
type Hour = {
  readonly sun: string;
  readonly power: number;
  readonly sky: string;
  readonly fill: number;
  readonly bounce: string;
  readonly haze: string;
};
export type Theme = {
  readonly hours: Record<'day' | 'dusk' | 'night', Hour>;
  /** Coming down into the streets at night the eye gets used to the lamps: the dark deepens between these scales. */
  readonly hush: { readonly from: number; readonly to: number; readonly deep: number };
  readonly lamps: { readonly main: Piece; readonly lane: Piece };
  /** The colour of the light of lamps and shops on the ground. */
  readonly glow: readonly [number, number, number];
  /** What hangs across the main street, and how far apart. */
  readonly garland: 'lights' | 'lanterns';
  readonly garlandColors: readonly string[];
  /** How many windows are lit of an evening, beside a European town. */
  readonly awake: number;
  /** Lantern lines along the water in this colour. */
  readonly lines: string | undefined;
  /** At the kerb between two lamps, named as often as they are to be met. */
  readonly furniture: readonly Piece[];
  /** What stands beside the door of a shop that is scenery. */
  readonly doors: readonly Piece[];
  /** Snow pushed aside from the carriageway, and how much of the kerb it takes. */
  readonly drift?: { readonly piece: Piece; readonly share: number; readonly size: number };
  readonly signals: boolean;
  /** Cars at the kerb, as a share of what the streets have room for. */
  readonly parked: number;
  readonly wash: number;
  /** See `shared.cream`. */
  readonly cream: number;
  readonly mist: number;
  /** How much drives, beside a European town, and what: shares that add up to one. */
  readonly traffic: number;
  readonly mix: Record<Vehicle, number>;
  /** Metres of river to a boat. */
  readonly boats: number;
  readonly square: readonly Show[];
  readonly shrubs: readonly Piece[];
  readonly banks: readonly Piece[];
  readonly boat: Piece;
  /** Over the narrow water in the town, every so many metres. */
  readonly bridge: { readonly piece: Piece; readonly size: number } | undefined;
  /** Over the river; its deck is level with the street. */
  readonly crossing: { readonly piece: Piece; readonly long: number; readonly wide: number };
  readonly country: { readonly open: readonly Piece[]; readonly wooded: readonly Piece[] };
  /** Three sorts of trees with their height in metres; `leafy` ones are round from far away. */
  readonly trees: readonly {
    readonly kinds: readonly (readonly [Piece, tall: number])[];
    readonly leafy?: boolean;
  }[];
  /** Beside the water of the town. */
  readonly waterside: Piece | undefined;
  /** An old tree where a street comes to the river. */
  readonly bridgehead?: Piece;
  readonly people: readonly string[];
  readonly garage: Fleetlist;
  /** What goes up and down the river. */
  readonly afloat: readonly Piece[];
  readonly animals: {
    readonly square: readonly string[];
    readonly streets: readonly string[];
    readonly farms: readonly string[];
  };
  readonly ground: {
    /** How much of the yards between the houses is laid with old slabs, 0 to 1. */
    readonly paved: number;
    /** 0 asphalt with its markings, 1 old stone slabs. */
    readonly slab: number;
    /** Roads of trodden snow, 0 or 1. */
    readonly packed: number;
    /** How high the snow lies and is banked; 0 where none falls: grass, bare trees and tiles show. */
    readonly cover: number;
    readonly fields: number;
    readonly earth: readonly [number, number, number];
    /** Winter grass, where no snow lies. */
    readonly grass: readonly [number, number, number];
    readonly ice: number;
    readonly water: readonly [number, number, number];
  };
};

const stalls = (pieces: readonly Piece[]): Show[] =>
  [...Array.from({ length: 8 }, (_, i) => (i - 3.5) * 6.7), -24, -17, 17, 24].map((x, i) => ({
    piece: pieces[i % pieces.length]!,
    x,
    z: i < 8 ? -13.5 : 13.5,
    turn: i < 8 ? 0 : Math.PI,
    shines: 7.5,
  }));

const cars = ['vehicles/car-sedan', 'vehicles/car-hatch', 'vehicles/car-coupe'];
export const themes: Record<Style, Theme> = {
  eu: {
    hush: { from: 8, to: 17, deep: 0.5 },
    hours: {
      day: {
        sun: '#ffd08c',
        power: 5.6,
        sky: '#b8caf6',
        fill: 2.3,
        bounce: '#e6c9aa',
        haze: '#e3e6ee',
      },
      dusk: {
        sun: '#ffa76c',
        power: 3.6,
        sky: '#a79cd6',
        fill: 2.2,
        bounce: '#b58468',
        haze: '#c3a3b0',
      },
      night: {
        sun: '#ccd2f0',
        power: 1.45,
        sky: '#97a0c6',
        fill: 2.35,
        bounce: '#c98a52',
        haze: '#454a74',
      },
    },
    lamps: { main: 'street-props/lamp_double', lane: 'street-props/lamp_classic' },
    glow: [1.85, 0.94, 0.34],
    garland: 'lights',
    garlandColors: ['#ffd27a', '#ff5a3c', '#ffd27a', '#66e08d'],
    awake: 1,
    lines: undefined,
    furniture: [
      'street-props/bench',
      'street-props/bench',
      'street-props/trash_bin',
      'street-props/planter',
      'street-props/planter',
      'street-props/mailbox',
      'street-props/bike_rack',
      'street-props/phone_booth',
      'street-props/fire_hydrant',
      'street-props/parking_sign',
    ],
    doors: [
      'street-props/planter',
      'street-props/planter',
      'street-props/bench',
      'street-props/newsstand',
      'street-props/firewood',
    ],
    signals: true,
    parked: 1,
    wash: 0,
    cream: 0.8,
    mist: 0.06,
    traffic: 1,
    mix: { car: 0.5, wagon: 0.16, van: 0.1, truck: 0.06, bus: 0.05, bike: 0.13 },
    boats: 90,
    square: [
      ...stalls([
        'street-props/market_wine',
        'street-props/market_bakery',
        'street-props/market_toys',
        'street-props/market_grill',
      ]),
      { piece: 'street-props/christmas_tree', x: 0, z: 0, size: 1.3, shines: 19, room: 4.6 },
      { piece: 'street-props/carousel', x: -16, z: 1, shines: 13, room: 5.4 },
      { piece: 'street-props/fountain', x: 16, z: 1, room: 3.8 },
      { piece: 'street-props/bench', x: -8, z: -6 },
      { piece: 'street-props/bench', x: 8, z: -6 },
      { piece: 'street-props/bench', x: -8, z: 7, turn: Math.PI },
      { piece: 'street-props/bench', x: 8, z: 7, turn: Math.PI },
    ],
    shrubs: [
      'nature/shrub_berry',
      'nature/shrub_evergreen',
      'nature/shrub_evergreen',
      'nature/hedge_snow',
      'nature/veggie_bed',
    ],
    banks: ['nature/reeds', 'nature/reeds', 'nature/rock_cluster'],
    boat: 'street-props/boat',
    bridge: undefined,
    crossing: { piece: 'bridges/bridge_eu', long: 60, wide: 13 },
    country: { open: ['nature/haystack'], wooded: ['nature/rock_crag', 'nature/rock_boulder'] },
    trees: [
      {
        kinds: [
          ['nature/pine_spruce_tall', 12.2],
          ['nature/pine_young', 3.9],
        ],
      },
      {
        kinds: [
          ['nature/pine_spruce_pyramid', 9.2],
          ['nature/pine_scots', 11.1],
        ],
      },
      {
        kinds: [
          ['nature/pine_fir_wide', 7.6],
          ['nature/pine_snow_bend', 8.6],
        ],
      },
    ],
    waterside: undefined,
    people: ['people', 'people-2'],
    garage: {
      car: {
        common: cars,
        rare: [
          'vehicles/taxi',
          'vehicles/car-vintage',
          'vehicles/police-car',
          'vehicles-2/sports-car',
          'vehicles-2/classic-car',
        ],
      },
      wagon: { common: ['vehicles/car-wagon', 'vehicles/car-suv'], rare: [] },
      van: { common: ['vehicles/van'], rare: ['vehicles/ambulance'] },
      truck: {
        common: ['vehicles/box-truck', 'vehicles/flatbed-truck'],
        rare: [
          'vehicles-2/garbage-truck',
          'vehicles-2/fire-truck',
          'vehicles-2/cement-mixer',
          'vehicles-2/fuel-tanker',
          'vehicles-2/horse-carriage',
        ],
      },
      bus: {
        common: ['vehicles/bus', 'vehicles-2/double-decker-bus'],
        rare: ['vehicles-2/school-bus'],
      },
      bike: {
        common: ['vehicles/bicycle-rider', 'vehicles/bicycle-rider'],
        rare: ['vehicles/cargo-trike', 'vehicles-2/motorcycle-rider'],
      },
    },
    afloat: [
      'river-props/barge',
      'river-props/tour-boat',
      'river-props/fishing-boat',
      'river-props/tugboat',
    ],
    animals: {
      square: ['pigeon', 'pigeon', 'pigeon', 'dog-corgi'],
      streets: ['dog-husky', 'dog-corgi', 'dog-shiba', 'cat-tuxedo'],
      farms: ['sheep', 'sheep', 'sheep', 'cow', 'horse', 'goose'],
    },
    ground: {
      paved: 0.5,
      slab: 0,
      packed: 0,
      cover: 0,
      fields: 1,
      earth: [0.27, 0.2, 0.13],
      grass: [0.215, 0.21, 0.105],
      ice: 0,
      water: [0.07, 0.2, 0.27],
    },
  },
  cn: {
    hush: { from: 2.6, to: 6.4, deep: 0.46 },
    hours: {
      day: {
        sun: '#ffd49a',
        power: 5.4,
        sky: '#b9d0f0',
        fill: 2.1,
        bounce: '#e6cdb4',
        haze: '#e6e9ea',
      },
      dusk: {
        sun: '#ffad7c',
        power: 3.4,
        sky: '#a5a2cc',
        fill: 2.3,
        bounce: '#bd7f68',
        haze: '#bfa5aa',
      },
      night: {
        sun: '#ccd6ea',
        power: 1.3,
        sky: '#94a3c6',
        fill: 2.0,
        bounce: '#b0744a',
        haze: '#474c68',
      },
    },
    lamps: { main: 'props-cn/lantern_pole', lane: 'props-cn/lamp_bluestone' },
    glow: [1.55, 0.62, 0.24],
    garland: 'lanterns',
    garlandColors: ['#ff3a24'],
    awake: 1.15,
    lines: '#ff3a24',
    furniture: [
      'props-cn/scooter_ev',
      'props-cn/scooter_ev',
      'props-cn/trike',
      'props-cn/drying_pole',
      'props-cn/plum_red',
      'props-cn/wintersweet',
      'props-cn/lantern_pole',
      'props-cn/taihu_rock',
    ],
    doors: [
      'props-cn/lantern_single',
      'props-cn/lantern_single',
      'props-cn/plum_red',
      'props-cn/wintersweet',
      'props-cn/trike',
    ],
    signals: false,
    parked: 0.3,
    wash: 1,
    cream: 0,
    mist: 0.12,
    traffic: 0.45,
    mix: { car: 0.16, wagon: 0.04, van: 0.24, truck: 0.04, bus: 0.02, bike: 0.5 },
    boats: 34,
    square: [
      ...stalls([
        'props-cn/stall_couplet',
        'props-cn/stall_nuts',
        'props-cn/stall_sugar',
        'props-cn/stall_cured',
        'props-cn/stall_sweets',
        'props-cn/stall_decor',
        'props-cn-2/stall_niangao',
        'props-cn-2/stall_candles',
        'props-cn-2/stall_flowers',
      ]),
      { piece: 'props-cn/lantern_fish', x: -9, z: 1, size: 1.6, shines: 10, room: 1.8 },
      { piece: 'props-cn/lantern_rabbit', x: 10, z: -2, size: 1.6, shines: 10, room: 1.8 },
      { piece: 'props-cn-2/lantern_festival_big', x: 0, z: 0, size: 1.15, shines: 18, room: 4 },
      { piece: 'props-cn/lion_dance', x: 3, z: 7 },
      { piece: 'props-cn/stone_lion', x: -5, z: -15.5 },
      { piece: 'props-cn/stone_lion', x: 5, z: -15.5 },
      { piece: 'props-cn/well', x: 20, z: 5 },
      { piece: 'props-cn-2/couplet_long_table', x: -15, z: 6, shines: 6, room: 2.6 },
    ],
    shrubs: [
      'nature/shrub_evergreen',
      'nature/veggie_bed',
      'props-cn/bamboo_grove',
      'props-cn-2/plum_blossom_snow',
      'props-cn/wintersweet',
      'props-cn/wintersweet',
    ],
    banks: ['nature/reeds'],
    boat: 'props-cn/boat_wupeng',
    bridge: { piece: 'props-cn-2/bridge_arch_8', size: 0.95 },
    crossing: { piece: 'bridges/bridge_cn', long: 60, wide: 11 },
    country: { open: ['nature/veggie_bed', 'nature/haystack'], wooded: ['props-cn/bamboo_grove'] },
    trees: [
      { kinds: [['props-cn/bamboo_grove', 5.8]], leafy: true },
      {
        kinds: [
          ['props-cn-3/camphor_tall', 8.2],
          ['props-cn-3/camphor_spreading', 7.2],
        ],
        leafy: true,
      },
      {
        kinds: [
          ['props-cn/willow_snow', 6.7],
          ['props-cn-3/persimmon_fruit', 5.4],
        ],
        leafy: true,
      },
    ],
    waterside: 'props-cn-2/willow_snow_lean',
    bridgehead: 'props-cn-3/banyan_bridgehead',
    people: ['people-cn'],
    garage: {
      car: { common: cars, rare: ['vehicles/taxi'] },
      wagon: { common: ['vehicles/car-suv'], rare: ['vehicles/car-wagon'] },
      van: { common: ['vehicles/van'], rare: [] },
      truck: { common: ['vehicles/flatbed-truck'], rare: ['vehicles/box-truck'] },
      bus: { common: ['vehicles/van'], rare: [] },
      bike: {
        common: ['vehicles/bicycle-rider', 'vehicles-2/motorcycle-rider', 'props-cn/trike'],
        rare: ['vehicles/cargo-trike'],
      },
    },
    afloat: ['props-cn/boat_wupeng', 'props-cn/boat_yaolu', 'props-cn/boat_wupeng'],
    animals: {
      square: ['pigeon', 'pigeon', 'dog-shiba'],
      streets: ['cat-ginger', 'chicken', 'chicken', 'duck', 'duck', 'goose', 'cat-tuxedo'],
      farms: ['chicken', 'chicken', 'goose', 'duck', 'cow'],
    },
    ground: {
      paved: 0.62,
      slab: 1,
      packed: 0,
      cover: 0,
      fields: 1,
      earth: [0.17, 0.225, 0.09],
      grass: [0.2, 0.22, 0.105],
      ice: 0,
      water: [0.07, 0.24, 0.21],
    },
  },
  jp: {
    hush: { from: 8, to: 17, deep: 0.45 },
    hours: {
      day: {
        sun: '#ffd9a0',
        power: 4.0,
        sky: '#a9c6fc',
        fill: 1.75,
        bounce: '#d8cdc4',
        haze: '#e4ecf8',
      },
      dusk: {
        sun: '#ffb088',
        power: 3.2,
        sky: '#9aa0de',
        fill: 2.0,
        bounce: '#b08a80',
        haze: '#b9a8c6',
      },
      night: {
        sun: '#c4d4fa',
        power: 1.2,
        sky: '#8198d8',
        fill: 1.4,
        bounce: '#9a765c',
        haze: '#42527f',
      },
    },
    lamps: { main: 'props-jp/wood_street_lamp', lane: 'props-jp/stone_lantern' },
    glow: [1.6, 0.86, 0.36],
    garland: 'lanterns',
    garlandColors: ['#ffe0a0', '#ffe0a0', '#ff6a3c'],
    awake: 1.9,
    lines: '#ffd092',
    furniture: [
      'props-jp/vending_red',
      'props-jp/vending_blue',
      'props-jp/postbox',
      'props-jp/hydrant',
      'props-jp/snowman',
      'props-jp/kadomatsu',
      'props-jp/noren_rack',
      'props-jp/onsen_teyu',
      'props-jp/stone_lantern',
    ],
    drift: { piece: 'props-jp/snow_wall_6m', share: 0.95, size: 0.8 },
    doors: [
      'props-jp/noren_rack',
      'props-jp/noren_rack',
      'props-jp/kadomatsu',
      'props-jp/yakiimo_cart',
      'props-jp/snowman',
    ],
    signals: false,
    parked: 0.45,
    wash: 0,
    cream: 0,
    mist: 0.4,
    traffic: 0.5,
    mix: { car: 0.42, wagon: 0.12, van: 0.28, truck: 0.1, bus: 0.04, bike: 0.04 },
    boats: 90,
    square: [
      ...stalls(['props-jp/oden_stall', 'props-jp/daruma_stall', 'props-jp/yakiimo_cart']),
      { piece: 'props-jp/onsen_ashiyu', x: 0, z: 0, size: 1.3, shines: 12, room: 3 },
      { piece: 'props-jp/torii_wood', x: 0, z: 12, size: 1.3 },
      { piece: 'props-jp/kamakura', x: -17, z: 1, size: 1.2, shines: 7, room: 2.8 },
      { piece: 'props-jp/kamakura', x: -11, z: 5, shines: 6, room: 2.8 },
      { piece: 'props-jp/shimenawa_sugi', x: 17, z: -1, size: 1.2, room: 2.4 },
      { piece: 'props-jp/snowman', x: 9, z: 6 },
      { piece: 'props-jp/onsen_teyu', x: -5, z: -6, room: 2.2 },
      ...[-6, 6].flatMap((x) =>
        [-8, -2, 4, 10].map((z) => ({ piece: 'props-jp/stone_lantern', x, z, shines: 6 })),
      ),
    ],
    shrubs: [
      'nature/shrub_snow_ball',
      'props-jp/rock_snow_1',
      'nature/grass_snow',
      'props-jp-2/snow_pile_2',
    ],
    banks: ['props-jp/rock_snow_1', 'props-jp/rock_snow_2', 'props-jp/rock_snow_3'],
    boat: 'props-jp/rock_snow_2',
    bridge: { piece: 'props-jp/red_bridge', size: 0.62 },
    crossing: { piece: 'bridges/bridge_jp', long: 44, wide: 10 },
    country: {
      open: ['props-jp/rock_snow_2'],
      wooded: ['props-jp/rock_snow_1', 'props-jp/rock_snow_3'],
    },
    trees: [
      {
        kinds: [
          ['props-jp/sugi_1', 13.6],
          ['props-jp/sugi_2', 9.8],
        ],
      },
      { kinds: [['props-jp/sugi_3', 9.4]] },
      {
        kinds: [
          ['props-jp/sugi_1', 13.6],
          ['props-jp/larch', 11.4],
        ],
      },
    ],
    waterside: 'props-jp/sakura_bare',
    people: ['people-jp'],
    garage: {
      car: {
        common: ['vehicles/car-hatch', 'vehicles/car-hatch', 'vehicles/car-suv'],
        rare: ['vehicles/taxi'],
      },
      wagon: { common: ['vehicles/car-wagon', 'vehicles/car-suv'], rare: [] },
      van: { common: ['props-jp/kei_truck'], rare: ['vehicles/van'] },
      truck: { common: ['props-jp/snowplow'], rare: ['vehicles/box-truck'] },
      bus: { common: ['vehicles/bus'], rare: [] },
      bike: { common: ['vehicles/bicycle-rider'], rare: [] },
    },
    afloat: [],
    animals: {
      square: ['dog-shiba', 'crow'],
      streets: ['dog-shiba', 'cat-ginger', 'cat-tuxedo', 'crow', 'crow'],
      farms: ['chicken', 'cow', 'crow'],
    },
    ground: {
      paved: 0,
      slab: 0.35,
      packed: 1,
      cover: 1.35,
      fields: 0.15,
      earth: [0.5, 0.52, 0.56],
      grass: [0.25, 0.25, 0.13],
      ice: 0.25,
      water: [0.04, 0.13, 0.17],
    },
  },
};

/** Only the town in the hills has snow; the others lie in the same winter under a clear sky. */
export const snowy = (style: Style): boolean => themes[style].ground.cover > 0;
