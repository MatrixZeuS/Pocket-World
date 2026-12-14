/**
 * Centralized player-facing onboarding, progressive unlock, and start-flow strings.
 * Kept in one module so all tutorial and guidance copy can be localized cleanly.
 */

export const STRINGS = {
  startFlow: {
    sectionLabel: 'Start style',
    guidedTitle: 'Guided start',
    guidedBadge: 'Recommended',
    guidedSubtitle: 'Flat valley, $90,000 budget, tools unlock step by step',
    freeTitle: 'Free play',
    freeSubtitle: 'Standard map, $65,000 budget, all starting tools open',
    starterMapWelcome: 'Welcome to your starter valley. Follow the road stub to build your first block.',
    freeMapGenerated: (seed: string, modeLabel: string, sandbox: boolean) =>
      `Generated "${seed}" (${modeLabel}${sandbox ? ' · Sandbox' : ''}).`,
  },

  unlocks: {
    lockedTooltipPrefix: 'Locked: ',
    parksLocked: 'Parks unlock at 30 residents (or when the tutorial reaches parks).',
    garbageLocked: 'Trash services unlock at 45 residents.',
    fireLocked: 'Fire stations unlock at 60 residents.',
    policeLocked: 'Police stations unlock at 75 residents.',
    educationLocked: 'Schools and libraries unlock at 90 residents.',
    seaLanesLocked: 'Sea lanes unlock at the Village milestone (100 residents in Guided start).',
    transitLocked: 'Mass transit unlocks at the Village milestone (100 residents in Guided start).',
    healthcareLocked: 'Healthcare unlocks at the Town milestone (2,000 residents).',
    landmarksLocked: 'Civic landmarks unlock at the City milestone (8,000 residents).',
    milestoneLocked: (label: string, milestoneName: string, pop: number) =>
      `${label} unlocks at ${milestoneName} (${pop.toLocaleString()} pop).`,
    highDensityLocked: (milestoneName: string, pop: number) =>
      `High-density zones unlock at ${milestoneName} (${pop.toLocaleString()} pop).`,
  },

  problems: {
    noRoadNearby: 'Zones must be placed on buildable land within 2 cells of a road.',
    roadBlocked: (maxBridge: number) =>
      `Cannot build road here (steep slope, facility, or water wider than ${maxBridge} cells).`,
    roadPartialSkipped: (maxBridge: number) =>
      `Some cells were skipped (steep slope, >${maxBridge}-cell water, facility, or low funds).`,
    flyoverBlocked: 'Cannot build flyover here (steep terrain, facility, or low funds).',
    lowFunds: 'Not enough funds in the treasury.',
    seaLaneWaterOnly: 'Sea lanes must be drawn on water tiles.',
    seaLanePartial: 'Sea lanes can only be placed on navigable water tiles.',
    facilityBlockedDefault: 'Cannot place facility here.',
    unpoweredBuildings: (count: number) =>
      `${count} ${count === 1 ? 'building needs' : 'buildings need'} electricity connected along roads.`,
    unwateredBuildings: (count: number) =>
      `${count} ${count === 1 ? 'building needs' : 'buildings need'} water connected along roads.`,
  },

  milestones: {
    guidedVillageLabel: 'Village (Guided)',
    guidedVillagePop: 100,
  },
} as const;
