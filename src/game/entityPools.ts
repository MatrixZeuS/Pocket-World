import type { BuildingRecord } from './buildings';
import {
  GRID_SIZE,
  MAX_CITIZENS,
  MAX_PEDESTRIANS,
  MAX_SERVICE_REQUESTS,
  MAX_SHIPS,
  MAX_VEHICLES,
  TOTAL_CELLS,
} from './constants';
import { isFacilityOperational, type FacilityRecord } from './facilities';
import { cellIndex, isValidCell } from './terrain';
import {
  ZONE_COM_HIGH,
  ZONE_COM_LOW,
  ZONE_IND,
  ZONE_IND_HIGH,
  ZONE_RES_HIGH,
  ZONE_RES_LOW,
} from './zones';

/**
 * Fixed-capacity intrusive 2D grid spatial hash backed by flat TypedArrays.
 * Provides O(1) insert, O(1) cell clearing, and zero-allocation neighborhood queries.
 */
export class SpatialHash2D {
  public readonly capacity: number;
  private readonly cellHeads = new Int32Array(TOTAL_CELLS);
  private readonly nextSlot: Int32Array;
  private readonly slotGx: Int16Array;
  private readonly slotGz: Int16Array;
  private activeCount = 0;

  constructor(capacity: number) {
    this.capacity = Math.max(1, capacity);
    this.cellHeads.fill(-1);
    this.nextSlot = new Int32Array(this.capacity);
    this.nextSlot.fill(-1);
    this.slotGx = new Int16Array(this.capacity);
    this.slotGz = new Int16Array(this.capacity);
  }

  public clear(): void {
    this.cellHeads.fill(-1);
    this.activeCount = 0;
  }

  public insert(slot: number, gx: number, gz: number): void {
    if (slot < 0 || slot >= this.capacity || !isValidCell(gx, gz)) return;
    const idx = cellIndex(gx, gz);
    this.slotGx[slot] = gx;
    this.slotGz[slot] = gz;
    this.nextSlot[slot] = this.cellHeads[idx];
    this.cellHeads[idx] = slot;
    this.activeCount++;
  }

  public getActiveCount(): number {
    return this.activeCount;
  }

  public forEachInCell(gx: number, gz: number, visitor: (slot: number) => void): void {
    if (!isValidCell(gx, gz)) return;
    let cur = this.cellHeads[cellIndex(gx, gz)];
    while (cur !== -1) {
      const next = this.nextSlot[cur];
      visitor(cur);
      cur = next;
    }
  }

  public forEachInRadius(
    gx: number,
    gz: number,
    radiusCells: number,
    visitor: (slot: number) => void
  ): void {
    const r = Math.max(0, Math.floor(radiusCells));
    const minX = Math.max(0, gx - r);
    const maxX = Math.min(GRID_SIZE - 1, gx + r);
    const minZ = Math.max(0, gz - r);
    const maxZ = Math.min(GRID_SIZE - 1, gz + r);
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        let cur = this.cellHeads[cellIndex(x, z)];
        while (cur !== -1) {
          const next = this.nextSlot[cur];
          visitor(cur);
          cur = next;
        }
      }
    }
  }
}

/**
 * Fixed-capacity slot allocator with O(1) alloc/free via typed free-list stack.
 */
export class EntitySlotAllocator {
  public readonly capacity: number;
  public readonly alive: Uint8Array;
  public readonly slotToId: Int32Array;
  private readonly freeStack: Int32Array;
  private freeTop: number;
  public activeCount = 0;
  public nextId = 1;
  private readonly idToSlot = new Map<number, number>();

  constructor(capacity: number) {
    this.capacity = Math.max(1, capacity);
    this.alive = new Uint8Array(this.capacity);
    this.slotToId = new Int32Array(this.capacity);
    this.freeStack = new Int32Array(this.capacity);
    this.freeTop = this.capacity;
    for (let i = 0; i < this.capacity; i++) {
      this.freeStack[i] = this.capacity - 1 - i;
    }
  }

