import { BuildingRecord } from './buildings';
import { MAX_UNDO_STEPS } from './constants';
import { FacilityRecord } from './facilities';
import { TreeInstance } from './terrain';

export interface CitySnapshot {
  heights: Float32Array;
  treeGrid: Uint8Array;
  trees: TreeInstance[];
  roads: Uint8Array;
  flyovers: Uint8Array;
  seaLanes: Uint8Array;
  zones: Uint8Array;
  buildings: BuildingRecord[];
  facilities: FacilityRecord[];
  treasury: number;
  nextBuildingId: number;
  nextFacilityId: number;
}

export function cloneCitySnapshot(snap: CitySnapshot): CitySnapshot {
  return {
    heights: new Float32Array(snap.heights),
    treeGrid: new Uint8Array(snap.treeGrid),
    trees: snap.trees.map((t) => ({ ...t })),
    roads: new Uint8Array(snap.roads),
    flyovers: new Uint8Array(snap.flyovers),
    seaLanes: new Uint8Array(snap.seaLanes),
    zones: new Uint8Array(snap.zones),
    buildings: snap.buildings.map((b) => ({ ...b })),
    facilities: snap.facilities.map((f) => ({ ...f })),
    treasury: snap.treasury,
    nextBuildingId: snap.nextBuildingId,
    nextFacilityId: snap.nextFacilityId,
  };
}

export class UndoRedoHistory {
  private undoStack: CitySnapshot[] = [];
  private redoStack: CitySnapshot[] = [];

  public pushUndo(snapshotBeforeAction: CitySnapshot): void {
    this.undoStack.push(cloneCitySnapshot(snapshotBeforeAction));
    if (this.undoStack.length > MAX_UNDO_STEPS) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  public canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  public undo(current: CitySnapshot): CitySnapshot | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.redoStack.push(cloneCitySnapshot(current));
    return prev;
  }

  public redo(current: CitySnapshot): CitySnapshot | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.undoStack.push(cloneCitySnapshot(current));
    return next;
  }

  public clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}
