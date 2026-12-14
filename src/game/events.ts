import type { BuildingRecord } from './buildings';
import type { MilestoneDef } from './constants';
import type { FacilityRecord, FacilityUiCategory } from './facilities';
import type { OverlayMode } from './overlays';
import type { RoadToolMode } from './roads';
import type { SimSpeed } from './sim';
import type { ZoneType } from './zones';

export interface CameraMovedEvent {
  rotated: boolean;
  zoomed: boolean;
  panned: boolean;
  yawRad: number;
  distance: number;
  target: { x: number; z: number };
}

export interface RoadBuiltEvent {
  roadMode: RoadToolMode;
  length: number;
  upgradeCount: number;
  cells: Array<{ gx: number; gz: number }>;
}

export interface ZonePaintedEvent {
  zoneType: ZoneType;
  zoneCode: number;
  count: number;
  cells: Array<{ gx: number; gz: number }>;
}

export interface PowerConnectedEvent {
  poweredCount: number;
  powerCapacity: number;
  powerDemand: number;
  source: 'plant' | 'road' | 'sim';
}

export interface WaterConnectedEvent {
  wateredCount: number;
  waterCapacity: number;
  waterDemand: number;
  source: 'pump' | 'road' | 'sim';
}

export interface BuildingSpawnedEvent {
  building: BuildingRecord;
  totalBuildings: number;
}

export interface ServiceBuiltEvent {
  facility: FacilityRecord;
  category: FacilityUiCategory;
  serviceKind: FacilityRecord['type'];
}

export interface OverlayOpenedEvent {
  mode: OverlayMode;
}

export interface SpeedChangedEvent {
  speed: SimSpeed;
  previousSpeed: SimSpeed;
}

export interface UndoUsedEvent {
  action: 'undo' | 'redo';
}

export interface MilestoneReachedEvent {
  milestone: MilestoneDef;
  population: number;
}

export interface ProblemDetectedEvent {
  type:
    | 'no_road_for_zone'
    | 'road_blocked'
    | 'sea_lane_blocked'
    | 'facility_blocked'
    | 'low_funds'
    | 'unpowered'
    | 'unwatered'
    | 'crisis';
  gx?: number;
  gz?: number;
  message: string;
}

export interface ServiceDispatchedEvent {
  requestId: number;
  serviceKind: 'fire' | 'police' | 'medical' | 'garbage';
  gx: number;
  gz: number;
  buildingId: number;
}

export interface ServiceCompletedEvent {
  requestId: number;
  serviceKind: 'fire' | 'police' | 'medical' | 'garbage';
  gx: number;
  gz: number;
  responseSec: number;
}

export interface ServiceUnservedEvent {
  requestId: number;
  serviceKind: 'fire' | 'police' | 'medical' | 'garbage';
  gx: number;
  gz: number;
  reason: string;
}

export interface CitizenSpawnedEvent {
  citizenId: number;
  homeBuildingId: number;
  totalSimulatedCitizens: number;
}

export interface CitizenMovedOutEvent {
  citizenId: number;
  totalSimulatedCitizens: number;
}

export interface TrafficCongestedEvent {
  overloadedStreetCount: number;
  maxCongestion: number;
  gx: number;
  gz: number;
}

export interface TrafficResolvedEvent {
  maxCongestion: number;
}

export interface TransitBoardedEvent {
  passengerCount: number;
  transitVehicles: number;
}

export interface TransitLineUpdatedEvent {
  stopCount: number;
  lineCount: number;
}

export interface GameEventMap {
  cameraMoved: CameraMovedEvent;
  roadBuilt: RoadBuiltEvent;
  zonePainted: ZonePaintedEvent;
  powerConnected: PowerConnectedEvent;
  waterConnected: WaterConnectedEvent;
  buildingSpawned: BuildingSpawnedEvent;
  serviceBuilt: ServiceBuiltEvent;
  overlayOpened: OverlayOpenedEvent;
  speedChanged: SpeedChangedEvent;
  undoUsed: UndoUsedEvent;
  milestoneReached: MilestoneReachedEvent;
  problemDetected: ProblemDetectedEvent;
  serviceDispatched: ServiceDispatchedEvent;
  serviceCompleted: ServiceCompletedEvent;
  serviceUnserved: ServiceUnservedEvent;
  citizenSpawned: CitizenSpawnedEvent;
  citizenMovedOut: CitizenMovedOutEvent;
  trafficCongested: TrafficCongestedEvent;
  trafficResolved: TrafficResolvedEvent;
  transitBoarded: TransitBoardedEvent;
  transitLineUpdated: TransitLineUpdatedEvent;
}

export type GameEventName = keyof GameEventMap;
export type GameEventListener<K extends GameEventName> = (payload: GameEventMap[K]) => void;

export interface LoggedGameEvent<K extends GameEventName = GameEventName> {
  name: K;
  payload: GameEventMap[K];
  timestampMs: number;
}

export class GameEventBus {
  private listeners = new Map<GameEventName, Set<(payload: unknown) => void>>();
  private recentLog: LoggedGameEvent[] = [];
  private readonly maxLogEntries = 100;

  public on<K extends GameEventName>(event: K, listener: GameEventListener<K>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    const wrapped = listener as (payload: unknown) => void;
    set.add(wrapped);
    return () => this.off(event, listener);
  }

  public off<K extends GameEventName>(event: K, listener: GameEventListener<K>): void {
    const set = this.listeners.get(event);
    if (!set) return;
    set.delete(listener as (payload: unknown) => void);
    if (set.size === 0) {
      this.listeners.delete(event);
    }
  }

  public once<K extends GameEventName>(event: K, listener: GameEventListener<K>): () => void {
    const unsub = this.on(event, (payload) => {
      unsub();
      listener(payload);
    });
    return unsub;
  }

  public emit<K extends GameEventName>(event: K, payload: GameEventMap[K]): void {
    this.recentLog.push({
      name: event,
      payload,
      timestampMs: Date.now(),
    });
    if (this.recentLog.length > this.maxLogEntries) {
      this.recentLog.shift();
    }
    const set = this.listeners.get(event);
    if (!set || set.size === 0) return;
    const snapshot = Array.from(set);
    for (let i = 0; i < snapshot.length; i++) {
      snapshot[i](payload);
    }
  }

  public getRecentLog(): LoggedGameEvent[] {
    return [...this.recentLog];
  }

  public clearLog(): void {
    this.recentLog = [];
  }

  public clear(): void {
    this.listeners.clear();
    this.recentLog = [];
  }
}