  public clear(resetNextId = false): void {
    this.alive.fill(0);
    this.slotToId.fill(0);
    this.idToSlot.clear();
    this.freeTop = this.capacity;
    for (let i = 0; i < this.capacity; i++) {
      this.freeStack[i] = this.capacity - 1 - i;
    }
    this.activeCount = 0;
    if (resetNextId) this.nextId = 1;
  }

  public alloc(explicitId?: number): { slot: number; id: number } | null {
    if (this.freeTop <= 0) return null;
    const slot = this.freeStack[--this.freeTop];
    const id = explicitId && explicitId > 0 ? explicitId : this.nextId++;
    if (explicitId && explicitId >= this.nextId) {
      this.nextId = explicitId + 1;
    }
    this.alive[slot] = 1;
    this.slotToId[slot] = id;
    this.idToSlot.set(id, slot);
    this.activeCount++;
    return { slot, id };
  }

  public free(slot: number): boolean {
    if (slot < 0 || slot >= this.capacity || this.alive[slot] === 0) return false;
    const id = this.slotToId[slot];
    this.alive[slot] = 0;
    this.slotToId[slot] = 0;
    this.idToSlot.delete(id);
    this.freeStack[this.freeTop++] = slot;
    this.activeCount--;
    return true;
  }

  public getSlotById(id: number): number {
    return this.idToSlot.get(id) ?? -1;
  }
}

export const CITIZEN_STATE_HOME = 0;
export const CITIZEN_STATE_TO_WORK = 1;
export const CITIZEN_STATE_WORKING = 2;
export const CITIZEN_STATE_TO_HOME = 3;
export const CITIZEN_STATE_LEISURE = 4;

/**
 * Typed-array store for up to MAX_CITIZENS (3,000) individually simulated citizens.
 * Excess residents above the cap remain aggregated cleanly on buildings.
 */
export class CitizenPool {
  public readonly capacity = MAX_CITIZENS;
  public readonly slots = new EntitySlotAllocator(MAX_CITIZENS);
  public readonly spatial = new SpatialHash2D(MAX_CITIZENS);

  public readonly homeBuildingId = new Int32Array(MAX_CITIZENS);
  public readonly workBuildingId = new Int32Array(MAX_CITIZENS);
  public readonly homeGx = new Int16Array(MAX_CITIZENS);
  public readonly homeGz = new Int16Array(MAX_CITIZENS);
  public readonly workGx = new Int16Array(MAX_CITIZENS);
  public readonly workGz = new Int16Array(MAX_CITIZENS);
  public readonly gx = new Int16Array(MAX_CITIZENS);
  public readonly gz = new Int16Array(MAX_CITIZENS);
  public readonly state = new Uint8Array(MAX_CITIZENS);
  public readonly age = new Uint8Array(MAX_CITIZENS);
  public readonly happiness = new Uint8Array(MAX_CITIZENS);
  public readonly taskKind = new Uint8Array(MAX_CITIZENS); // 0=idle/at-home, 1=commute/work/errand
  public readonly taskElapsedSec = new Float32Array(MAX_CITIZENS);
  public readonly idleWithTaskSec = new Float32Array(MAX_CITIZENS);
  public aggregatedResidents = 0;

  private readonly workBuildingPool: BuildingRecord[] = [];
  private readonly homeCounts = new Map<number, number>();
  private readonly homeTargetCounts = new Map<number, number>();

  public clear(resetNextId = false): void {
    this.slots.clear(resetNextId);
    this.spatial.clear();
    this.homeBuildingId.fill(0);
    this.workBuildingId.fill(0);
    this.homeGx.fill(0);
    this.homeGz.fill(0);
    this.workGx.fill(0);
    this.workGz.fill(0);
    this.gx.fill(0);
    this.gz.fill(0);
    this.state.fill(0);
    this.age.fill(0);
    this.happiness.fill(72);
    this.taskKind.fill(0);
    this.taskElapsedSec.fill(0);
    this.idleWithTaskSec.fill(0);
    this.aggregatedResidents = 0;
  }

