import type { MilestoneId } from './constants';
import type { DockCategory } from './input';
import { STRINGS } from './strings';

export type StartMode = 'guided' | 'free';

export type TutorialStatus = 'not_started' | 'in_progress' | 'completed' | 'skipped';

export interface TutorialState {
  status: TutorialStatus;
  stepId?: string;
  startMode: StartMode;
}

export const DEFAULT_FREE_TUTORIAL_STATE: TutorialState = {
  status: 'completed',
  startMode: 'free',
};

export function createInitialGuidedTutorialState(): TutorialState {
  return {
    status: 'in_progress',
    stepId: 'look_around',
    startMode: 'guided',
  };
}

export const GUIDED_STARTING_TOOLS: ReadonlySet<DockCategory> = new Set<DockCategory>([
  'select',
  'roads',
  'zones',
  'electricity',
  'water',
  'bulldoze',
  'info',
]);

export interface DockUnlockContext {
  tutorialState: TutorialState;
  population: number;
  unlockedMilestones: ReadonlyArray<MilestoneId>;
}

export interface DockUnlockResult {
  unlocked: boolean;
  reason: string | null;
}

export function isProgressiveUnlockActive(tutorialState: TutorialState): boolean {
  return (
    tutorialState.startMode === 'guided' &&
    (tutorialState.status === 'in_progress' || tutorialState.status === 'not_started')
  );
}

/**
 * Returns whether a dock tool category is unlocked.
 * Free Play, completed, skipped, and legacy v4 saves always keep all dock categories open.
 */
export function getDockCategoryUnlockState(
  category: DockCategory,
  ctx: DockUnlockContext
): DockUnlockResult {
  if (!isProgressiveUnlockActive(ctx.tutorialState)) {
    return { unlocked: true, reason: null };
  }

  if (GUIDED_STARTING_TOOLS.has(category)) {
    return { unlocked: true, reason: null };
  }

  const pop = ctx.population;
  const milestones = ctx.unlockedMilestones;
  const stepId = ctx.tutorialState.stepId;

  switch (category) {
    case 'parks':
      if (pop >= 30 || stepId === 'add_park' || stepId === 'open_overlay' || stepId === 'reach_100') {
        return { unlocked: true, reason: null };
      }
      return { unlocked: false, reason: STRINGS.unlocks.parksLocked };

    case 'garbage':
      if (pop >= 45 || milestones.includes('village')) {
        return { unlocked: true, reason: null };
      }
      return { unlocked: false, reason: STRINGS.unlocks.garbageLocked };

    case 'fire':
      if (pop >= 60 || milestones.includes('village')) {
        return { unlocked: true, reason: null };
      }
      return { unlocked: false, reason: STRINGS.unlocks.fireLocked };

    case 'police':
      if (pop >= 75 || milestones.includes('village')) {
        return { unlocked: true, reason: null };
      }
      return { unlocked: false, reason: STRINGS.unlocks.policeLocked };

    case 'education':
      if (pop >= 90 || milestones.includes('village')) {
        return { unlocked: true, reason: null };
      }
      return { unlocked: false, reason: STRINGS.unlocks.educationLocked };

    case 'sea_lanes':
      if (milestones.includes('village')) {
        return { unlocked: true, reason: null };
      }
      return { unlocked: false, reason: STRINGS.unlocks.seaLanesLocked };

    case 'transit':
      if (milestones.includes('village')) {
        return { unlocked: true, reason: null };
      }
      return { unlocked: false, reason: STRINGS.unlocks.transitLocked };

    case 'healthcare':
      if (milestones.includes('town')) {
        return { unlocked: true, reason: null };
      }
      return { unlocked: false, reason: STRINGS.unlocks.healthcareLocked };

    case 'landmarks':
      if (milestones.includes('city')) {
        return { unlocked: true, reason: null };
      }
      return { unlocked: false, reason: STRINGS.unlocks.landmarksLocked };

    default:
      return { unlocked: true, reason: null };
  }
}
