/**
 * Central color palette for Tiny Metropolis.
 * All terrain, water, vegetation, roads, buildings, vehicles, and sky colors
 * derive from this single source of truth for a bright, saturated, calm toy-diorama look.
 */

export const PALETTE = {
  // Terrain & Ground (target: #6DBE45, #9BD35A, #2E8B3E, sand #E8D9A0, cliffs #C9A66B)
  grassLight: 0x9bd35a,
  grassMid: 0x6dbe45,
  grassHill: 0x4ca642,
  grassForest: 0x2e8b3e,
  sandShore: 0xe8d9a0,
  cliffTan: 0xc9a66b,
  rockSlope: 0xc9a66b,
  rockAlpine: 0x6b7b8c,
  rockSnow: 0xf4f8fc,
  riverBed: 0x1b5c8e,

  // Water (target: #3B8FD4 deepening to teal #1F6FA8 with white shore foam)
  waterSurface: 0x3b8fd4,
  waterShallow: 0x3b8fd4,
  waterMid: 0x2a7ec0,
  waterDeep: 0x1f6fa8,
  waterFoam: 0xf2fbff,
  waterNightShallow: 0x123a5c,
  waterNightMid: 0x0c2845,
  waterNightDeep: 0x06162c,
  waterNightFoam: 0x8ca6bf,

  // Trees & Flora
  treePine: 0x2e8b3e,
  treePineDark: 0x1e6930,
  treeBroad: 0x52b847,
  treeBroadLight: 0x9bd35a,
  treeBark: 0x735138,
  nearGrassA: 0x78cb4f,
  nearGrassB: 0x4ea83e,
  flowers: [0xfde047, 0xf472b6, 0x60a5fa, 0xfffbeb, 0xfb923c] as readonly number[],

  // Roads, Bridges & Street Furniture (target: dark asphalt #3A3F47 with white markings)
  roadAsphalt: 0x3a3f47,
  roadAvenue: 0x323740,
  roadHighway: 0x282d35,
  roadFoundation: 0x8d887e,
  roadSidewalk: 0xd6d1c6,
  roadMedianGreen: 0x5ca156,
  roadMedianConcrete: 0xd4d8dc,
  roadLineYellow: 0xf0c756,
  roadLineWhite: 0xf5f4ee,
  bridgeDeck: 0xc6bca8,
  bridgeCornice: 0xddd6c7,
  bridgePilaster: 0xb8ae99,
  bridgeRail: 0xe5dfd2,
  bridgePier: 0xa89f8d,
  bridgeSteel: 0xdde5ed,
  flyoverDeck: 0x9aa2ab,
  flyoverCurb: 0xd4d9de,
  flyoverPier: 0x868e96,
  lampPost: 0x353c45,
  lampGlow: 0xffe494,
  seaLane: 0x38bdf8,

  // Buildings & Roofs (cream/white walls; red, terracotta, orange, teal roofs; pale-blue glass towers)
  buildingCream: 0xfaf3e6,
  buildingWhite: 0xf5f4ef,
  buildingWarmSand: 0xf0dec2,
  buildingSage: 0xdfece3,
  buildingBrick: 0xd66d52,
  buildingConcrete: 0xdbe4ed,
  buildingFoundation: 0x8f968f,
  buildingLawn: 0x6dbe45,
  buildingTrim: 0xf8f4ea,
  chimneyBrick: 0x9c4e43,

  roofRed: 0xd9483b,
  roofTerracotta: 0xcf6344,
  roofOrange: 0xe68a38,
  roofTeal: 0x2c8c8a,
  roofSlate: 0x4f6d82,
  roofFlat: 0x5c6875,

  glassTowerLight: 0x9bd3f0,
  glassTowerMid: 0x82c4e8,
  glassTowerTeal: 0x8ad0e8,
  glassFrame: 0xe4ecf2,

  indWallA: 0x8f99a3,
  indWallB: 0x9c8b7a,
  indRoof: 0x4f5a64,
  indMetal: 0xd2dae0,
  indStack: 0x6f5148,

  scaffoldWood: 0xc99c68,
  dustPuff: 0xeee7d8,

  // Vehicles, Ships & Pedestrians
  cars: [0xe04f44, 0x3b82f6, 0xf2b738, 0x39a86c, 0xf2f5f8] as readonly number[],
  trucks: [0xebeef2, 0xe08534, 0x5f748a] as readonly number[],
  buses: [0x2f7cf6, 0xf59e0b, 0x10b981] as readonly number[],
  ships: [0xc94f45, 0x326da8, 0x2d8f6f, 0xde9c36] as readonly number[],
  pedestrians: [0xef6f6c, 0x4ea8de, 0xf2cc8f, 0x81b29a, 0x7c6f9c] as readonly number[],
  headlightGlow: 0xfff1ba,

  // Atmosphere & Lighting
  skyDayZenith: 0x2d76cf,
  skyDayHorizon: 0x96cdf2,
  skyDuskHorizon: 0xe89c6c,
  skyNightHorizon: 0x132038,
  skyNightZenith: 0x091224,
  skyOvercast: 0x8296a8,
  sunDay: 0xfff3d8,
  sunDusk: 0xffa05c,
  sunNight: 0x88a9e0,
  hemiSkyDay: 0xb2dcff,
  hemiGroundDay: 0x5e9c46,
  hemiSkyNight: 0x283f66,
  hemiGroundNight: 0x1b242c,
  fillLightDay: 0x98c8ff,

  // Zones & Tool Ghosts
  zoneResLow: 0x67d478,
  zoneResHigh: 0x2ba84b,
  zoneComLow: 0x5ab2fa,
  zoneComHigh: 0x2674d1,
  zoneInd: 0xf0cb46,
  zoneIndHigh: 0xd99b26,
  zoneAllowed: 0xdaf0dd,
  ghostValid: 0x57db7b,
  ghostInvalid: 0xed6464,
} as const;

export function toCssHex(hex: number): string {
  return `#${(hex >>> 0).toString(16).padStart(6, '0')}`;
}