  public step(
    dt: number,
    buildings: ReadonlyArray<BuildingRecord>,
    rand: () => number
  ): {
    spawnedIds: number[];
    departedIds: number[];
    simulatedCount: number;
    aggregatedCount: number;
  } {
    const spawnedIds: number[] = [];
    const departedIds: number[] = [];

    this.workBuildingPool.length = 0;
    this.homeTargetCounts.clear();
    let totalRes = 0;

    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (b.abandoned) continue;
      if (b.zoneCode === ZONE_RES_LOW || b.zoneCode === ZONE_RES_HIGH) {
        if (b.residents > 0) {
          this.homeTargetCounts.set(b.id, b.residents);
          totalRes += b.residents;
        }
      } else if (
        (b.zoneCode === ZONE_COM_LOW ||
          b.zoneCode === ZONE_COM_HIGH ||
          b.zoneCode === ZONE_IND ||
          b.zoneCode === ZONE_IND_HIGH) &&
        b.jobs > 0
      ) {
        this.workBuildingPool.push(b);
      }
    }

    // Track current residents assigned to each building and prune vanished homes
    this.homeCounts.clear();
    for (let s = 0; s < this.capacity; s++) {
      if (this.slots.alive[s] === 0) continue;
      const hb = this.homeBuildingId[s];
      const target = this.homeTargetCounts.get(hb) ?? 0;
      const cur = this.homeCounts.get(hb) ?? 0;
      if (target === 0 || cur >= target) {
        const cid = this.slots.slotToId[s];
        this.slots.free(s);
        departedIds.push(cid);
      } else {
        this.homeCounts.set(hb, cur + 1);
      }
    }

    // Spawn individual simulated citizens up to MAX_CITIZENS (3,000)
    for (let i = 0; i < buildings.length && this.slots.activeCount < this.capacity; i++) {
      const b = buildings[i];
      if (b.abandoned || (b.zoneCode !== ZONE_RES_LOW && b.zoneCode !== ZONE_RES_HIGH)) continue;
      const target = b.residents;
      let cur = this.homeCounts.get(b.id) ?? 0;
      while (cur < target && this.slots.activeCount < this.capacity) {
        const alloc = this.slots.alloc();
        if (!alloc) break;
        const { slot, id } = alloc;
        this.homeBuildingId[slot] = b.id;
        this.homeGx[slot] = b.gx;
        this.homeGz[slot] = b.gz;
        this.gx[slot] = b.gx;
        this.gz[slot] = b.gz;
        this.age[slot] = 18 + Math.floor(rand() * 48);
        this.happiness[slot] = Math.max(0, Math.min(100, Math.round(b.happiness)));

        if (this.workBuildingPool.length > 0) {
          const work = this.workBuildingPool[(id + Math.floor(rand() * this.workBuildingPool.length)) % this.workBuildingPool.length];
          this.workBuildingId[slot] = work.id;
          this.workGx[slot] = work.gx;
          this.workGz[slot] = work.gz;
        } else {
          this.workBuildingId[slot] = b.id;
          this.workGx[slot] = b.gx;
          this.workGz[slot] = b.gz;
        }
        this.state[slot] = CITIZEN_STATE_HOME;
        this.taskKind[slot] = 0;
        this.taskElapsedSec[slot] = rand() * 8;
        this.idleWithTaskSec[slot] = 0;
        cur++;
        this.homeCounts.set(b.id, cur);
        spawnedIds.push(id);
      }
    }

    this.aggregatedResidents = Math.max(0, totalRes - this.slots.activeCount);

    // Advance routine state machine cleanly & refresh spatial hash
    this.spatial.clear();
    for (let s = 0; s < this.capacity; s++) {
      if (this.slots.alive[s] === 0) continue;
      this.taskElapsedSec[s] += dt;
      const st = this.state[s];
      if (st === CITIZEN_STATE_HOME) {
        this.gx[s] = this.homeGx[s];
        this.gz[s] = this.homeGz[s];
        this.idleWithTaskSec[s] = 0;
        if (this.taskElapsedSec[s] >= 12) {
          this.taskElapsedSec[s] = 0;
          this.state[s] =
            this.workBuildingId[s] !== this.homeBuildingId[s]
              ? CITIZEN_STATE_TO_WORK
              : CITIZEN_STATE_LEISURE;
          this.taskKind[s] = 1;
        }
      } else if (st === CITIZEN_STATE_TO_WORK) {
        const tx = this.workGx[s];
        const tz = this.workGz[s];
        const moved = this.stepTowardsCell(s, tx, tz);
        this.idleWithTaskSec[s] = moved ? 0 : this.idleWithTaskSec[s] + dt;
        if (this.gx[s] === tx && this.gz[s] === tz) {
          this.state[s] = CITIZEN_STATE_WORKING;
          this.taskElapsedSec[s] = 0;
          this.idleWithTaskSec[s] = 0;
        } else if (this.taskElapsedSec[s] >= 30) {
          this.gx[s] = tx;
          this.gz[s] = tz;
          this.state[s] = CITIZEN_STATE_WORKING;
          this.taskElapsedSec[s] = 0;
          this.idleWithTaskSec[s] = 0;
        }
      } else if (st === CITIZEN_STATE_WORKING) {
        this.idleWithTaskSec[s] = 0;
        if (this.taskElapsedSec[s] >= 16) {
          this.taskElapsedSec[s] = 0;
          this.state[s] = CITIZEN_STATE_TO_HOME;
          this.taskKind[s] = 1;
        }
      } else if (st === CITIZEN_STATE_TO_HOME) {
        const hx = this.homeGx[s];
        const hz = this.homeGz[s];
        const moved = this.stepTowardsCell(s, hx, hz);
        this.idleWithTaskSec[s] = moved ? 0 : this.idleWithTaskSec[s] + dt;
        if ((this.gx[s] === hx && this.gz[s] === hz) || this.taskElapsedSec[s] >= 30) {
          this.gx[s] = hx;
          this.gz[s] = hz;
          this.state[s] = CITIZEN_STATE_HOME;
          this.taskKind[s] = 0;
          this.taskElapsedSec[s] = 0;
          this.idleWithTaskSec[s] = 0;
        }
      } else {
        // Leisure stroll near home
        this.idleWithTaskSec[s] = 0;
        if (this.taskElapsedSec[s] >= 10) {
          this.state[s] = CITIZEN_STATE_HOME;
          this.taskKind[s] = 0;
          this.taskElapsedSec[s] = 0;
        }
      }

      this.spatial.insert(s, this.gx[s], this.gz[s]);
    }

    return {
      spawnedIds,
      departedIds,
      simulatedCount: this.slots.activeCount,
      aggregatedCount: this.aggregatedResidents,
    };
  }

  private stepTowardsCell(slot: number, targetGx: number, targetGz: number): boolean {
    const cx = this.gx[slot];
    const cz = this.gz[slot];
    if (cx === targetGx && cz === targetGz) return false;
    if (cx !== targetGx) {
      this.gx[slot] = cx + (targetGx > cx ? 1 : -1);
    }
    if (cz !== targetGz) {
      this.gz[slot] = cz + (targetGz > cz ? 1 : -1);
    }
    return true;
  }

  public getMaxIdleWithTaskSec(): number {
    let maxIdle = 0;
    for (let s = 0; s < this.capacity; s++) {
      if (this.slots.alive[s] === 0 || this.taskKind[s] === 0) continue;
      if (this.idleWithTaskSec[s] > maxIdle) {
        maxIdle = this.idleWithTaskSec[s];
      }
    }
    return maxIdle;
  }
}

export type ServiceRequestKind = 'fire' | 'police' | 'medical' | 'garbage';
export const SERVICE_REQUEST_KIND_CODES: Record<ServiceRequestKind, number> = {
  fire: 0,
  police: 1,
  medical: 2,
  garbage: 3,
};
export const CODE_TO_SERVICE_REQUEST_KIND: ReadonlyArray<ServiceRequestKind> = [
  'fire',
  'police',
  'medical',
  'garbage',
];

export const REQ_STATUS_QUEUED = 0;
export const REQ_STATUS_DISPATCHED = 1;

/**
 * Fixed-size typed-array service request store used in D1 foundation invariants
 * (?selftest=sim) and extended with visible emergency/utility vehicles in D2.
 */
export class ServiceRequestPool {
  public readonly capacity = MAX_SERVICE_REQUESTS;
  public readonly slots = new EntitySlotAllocator(MAX_SERVICE_REQUESTS);

  public readonly buildingId = new Int32Array(MAX_SERVICE_REQUESTS);
  public readonly gx = new Int16Array(MAX_SERVICE_REQUESTS);
  public readonly gz = new Int16Array(MAX_SERVICE_REQUESTS);
  public readonly kindCode = new Uint8Array(MAX_SERVICE_REQUESTS);
  public readonly status = new Uint8Array(MAX_SERVICE_REQUESTS);
  public readonly ageSec = new Float32Array(MAX_SERVICE_REQUESTS);
  public readonly stageElapsedSec = new Float32Array(MAX_SERVICE_REQUESTS);
  public readonly facilityId = new Int32Array(MAX_SERVICE_REQUESTS);

  public totalCreated = 0;
  public totalDispatched = 0;
  public totalServed = 0;
  public totalExpired = 0;

  public clear(resetStats = false): void {
    this.slots.clear(resetStats);
    this.buildingId.fill(0);
    this.gx.fill(0);
    this.gz.fill(0);
    this.kindCode.fill(0);
    this.status.fill(0);
    this.ageSec.fill(0);
    this.stageElapsedSec.fill(0);
    this.facilityId.fill(0);
    if (resetStats) {
      this.totalCreated = 0;
      this.totalDispatched = 0;
      this.totalServed = 0;
      this.totalExpired = 0;
    }
  }

  public enqueue(
    buildingId: number,
    gx: number,
    gz: number,
    kind: ServiceRequestKind
  ): number | null {
    // Avoid duplicate queued requests for the same building and kind
    const code = SERVICE_REQUEST_KIND_CODES[kind];
    for (let s = 0; s < this.capacity; s++) {
      if (
        this.slots.alive[s] === 1 &&
        this.buildingId[s] === buildingId &&
        this.kindCode[s] === code
      ) {
        return null;
      }
    }
    const alloc = this.slots.alloc();
    if (!alloc) return null;
    const { slot, id } = alloc;
    this.buildingId[slot] = buildingId;
    this.gx[slot] = gx;
    this.gz[slot] = gz;
    this.kindCode[slot] = code;
    this.status[slot] = REQ_STATUS_QUEUED;
    this.ageSec[slot] = 0;
    this.stageElapsedSec[slot] = 0;
    this.facilityId[slot] = 0;
    this.totalCreated++;
    return id;
  }

  public step(
    dt: number,
    facilities: ReadonlyArray<FacilityRecord>
  ): {
    dispatched: Array<{
      requestId: number;
      serviceKind: ServiceRequestKind;
      gx: number;
      gz: number;
      buildingId: number;
    }>;
    completed: Array<{
      requestId: number;
      serviceKind: ServiceRequestKind;
      gx: number;
      gz: number;
      responseSec: number;
    }>;
    expired: Array<{
      requestId: number;
      serviceKind: ServiceRequestKind;
      gx: number;
      gz: number;
      reason: string;
    }>;
  } {
    const dispatched: Array<{
      requestId: number;
      serviceKind: ServiceRequestKind;
      gx: number;
      gz: number;
      buildingId: number;
    }> = [];
    const completed: Array<{
      requestId: number;
      serviceKind: ServiceRequestKind;
      gx: number;
      gz: number;
      responseSec: number;
    }> = [];
    const expired: Array<{
      requestId: number;
      serviceKind: ServiceRequestKind;
      gx: number;
      gz: number;
      reason: string;
    }> = [];

    for (let s = 0; s < this.capacity; s++) {
      if (this.slots.alive[s] === 0) continue;
      this.ageSec[s] += dt;
      this.stageElapsedSec[s] += dt;
      const reqId = this.slots.slotToId[s];
      const kind = CODE_TO_SERVICE_REQUEST_KIND[this.kindCode[s]];

      if (this.status[s] === REQ_STATUS_QUEUED) {
        const responder = findNearestFacilityForService(
          facilities,
          kind,
          this.gx[s],
          this.gz[s]
        );
        if (responder) {
          this.status[s] = REQ_STATUS_DISPATCHED;
          this.stageElapsedSec[s] = 0;
          this.facilityId[s] = responder.id;
          this.totalDispatched++;
          dispatched.push({
            requestId: reqId,
            serviceKind: kind,
            gx: this.gx[s],
            gz: this.gz[s],
            buildingId: this.buildingId[s],
          });
        } else if (this.ageSec[s] > 60) {
          this.totalExpired++;
          expired.push({
            requestId: reqId,
            serviceKind: kind,
            gx: this.gx[s],
            gz: this.gz[s],
            reason: `No operational ${kind} facility available`,
          });
          this.slots.free(s);
        }
      } else if (this.status[s] === REQ_STATUS_DISPATCHED) {
        // Resolve proportionally to distance (in D2 real service trucks physically arrive)
        const responder = facilities.find(
          (f) => f.id === this.facilityId[s] && isFacilityOperational(f)
        );
        if (!responder) {
          this.status[s] = REQ_STATUS_QUEUED;
          this.stageElapsedSec[s] = 0;
          this.facilityId[s] = 0;
          continue;
        }
        const manhattan = Math.abs(responder.gx - this.gx[s]) + Math.abs(responder.gz - this.gz[s]);
        const serviceDuration = Math.min(18, Math.max(1.5, manhattan * 0.25));
        if (this.stageElapsedSec[s] >= serviceDuration) {
          this.totalServed++;
          completed.push({
            requestId: reqId,
            serviceKind: kind,
            gx: this.gx[s],
            gz: this.gz[s],
            responseSec: Number(this.ageSec[s].toFixed(2)),
          });
          this.slots.free(s);
        }
      }
    }

    return { dispatched, completed, expired };
  }

  public getMaxPendingWaitSec(): number {
    let maxWait = 0;
    for (let s = 0; s < this.capacity; s++) {
      if (this.slots.alive[s] === 0) continue;
      if (this.stageElapsedSec[s] > maxWait) {
        maxWait = this.stageElapsedSec[s];
      }
    }
    return maxWait;
  }
}

function findNearestFacilityForService(
  facilities: ReadonlyArray<FacilityRecord>,
  kind: ServiceRequestKind,
  gx: number,
  gz: number
): FacilityRecord | null {
  let best: FacilityRecord | null = null;
  let bestDist = Infinity;
  for (let i = 0; i < facilities.length; i++) {
    const f = facilities[i];
    if (!isFacilityOperational(f)) continue;
    const matches =
      (kind === 'fire' && f.type === 'fire_station') ||
      (kind === 'police' && f.type === 'police_station') ||
      (kind === 'medical' &&
        (f.type === 'clinic' || f.type === 'hospital' || f.type === 'medical_center')) ||
      (kind === 'garbage' && (f.type === 'garbage_depot' || f.type === 'recycling_center'));
    if (!matches) continue;
    const dist = Math.abs(f.gx - gx) + Math.abs(f.gz - gz);
    if (dist < bestDist) {
      bestDist = dist;
      best = f;
    }
  }
  return best;
}

/**
 * Typed-array interpolation store for Vehicles, Pedestrians, and Ships.
 * Keeps previous-tick & current-tick transforms contiguous in memory for 60fps lerping.
 */
export class MovingAgentTransformPool {
  public readonly capacity: number;
  public readonly slots: EntitySlotAllocator;
  public readonly spatial: SpatialHash2D;

  public readonly prevX: Float32Array;
  public readonly prevY: Float32Array;
  public readonly prevZ: Float32Array;
  public readonly prevYaw: Float32Array;
  public readonly x: Float32Array;
  public readonly y: Float32Array;
  public readonly z: Float32Array;
  public readonly yaw: Float32Array;
  public readonly speed: Float32Array;
  public readonly idleWithTaskSec: Float32Array;
  public readonly gx: Int16Array;
  public readonly gz: Int16Array;

  constructor(capacity: number) {
    this.capacity = capacity;
    this.slots = new EntitySlotAllocator(capacity);
    this.spatial = new SpatialHash2D(capacity);
    this.prevX = new Float32Array(capacity);
    this.prevY = new Float32Array(capacity);
    this.prevZ = new Float32Array(capacity);
    this.prevYaw = new Float32Array(capacity);
    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.z = new Float32Array(capacity);
    this.yaw = new Float32Array(capacity);
    this.speed = new Float32Array(capacity);
    this.idleWithTaskSec = new Float32Array(capacity);
    this.gx = new Int16Array(capacity);
    this.gz = new Int16Array(capacity);
  }

  public clear(resetNextId = false): void {
    this.slots.clear(resetNextId);
    this.spatial.clear();
    this.prevX.fill(0);
    this.prevY.fill(0);
    this.prevZ.fill(0);
    this.prevYaw.fill(0);
    this.x.fill(0);
    this.y.fill(0);
    this.z.fill(0);
    this.yaw.fill(0);
    this.speed.fill(0);
    this.idleWithTaskSec.fill(0);
    this.gx.fill(0);
    this.gz.fill(0);
  }

  public capturePrevSlot(slot: number, x: number, y: number, z: number, yaw: number): void {
    if (slot < 0 || slot >= this.capacity) return;
    this.prevX[slot] = x;
    this.prevY[slot] = y;
    this.prevZ[slot] = z;
    this.prevYaw[slot] = yaw;
  }

  public writeCurrSlot(
    slot: number,
    x: number,
    y: number,
    z: number,
    yaw: number,
    gx: number,
    gz: number,
    speed: number,
    snapPrev = false
  ): void {
    if (slot < 0 || slot >= this.capacity) return;
    this.x[slot] = x;
    this.y[slot] = y;
    this.z[slot] = z;
    this.yaw[slot] = yaw;
    this.gx[slot] = gx;
    this.gz[slot] = gz;
    this.speed[slot] = speed;
    if (snapPrev) {
      this.prevX[slot] = x;
      this.prevY[slot] = y;
      this.prevZ[slot] = z;
      this.prevYaw[slot] = yaw;
    }
  }
}

export function lerpAngleRad(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export function createVehicleTransformPool(): MovingAgentTransformPool {
  return new MovingAgentTransformPool(MAX_VEHICLES);
}

export function createPedestrianTransformPool(): MovingAgentTransformPool {
  return new MovingAgentTransformPool(MAX_PEDESTRIANS);
}

export function createShipTransformPool(): MovingAgentTransformPool {
  return new MovingAgentTransformPool(MAX_SHIPS);
}
