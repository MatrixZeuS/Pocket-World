import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BuildingRecord } from './buildings';
import {
  CELL_SIZE,
  DriveSide,
  FLYOVER_ELEVATION,
  GRID_SIZE,
  MAX_PATH_REQUESTS_PER_FRAME,
  MAX_PEDESTRIANS,
  MAX_SHIPS,
  MAX_VEHICLES,
  PALETTE,
  ROAD_TRAFFIC_SPECS,
  TOTAL_CELLS,
  TRAFFIC_BUSY_THRESHOLD,
  TRAFFIC_INTERSECTION_SLOW_FACTOR,
  TRAFFIC_PATH_BUDGET_MS,
  TRAFFIC_SAFE_HEADWAY,
  WATER_LEVEL,
} from './constants';
import {
  MovingAgentTransformPool,
  createPedestrianTransformPool,
  createShipTransformPool,
  createVehicleTransformPool,
  lerpAngleRad,
} from './entityPools';
import { FacilityRecord, isFacilityOperational } from './facilities';
import {
  FLYOVER_NONE,
  FLYOVER_RAMP,
  ROAD_AVENUE,
  ROAD_BRIDGE_AVENUE,
  ROAD_BRIDGE_STREET,
  ROAD_HIGHWAY,
  ROAD_NONE,
  ROAD_STREET,
  SEA_LANE_NONE,
  isBridgeCode,
} from './roads';
import { cellIndex, cellToWorld, getCellHeight, isValidCell, isWaterCell } from './terrain';
import {
  ZONE_COM_HIGH,
  ZONE_COM_LOW,
  ZONE_IND,
  ZONE_IND_HIGH,
  ZONE_RES_HIGH,
  ZONE_RES_LOW,
} from './zones';

export interface RoadGraphNode {
  id: number;
  gx: number;
  gz: number;
  degree: number;
  isFlyover?: boolean;
}

export interface RoadGraphEdge {
  id: number;
  nodeA: number;
  nodeB: number;
  cells: Array<{
    gx: number;
    gz: number;
    code: number;
    isFlyover?: boolean;
    flyoverCode?: number;
  }>;
  length: number; // grid steps >= 1
  lanes: number;
  speed: number;
  capacity: number;
  isStreetTier: boolean;
}

export interface RoadGraph {
  version: number;
  nodes: RoadGraphNode[];
  edges: RoadGraphEdge[];
  adj: Map<number, Array<{ edgeId: number; toNode: number; forward: boolean }>>;
  nodeByCell: Map<number, number>;
  edgesByCell: Map<number, number[]>;
}

export interface RouteStep {
  edgeId: number;
  forward: boolean;
}

interface CachedRoute {
  steps: RouteStep[];
  minGx: number;
  maxGx: number;
  minGz: number;
  maxGz: number;
  graphVersion: number;
  lastUsedTick: number;
}

interface PendingPathRequest {
  vehicleId: number;
  startNode: number;
  endNode: number;
}

export type VehicleKind = 'car' | 'suv' | 'truck' | 'bus';

export interface VehicleAgent {
  id: number;
  poolSlot: number;
  kind: VehicleKind;
  colorVariant: number;
  laneSlot: number; // 0 or 1 for multi-lane avenues/highways
  originNode: number;
  destNode: number;
  route: RouteStep[];
  stepIndex: number;
  distOnEdge: number;
  speed: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  prevYaw: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  gx: number;
  gz: number;
  isFlyover: boolean;
  tripElapsedSec: number;
  freeFlowSec: number;
  idleWithTaskSec: number;
  waitingForRoute: boolean;
}

export interface PedestrianAgent {
  id: number;
  poolSlot: number;
  mode: 'road' | 'park';
  gx: number;
  gz: number;
  targetGx: number;
  targetGz: number;
  progress: number;
  speed: number;
  sideSign: number;
  parkCenterX: number;
  parkCenterZ: number;
  parkHalfSpan: number;
  angle: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  prevYaw: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  colorVariant: number;
}

export type ShipKind = 'cargo_ship' | 'cruise_ferry' | 'sailboat';

export interface ShipAgent {
  id: number;
  poolSlot: number;
  kind: ShipKind;
  gx: number;
  gz: number;
  targetGx: number;
  targetGz: number;
  progress: number;
  speed: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  prevYaw: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  colorVariant: number;
  phase: number;
}

export interface TrafficStatsSnapshot {
  activeVehicles: number;
  activePedestrians: number;
  activeShips: number;
  pathRequestsPerFrame: number;
  pathComputeMs: number;
  avgCommuteRatio: number;
  commutePenalty: number; // 0..1
  overloadedStreetCount: number;
  overloadedStreetCell: { gx: number; gz: number } | null;
  maxCongestion: number;
  edgeCount: number;
  nodeCount: number;
}

const ORTHO_DIRS: ReadonlyArray<[number, number]> = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

function getRoadTrafficTier(code: number): keyof typeof ROAD_TRAFFIC_SPECS {
  switch (code) {
    case ROAD_AVENUE:
      return 'avenue';
    case ROAD_BRIDGE_STREET:
      return 'bridge_street';
    case ROAD_BRIDGE_AVENUE:
      return 'bridge_avenue';
    case ROAD_HIGHWAY:
      return 'highway';
    case ROAD_STREET:
    default:
      return 'street';
  }
}

/**
 * Builds an undirected 2-layer multi-graph from the road grid + elevated flyovers.
 * Ground cells occupy keyspace [0 .. TOTAL_CELLS-1]; flyovers occupy [TOTAL_CELLS .. 2*TOTAL_CELLS-1].
 * Flyover ramps connect the two layers seamlessly so vehicles climb onto and exit flyovers.
 */
export function buildRoadGraph(
  roads: Uint8Array,
  version = 1,
  flyovers?: Uint8Array
): RoadGraph {
  const isGroundRoad = (gx: number, gz: number) =>
    isValidCell(gx, gz) && roads[cellIndex(gx, gz)] !== ROAD_NONE;
  const isFlyoverRoad = (gx: number, gz: number) =>
    Boolean(flyovers) && isValidCell(gx, gz) && flyovers![cellIndex(gx, gz)] !== FLYOVER_NONE;

  const isGroundNodeCell = new Uint8Array(TOTAL_CELLS);
  const groundRoadCells: number[] = [];

  for (let gz = 0; gz < GRID_SIZE; gz++) {
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      const idx = cellIndex(gx, gz);
      const code = roads[idx];
      if (code === ROAD_NONE) continue;
      groundRoadCells.push(idx);

      let n = false;
      let e = false;
      let s = false;
      let w = false;
      let deg = 0;
      let tierChange = false;
      const myTier = getRoadTrafficTier(code);

      if (isGroundRoad(gx, gz - 1)) {
        n = true;
        deg++;
        if (getRoadTrafficTier(roads[cellIndex(gx, gz - 1)]) !== myTier) tierChange = true;
      }
      if (isGroundRoad(gx + 1, gz)) {
        e = true;
        deg++;
        if (getRoadTrafficTier(roads[cellIndex(gx + 1, gz)]) !== myTier) tierChange = true;
      }
      if (isGroundRoad(gx, gz + 1)) {
        s = true;
        deg++;
        if (getRoadTrafficTier(roads[cellIndex(gx, gz + 1)]) !== myTier) tierChange = true;
      }
      if (isGroundRoad(gx - 1, gz)) {
        w = true;
        deg++;
        if (getRoadTrafficTier(roads[cellIndex(gx - 1, gz)]) !== myTier) tierChange = true;
      }

      let touchesRamp = false;
      if (flyovers) {
        if (flyovers[idx] === FLYOVER_RAMP) {
          touchesRamp = true;
        } else {
          for (let d = 0; d < 4; d++) {
            const nx = gx + ORTHO_DIRS[d][0];
            const nz = gz + ORTHO_DIRS[d][1];
            if (isValidCell(nx, nz) && flyovers[cellIndex(nx, nz)] === FLYOVER_RAMP) {
              touchesRamp = true;
              break;
            }
          }
        }
      }

      const isStraightOpposite = (n && s && !e && !w) || (e && w && !n && !s);
      if (deg !== 2 || !isStraightOpposite || tierChange || touchesRamp) {
        isGroundNodeCell[idx] = 1;
      }
    }
  }

  // Handle pure deg===2 ground loops
  const loopVisited = new Uint8Array(TOTAL_CELLS);
  for (let i = 0; i < groundRoadCells.length; i++) {
    const startIdx = groundRoadCells[i];
    if (isGroundNodeCell[startIdx] || loopVisited[startIdx]) continue;

    const component: number[] = [];
    const queue = [startIdx];
    loopVisited[startIdx] = 1;
    let hasNaturalNode = false;

    while (queue.length > 0) {
      const cur = queue.pop()!;
      component.push(cur);
      if (isGroundNodeCell[cur]) hasNaturalNode = true;
      const gx = cur % GRID_SIZE;
      const gz = Math.floor(cur / GRID_SIZE);
      for (let d = 0; d < 4; d++) {
        const nx = gx + ORTHO_DIRS[d][0];
        const nz = gz + ORTHO_DIRS[d][1];
        if (!isGroundRoad(nx, nz)) continue;
        const nIdx = cellIndex(nx, nz);
        if (!loopVisited[nIdx]) {
          loopVisited[nIdx] = 1;
          queue.push(nIdx);
        }
      }
    }

    if (!hasNaturalNode && component.length >= 2) {
      isGroundNodeCell[component[0]] = 1;
      isGroundNodeCell[component[Math.floor(component.length / 2)]] = 1;
    }
  }

  const nodes: RoadGraphNode[] = [];
  const nodeByCell = new Map<number, number>();
  for (let i = 0; i < groundRoadCells.length; i++) {
    const idx = groundRoadCells[i];
    if (!isGroundNodeCell[idx]) continue;
    const gx = idx % GRID_SIZE;
    const gz = Math.floor(idx / GRID_SIZE);
    let deg = 0;
    for (let d = 0; d < 4; d++) {
      if (isGroundRoad(gx + ORTHO_DIRS[d][0], gz + ORTHO_DIRS[d][1])) deg++;
    }
    const id = nodes.length;
    nodes.push({ id, gx, gz, degree: deg, isFlyover: false });
    nodeByCell.set(idx, id);
  }

  const edges: RoadGraphEdge[] = [];
  const adj = new Map<number, Array<{ edgeId: number; toNode: number; forward: boolean }>>();
  const edgesByCell = new Map<number, number[]>();
  for (let i = 0; i < nodes.length; i++) adj.set(i, []);

  // Build ground edges
  const traversedDir = new Set<string>();
  const groundNodeCount = nodes.length;
  for (let nIdx = 0; nIdx < groundNodeCount; nIdx++) {
    const startNode = nodes[nIdx];
    for (let d = 0; d < 4; d++) {
      const nx = startNode.gx + ORTHO_DIRS[d][0];
      const nz = startNode.gz + ORTHO_DIRS[d][1];
      if (!isGroundRoad(nx, nz)) continue;

      const startDirKey = `g:${startNode.gx},${startNode.gz}->${nx},${nz}`;
      if (traversedDir.has(startDirKey)) continue;

      const cells: RoadGraphEdge['cells'] = [
        {
          gx: startNode.gx,
          gz: startNode.gz,
          code: roads[cellIndex(startNode.gx, startNode.gz)],
          isFlyover: false,
        },
      ];

      let prevX = startNode.gx;
      let prevZ = startNode.gz;
      let curX = nx;
      let curZ = nz;
      let endNodeId = -1;
      let guard = 0;

      while (guard++ < TOTAL_CELLS) {
        const cIdx = cellIndex(curX, curZ);
        cells.push({ gx: curX, gz: curZ, code: roads[cIdx], isFlyover: false });

        const maybeNode = nodeByCell.get(cIdx);
        if (maybeNode !== undefined) {
          endNodeId = maybeNode;
          traversedDir.add(`g:${curX},${curZ}->${prevX},${prevZ}`);
          break;
        }

        let nextX = -1;
        let nextZ = -1;
        for (let k = 0; k < 4; k++) {
          const tx = curX + ORTHO_DIRS[k][0];
          const tz = curZ + ORTHO_DIRS[k][1];
          if ((tx === prevX && tz === prevZ) || !isGroundRoad(tx, tz)) continue;
          nextX = tx;
          nextZ = tz;
          break;
        }
        if (nextX === -1) break;
        prevX = curX;
        prevZ = curZ;
        curX = nextX;
        curZ = nextZ;
      }

      if (endNodeId === -1 || cells.length < 2) continue;
      traversedDir.add(startDirKey);

      const length = Math.max(1, cells.length - 1);
      let minSpeed = 99;
      let minCap = 999;
      let minLanes = 99;
      let hasStreetTier = false;

      const evalStart = cells.length > 2 ? 1 : 0;
      const evalEnd = cells.length > 2 ? cells.length - 1 : cells.length;
      for (let c = evalStart; c < evalEnd; c++) {
        const tier = getRoadTrafficTier(cells[c].code);
        const spec = ROAD_TRAFFIC_SPECS[tier];
        if (spec.speed < minSpeed) minSpeed = spec.speed;
        if (spec.capacity < minCap) minCap = spec.capacity;
        if (spec.lanes < minLanes) minLanes = spec.lanes;
        if (tier === 'street' || tier === 'bridge_street') hasStreetTier = true;
      }

      const edgeId = edges.length;
      const capacity = Number((minCap * (0.75 + length * 0.14)).toFixed(2));
      edges.push({
        id: edgeId,
        nodeA: startNode.id,
        nodeB: endNodeId,
        cells,
        length,
        lanes: minLanes,
        speed: minSpeed,
        capacity,
        isStreetTier: hasStreetTier,
      });

      adj.get(startNode.id)!.push({ edgeId, toNode: endNodeId, forward: true });
      adj.get(endNodeId)!.push({ edgeId, toNode: startNode.id, forward: false });

      for (let c = 0; c < cells.length; c++) {
        const ci = cellIndex(cells[c].gx, cells[c].gz);
        const list = edgesByCell.get(ci) ?? [];
        if (!list.includes(edgeId)) list.push(edgeId);
        edgesByCell.set(ci, list);
      }
    }
  }

  // Build Elevated Flyover Layer + Ramps
  if (flyovers) {
    const isFlyNodeCell = new Uint8Array(TOTAL_CELLS);
    const flyCells: number[] = [];

    for (let gz = 0; gz < GRID_SIZE; gz++) {
      for (let gx = 0; gx < GRID_SIZE; gx++) {
        const idx = cellIndex(gx, gz);
        const fCode = flyovers[idx];
        if (fCode === FLYOVER_NONE) continue;
        flyCells.push(idx);

        const n = isFlyoverRoad(gx, gz - 1);
        const e = isFlyoverRoad(gx + 1, gz);
        const s = isFlyoverRoad(gx, gz + 1);
        const w = isFlyoverRoad(gx - 1, gz);
        const deg = (n ? 1 : 0) + (e ? 1 : 0) + (s ? 1 : 0) + (w ? 1 : 0);
        const isStraight = (n && s && !e && !w) || (e && w && !n && !s);
        if (deg !== 2 || !isStraight || fCode === FLYOVER_RAMP) {
          isFlyNodeCell[idx] = 1;
        }
      }
    }

    const flyVisited = new Uint8Array(TOTAL_CELLS);
    for (let i = 0; i < flyCells.length; i++) {
      const startIdx = flyCells[i];
      if (isFlyNodeCell[startIdx] || flyVisited[startIdx]) continue;
      const comp: number[] = [];
      const q = [startIdx];
      flyVisited[startIdx] = 1;
      let hasNat = false;
      while (q.length > 0) {
        const cur = q.pop()!;
        comp.push(cur);
        if (isFlyNodeCell[cur]) hasNat = true;
        const gx = cur % GRID_SIZE;
        const gz = Math.floor(cur / GRID_SIZE);
        for (let d = 0; d < 4; d++) {
          const nx = gx + ORTHO_DIRS[d][0];
          const nz = gz + ORTHO_DIRS[d][1];
          if (!isFlyoverRoad(nx, nz)) continue;
          const nIdx = cellIndex(nx, nz);
          if (!flyVisited[nIdx]) {
            flyVisited[nIdx] = 1;
            q.push(nIdx);
          }
        }
      }
      if (!hasNat && comp.length >= 2) {
        isFlyNodeCell[comp[0]] = 1;
        isFlyNodeCell[comp[Math.floor(comp.length / 2)]] = 1;
      }
    }

    for (let i = 0; i < flyCells.length; i++) {
      const idx = flyCells[i];
      if (!isFlyNodeCell[idx]) continue;
      const gx = idx % GRID_SIZE;
      const gz = Math.floor(idx / GRID_SIZE);
      let deg = 0;
      for (let d = 0; d < 4; d++) {
        if (isFlyoverRoad(gx + ORTHO_DIRS[d][0], gz + ORTHO_DIRS[d][1])) deg++;
      }
      const id = nodes.length;
      nodes.push({ id, gx, gz, degree: deg, isFlyover: true });
      nodeByCell.set(TOTAL_CELLS + idx, id);
      adj.set(id, []);
    }

    for (let nIdx = groundNodeCount; nIdx < nodes.length; nIdx++) {
      const startNode = nodes[nIdx];
      for (let d = 0; d < 4; d++) {
        const nx = startNode.gx + ORTHO_DIRS[d][0];
        const nz = startNode.gz + ORTHO_DIRS[d][1];
        if (!isFlyoverRoad(nx, nz)) continue;

        const startDirKey = `f:${startNode.gx},${startNode.gz}->${nx},${nz}`;
        if (traversedDir.has(startDirKey)) continue;

        const startCellIdx = cellIndex(startNode.gx, startNode.gz);
        const cells: RoadGraphEdge['cells'] = [
          {
            gx: startNode.gx,
            gz: startNode.gz,
            code: ROAD_HIGHWAY,
            isFlyover: true,
            flyoverCode: flyovers[startCellIdx],
          },
        ];

        let prevX = startNode.gx;
        let prevZ = startNode.gz;
        let curX = nx;
        let curZ = nz;
        let endNodeId = -1;
        let guard = 0;

        while (guard++ < TOTAL_CELLS) {
          const cIdx = cellIndex(curX, curZ);
          cells.push({
            gx: curX,
            gz: curZ,
            code: ROAD_HIGHWAY,
            isFlyover: true,
            flyoverCode: flyovers[cIdx],
          });

          const maybeNode = nodeByCell.get(TOTAL_CELLS + cIdx);
          if (maybeNode !== undefined) {
            endNodeId = maybeNode;
            traversedDir.add(`f:${curX},${curZ}->${prevX},${prevZ}`);
            break;
          }

          let nextX = -1;
          let nextZ = -1;
          for (let k = 0; k < 4; k++) {
            const tx = curX + ORTHO_DIRS[k][0];
            const tz = curZ + ORTHO_DIRS[k][1];
            if ((tx === prevX && tz === prevZ) || !isFlyoverRoad(tx, tz)) continue;
            nextX = tx;
            nextZ = tz;
            break;
          }
          if (nextX === -1) break;
          prevX = curX;
          prevZ = curZ;
          curX = nextX;
          curZ = nextZ;
        }

        if (endNodeId === -1 || cells.length < 2) continue;
        traversedDir.add(startDirKey);

        const length = Math.max(1, cells.length - 1);
        const spec = ROAD_TRAFFIC_SPECS.flyover;
        const edgeId = edges.length;
        edges.push({
          id: edgeId,
          nodeA: startNode.id,
          nodeB: endNodeId,
          cells,
          length,
          lanes: spec.lanes,
          speed: spec.speed,
          capacity: Number((spec.capacity * (0.8 + length * 0.14)).toFixed(2)),
          isStreetTier: false,
        });

        adj.get(startNode.id)!.push({ edgeId, toNode: endNodeId, forward: true });
        adj.get(endNodeId)!.push({ edgeId, toNode: startNode.id, forward: false });

        for (let c = 0; c < cells.length; c++) {
          const ci = cellIndex(cells[c].gx, cells[c].gz);
          for (const key of [ci, TOTAL_CELLS + ci]) {
            const list = edgesByCell.get(key) ?? [];
            if (!list.includes(edgeId)) list.push(edgeId);
            edgesByCell.set(key, list);
          }
        }
      }
    }

    // Connect flyover ramps directly down to ground road network
    for (let i = 0; i < flyCells.length; i++) {
      const idx = flyCells[i];
      if (flyovers[idx] !== FLYOVER_RAMP) continue;
      const flyNodeId = nodeByCell.get(TOTAL_CELLS + idx);
      if (flyNodeId === undefined) continue;
      const gx = idx % GRID_SIZE;
      const gz = Math.floor(idx / GRID_SIZE);

      let groundNodeId = nodeByCell.get(idx);
      let gGx = gx;
      let gGz = gz;
      if (groundNodeId === undefined) {
        for (let d = 0; d < 4; d++) {
          const nx = gx + ORTHO_DIRS[d][0];
          const nz = gz + ORTHO_DIRS[d][1];
          if (!isValidCell(nx, nz)) continue;
          const cand = nodeByCell.get(cellIndex(nx, nz));
          if (cand !== undefined) {
            groundNodeId = cand;
            gGx = nx;
            gGz = nz;
            break;
          }
        }
      }
      if (groundNodeId === undefined) continue;

      const edgeId = edges.length;
      const spec = ROAD_TRAFFIC_SPECS.flyover;
      edges.push({
        id: edgeId,
        nodeA: groundNodeId,
        nodeB: flyNodeId,
        cells: [
          {
            gx: gGx,
            gz: gGz,
            code: roads[cellIndex(gGx, gGz)] || ROAD_STREET,
            isFlyover: false,
          },
          {
            gx,
            gz,
            code: ROAD_HIGHWAY,
            isFlyover: true,
            flyoverCode: FLYOVER_RAMP,
          },
        ],
        length: 1,
        lanes: 2,
        speed: spec.speed * 0.85,
        capacity: spec.capacity,
        isStreetTier: false,
      });

      adj.get(groundNodeId)!.push({ edgeId, toNode: flyNodeId, forward: true });
      adj.get(flyNodeId)!.push({ edgeId, toNode: groundNodeId, forward: false });

      const ci = cellIndex(gx, gz);
      const list = edgesByCell.get(ci) ?? [];
      if (!list.includes(edgeId)) list.push(edgeId);
      edgesByCell.set(ci, list);
    }
  }

  return { version, nodes, edges, adj, nodeByCell, edgesByCell };
}

class MinHeap<T> {
  private items: Array<{ key: number; val: T }> = [];

  public get size(): number {
    return this.items.length;
  }

  public push(key: number, val: T): void {
    this.items.push({ key, val });
    let idx = this.items.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.items[parent].key <= this.items[idx].key) break;
      const tmp = this.items[parent];
      this.items[parent] = this.items[idx];
      this.items[idx] = tmp;
      idx = parent;
    }
  }

  public pop(): T | undefined {
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length > 0 && last) {
      this.items[0] = last;
      let idx = 0;
      const len = this.items.length;
      while (true) {
        const l = idx * 2 + 1;
        const r = l + 1;
        let smallest = idx;
        if (l < len && this.items[l].key < this.items[smallest].key) smallest = l;
        if (r < len && this.items[r].key < this.items[smallest].key) smallest = r;
        if (smallest === idx) break;
        const tmp = this.items[idx];
        this.items[idx] = this.items[smallest];
        this.items[smallest] = tmp;
        idx = smallest;
      }
    }
    return top?.val;
  }
}

/**
 * A* pathfinder on the RoadGraph minimizing length / (speed * (1 - congestion)).
 */
export function findAStarRoute(
  graph: RoadGraph,
  startNode: number,
  endNode: number,
  edgeCongestion: Float32Array | number[]
): RouteStep[] | null {
  if (
    startNode < 0 ||
    endNode < 0 ||
    startNode >= graph.nodes.length ||
    endNode >= graph.nodes.length
  ) {
    return null;
  }
  if (startNode === endNode) return [];

  const nCount = graph.nodes.length;
  const gScore = new Float32Array(nCount).fill(Infinity);
  const closed = new Uint8Array(nCount);
  const cameNode = new Int32Array(nCount).fill(-1);
  const cameEdge = new Int32Array(nCount).fill(-1);
  const cameFwd = new Uint8Array(nCount);

  const goal = graph.nodes[endNode];
  const maxSpeed = ROAD_TRAFFIC_SPECS.highway.speed;

  const heuristic = (nodeId: number) => {
    const n = graph.nodes[nodeId];
    return Math.hypot(n.gx - goal.gx, n.gz - goal.gz) / maxSpeed;
  };

  gScore[startNode] = 0;
  const open = new MinHeap<number>();
  open.push(heuristic(startNode), startNode);

  while (open.size > 0) {
    const current = open.pop()!;
    if (current === endNode) {
      const steps: RouteStep[] = [];
      let trace = endNode;
      while (trace !== startNode && trace !== -1) {
        steps.push({
          edgeId: cameEdge[trace],
          forward: cameFwd[trace] === 1,
        });
        trace = cameNode[trace];
      }
      steps.reverse();
      return steps;
    }
    if (closed[current]) continue;
    closed[current] = 1;

    const neighbors = graph.adj.get(current);
    if (!neighbors) continue;
    const baseG = gScore[current];

    for (let i = 0; i < neighbors.length; i++) {
      const link = neighbors[i];
      if (closed[link.toNode]) continue;
      const edge = graph.edges[link.edgeId];
      const cong = Math.max(0, Math.min(0.92, edgeCongestion[edge.id] ?? 0));
      const effectiveSpeed = edge.speed * Math.max(0.08, 1 - cong);
      const stepCost = edge.length / effectiveSpeed;
      const tentative = baseG + stepCost;

      if (tentative < gScore[link.toNode]) {
        gScore[link.toNode] = tentative;
        cameNode[link.toNode] = current;
        cameEdge[link.toNode] = link.edgeId;
        cameFwd[link.toNode] = link.forward ? 1 : 0;
        open.push(tentative + heuristic(link.toNode), link.toNode);
      }
    }
  }

  return null;
}

export class TrafficRouter {
  private cache = new Map<string, CachedRoute>();
  private queue: PendingPathRequest[] = [];
  private queuedVehicles = new Set<number>();
  private tickCounter = 0;

  public lastPathRequests = 0;
  public lastPathComputeMs = 0;

  public clearAll(): void {
    this.cache.clear();
    this.queue.length = 0;
    this.queuedVehicles.clear();
  }

  public invalidateNearCells(changedCells: ReadonlyArray<{ gx: number; gz: number }>, radius = 5): void {
    if (changedCells.length === 0) {
      this.cache.clear();
      return;
    }
    for (const [key, entry] of this.cache.entries()) {
      let overlaps = false;
      for (let i = 0; i < changedCells.length; i++) {
        const c = changedCells[i];
        if (
          c.gx >= entry.minGx - radius &&
          c.gx <= entry.maxGx + radius &&
          c.gz >= entry.minGz - radius &&
          c.gz <= entry.maxGz + radius
        ) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) {
        this.cache.delete(key);
      }
    }
  }

  public getCachedRoute(
    graph: RoadGraph,
    startNode: number,
    endNode: number
  ): RouteStep[] | null {
    const key = `${startNode}:${endNode}`;
    const cached = this.cache.get(key);
    if (!cached) return null;
    if (cached.graphVersion !== graph.version) {
      // Validate if cached nodes & edges still match cleanly; otherwise drop stale route
      this.cache.delete(key);
      return null;
    }
    cached.lastUsedTick = this.tickCounter;
    return cached.steps;
  }

  public enqueueRequest(vehicleId: number, startNode: number, endNode: number): void {
    if (this.queuedVehicles.has(vehicleId)) return;
    if (this.queue.length >= 240) return;
    this.queuedVehicles.add(vehicleId);
    this.queue.push({ vehicleId, startNode, endNode });
  }

  public solveAndCache(
    graph: RoadGraph,
    startNode: number,
    endNode: number,
    edgeCongestion: Float32Array | number[]
  ): RouteStep[] | null {
    const cached = this.getCachedRoute(graph, startNode, endNode);
    if (cached) return cached;

    const steps = findAStarRoute(graph, startNode, endNode, edgeCongestion);
    if (!steps || steps.length === 0) return null;

    let minGx = GRID_SIZE;
    let maxGx = 0;
    let minGz = GRID_SIZE;
    let maxGz = 0;
    for (let i = 0; i < steps.length; i++) {
      const edge = graph.edges[steps[i].edgeId];
      for (let c = 0; c < edge.cells.length; c++) {
        const cell = edge.cells[c];
        if (cell.gx < minGx) minGx = cell.gx;
        if (cell.gx > maxGx) maxGx = cell.gx;
        if (cell.gz < minGz) minGz = cell.gz;
        if (cell.gz > maxGz) maxGz = cell.gz;
      }
    }

    if (this.cache.size > 600) {
      const firstKey = this.cache.keys().next().value;
      if (firstKey !== undefined) this.cache.delete(firstKey);
    }

    this.cache.set(`${startNode}:${endNode}`, {
      steps,
      minGx,
      maxGx,
      minGz,
      maxGz,
      graphVersion: graph.version,
      lastUsedTick: this.tickCounter,
    });
    return steps;
  }

  public processQueuedRequests(
    graph: RoadGraph,
    edgeCongestion: Float32Array | number[],
    vehiclesById: Map<number, VehicleAgent>,
    heights: Float32Array,
    driveSide: DriveSide,
    nowFn: () => number = () => performance.now()
  ): void {
    this.tickCounter++;
    this.lastPathRequests = 0;
    const t0 = nowFn();

    while (
      this.queue.length > 0 &&
      this.lastPathRequests < MAX_PATH_REQUESTS_PER_FRAME &&
      nowFn() - t0 < TRAFFIC_PATH_BUDGET_MS
    ) {
      const req = this.queue.shift()!;
      this.queuedVehicles.delete(req.vehicleId);
      const v = vehiclesById.get(req.vehicleId);
      if (!v) continue;

      let steps = this.getCachedRoute(graph, req.startNode, req.endNode);
      if (!steps) {
        this.lastPathRequests++;
        steps = this.solveAndCache(graph, req.startNode, req.endNode, edgeCongestion);
      }

      if (steps && steps.length > 0) {
        v.route = steps;
        v.stepIndex = 0;
        v.distOnEdge = 0;
        v.waitingForRoute = false;
        v.tripElapsedSec = 0;
        v.freeFlowSec = computeRouteFreeFlowSeconds(graph, steps);
        v.idleWithTaskSec = 0;
        updateVehicleTransform(v, graph, heights, driveSide, true);
      } else {
        v.route = [];
        v.waitingForRoute = false;
      }
    }

    this.lastPathComputeMs = nowFn() - t0;
  }
}

function computeRouteFreeFlowSeconds(graph: RoadGraph, steps: ReadonlyArray<RouteStep>): number {
  let sum = 0;
  for (let i = 0; i < steps.length; i++) {
    const e = graph.edges[steps[i].edgeId];
    if (e) sum += e.length / e.speed;
  }
  return Math.max(0.5, sum);
}

function findNearestRoadNode(
  graph: RoadGraph,
  roads: Uint8Array,
  gx: number,
  gz: number,
  maxRadius = 3
): number {
  let bestNode = -1;
  let bestDistSq = Infinity;

  const minX = Math.max(0, gx - maxRadius);
  const maxX = Math.min(GRID_SIZE - 1, gx + maxRadius);
  const minZ = Math.max(0, gz - maxRadius);
  const maxZ = Math.min(GRID_SIZE - 1, gz + maxRadius);

  for (let cz = minZ; cz <= maxZ; cz++) {
    for (let cx = minX; cx <= maxX; cx++) {
      const idx = cellIndex(cx, cz);
      if (roads[idx] === ROAD_NONE) continue;
      const nodeId = graph.nodeByCell.get(idx);
      if (nodeId !== undefined) {
        const dSq = (cx - gx) * (cx - gx) + (cz - gz) * (cz - gz);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestNode = nodeId;
        }
      } else {
        const eIds = graph.edgesByCell.get(idx);
        if (eIds && eIds.length > 0) {
          const edge = graph.edges[eIds[0]];
          const nA = graph.nodes[edge.nodeA];
          const nB = graph.nodes[edge.nodeB];
          const dA = (nA.gx - gx) * (nA.gx - gx) + (nA.gz - gz) * (nA.gz - gz);
          const dB = (nB.gx - gx) * (nB.gx - gx) + (nB.gz - gz) * (nB.gz - gz);
          const cand = dA <= dB ? edge.nodeA : edge.nodeB;
          const dMin = Math.min(dA, dB);
          if (dMin < bestDistSq) {
            bestDistSq = dMin;
            bestNode = cand;
          }
        }
      }
    }
  }

  return bestNode;
}

function getTrafficCellY(
  heights: Float32Array,
  cell: RoadGraphEdge['cells'][number]
): number {
  const base = isBridgeCode(cell.code)
    ? WATER_LEVEL + 0.44
    : Math.max(WATER_LEVEL + 0.14, getCellHeight(heights, cell.gx, cell.gz)) + 0.085;
  if (!cell.isFlyover) return base;
  if (cell.flyoverCode === FLYOVER_RAMP) {
    return base + FLYOVER_ELEVATION * 0.52;
  }
  return base + FLYOVER_ELEVATION;
}

function updateVehicleTransform(
  v: VehicleAgent,
  graph: RoadGraph,
  heights: Float32Array,
  driveSide: DriveSide,
  snapPrev = false
): void {
  const step = v.route[v.stepIndex];
  if (!step) return;
  const edge = graph.edges[step.edgeId];
  if (!edge || edge.cells.length < 2) return;

  const cellCount = edge.cells.length;
  const maxIdx = cellCount - 2;
  const clampedDist = Math.max(0, Math.min(edge.length - 1e-4, v.distOnEdge));
  const seg = Math.min(maxIdx, Math.floor(clampedDist));
  const frac = clampedDist - seg;

  const c0 = step.forward ? edge.cells[seg] : edge.cells[cellCount - 1 - seg];
  const c1 = step.forward ? edge.cells[seg + 1] : edge.cells[cellCount - 2 - seg];

  const p0 = cellToWorld(c0.gx, c0.gz);
  const p1 = cellToWorld(c1.gx, c1.gz);

  const rawDx = p1.x - p0.x;
  const rawDz = p1.z - p0.z;
  const len = Math.hypot(rawDx, rawDz) || 1;
  const dx = rawDx / len;
  const dz = rawDz / len;

  const rightX = -dz;
  const rightZ = dx;
  const sideSign = driveSide === 'right' ? 1 : -1;
  const laneDist = edge.lanes >= 2 ? (v.laneSlot === 1 ? 0.25 : 0.16) : 0.145;

  const baseX = p0.x + rawDx * frac;
  const baseZ = p0.z + rawDz * frac;

  v.x = baseX + rightX * sideSign * laneDist;
  v.z = baseZ + rightZ * sideSign * laneDist;
  if (len > 0.05) {
    v.yaw = Math.atan2(dx, dz);
  }

  const y0 = getTrafficCellY(heights, c0);
  const y1 = getTrafficCellY(heights, c1);
  v.y = y0 + (y1 - y0) * frac;

  const curCell = frac < 0.5 ? c0 : c1;
  v.gx = curCell.gx;
  v.gz = curCell.gz;
  v.isFlyover = Boolean(curCell.isFlyover);

  if (snapPrev) {
    v.prevX = v.x;
    v.prevY = v.y;
    v.prevZ = v.z;
    v.prevYaw = v.yaw;
  }
}

export class TrafficSimulation {
  public graph: RoadGraph;
  public readonly router = new TrafficRouter();
  public readonly vehiclePool: MovingAgentTransformPool = createVehicleTransformPool();
  public readonly pedestrianPool: MovingAgentTransformPool = createPedestrianTransformPool();
  public readonly shipPool: MovingAgentTransformPool = createShipTransformPool();
  public vehicles: VehicleAgent[] = [];
  public pedestrians: PedestrianAgent[] = [];
  public ships: ShipAgent[] = [];
  public edgeCongestion = new Float32Array(0);
  public cellCongestion = new Float32Array(TOTAL_CELLS);
  public readonly lastProfiler = {
    routingMs: 0,
    trafficMoveMs: 0,
    spatialHashMs: 0,
  };

  private graphVersion = 1;
  private nextVehicleId = 1;
  private nextPedId = 1;
  private nextShipId = 1;
  private spawnAccumSec = 0;
  private pedSpawnAccumSec = 0;
  private shipSpawnAccumSec = 0;
  private commuteSamples: number[] = [];
  private avgCommuteRatio = 1.0;
  private overloadedStreetCount = 0;
  private overloadedStreetCell: { gx: number; gz: number } | null = null;
  private maxCongestion = 0;
  private vehiclesByIdPool = new Map<number, VehicleAgent>();
  private lanesPool = new Map<string, VehicleAgent[]>();
  private laneBucketPool: VehicleAgent[][] = [];
  private edgeCountsScratch = new Uint16Array(0);
  private simClockSec = 0;

  private cachedResNodes: number[] = [];
  private cachedComNodes: number[] = [];
  private cachedIndNodes: number[] = [];
  private cachedAllEndpointNodes: number[] = [];
  private nodePoolGraphVersion = -1;
  private nodePoolBuildingCount = -1;
  private lastNodePoolSec = -10;

  private cachedSeaCells: Array<{ gx: number; gz: number }> = [];
  private cachedDeepWaterCells: Array<{ gx: number; gz: number }> = [];
  private seaCacheDirty = true;
  private lastSeaScanSec = -10;

  constructor(roads: Uint8Array, flyovers?: Uint8Array) {
    this.graph = buildRoadGraph(roads, this.graphVersion, flyovers);
    this.edgeCongestion = new Float32Array(this.graph.edges.length);
  }

  public markSeaLanesDirty(): void {
    this.seaCacheDirty = true;
  }

  public reset(roads: Uint8Array, flyovers?: Uint8Array): void {
    this.graphVersion++;
    this.graph = buildRoadGraph(roads, this.graphVersion, flyovers);
    this.edgeCongestion = new Float32Array(this.graph.edges.length);
    this.cellCongestion.fill(0);
    this.router.clearAll();
    this.vehiclePool.clear(true);
    this.pedestrianPool.clear(true);
    this.shipPool.clear(true);
    this.vehicles = [];
    this.pedestrians = [];
    this.ships = [];
    this.commuteSamples = [];
    this.avgCommuteRatio = 1.0;
    this.overloadedStreetCount = 0;
    this.overloadedStreetCell = null;
    this.maxCongestion = 0;
    this.nodePoolGraphVersion = -1;
    this.nodePoolBuildingCount = -1;
    this.seaCacheDirty = true;
  }

  /**
   * Rebuilds the 2-layer road+flyover graph incrementally on network changes,
   * invalidates nearby cached routes, and cleanly reroutes or despawns affected vehicles.
   * When changedCells is empty (e.g. driveSide toggled), skips graph rebuild cleanly.
   */
  public onRoadsChanged(
    roads: Uint8Array,
    heights: Float32Array,
    changedCells: ReadonlyArray<{ gx: number; gz: number }>,
    driveSide: DriveSide,
    flyovers?: Uint8Array
  ): void {
    if (changedCells.length === 0) {
      for (let i = 0; i < this.vehicles.length; i++) {
        const v = this.vehicles[i];
        if (!v.waitingForRoute && v.route.length > 0) {
          updateVehicleTransform(v, this.graph, heights, driveSide, true);
          if (v.poolSlot >= 0) {
            this.vehiclePool.writeCurrSlot(v.poolSlot, v.x, v.y, v.z, v.yaw, v.gx, v.gz, v.speed, true);
          }
        }
      }
      return;
    }

    this.graphVersion++;
    const newGraph = buildRoadGraph(roads, this.graphVersion, flyovers);
    this.router.invalidateNearCells(changedCells, 6);
    this.graph = newGraph;
    this.edgeCongestion = new Float32Array(newGraph.edges.length);

    // Reroute or cleanly despawn vehicles affected by road/flyover removal
    const surviving: VehicleAgent[] = [];
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      const cellIdx = isValidCell(v.gx, v.gz) ? cellIndex(v.gx, v.gz) : -1;
      const hasGround = cellIdx >= 0 && roads[cellIdx] !== ROAD_NONE;
      const hasFly = Boolean(flyovers) && cellIdx >= 0 && flyovers![cellIdx] !== FLYOVER_NONE;
      if (cellIdx < 0 || (!hasGround && !hasFly)) {
        if (v.poolSlot >= 0) this.vehiclePool.slots.free(v.poolSlot);
        continue;
      }

      const lookupIdx = v.isFlyover && hasFly ? TOTAL_CELLS + cellIdx : cellIdx;
      const candidateEdgeIds =
        newGraph.edgesByCell.get(lookupIdx) ?? newGraph.edgesByCell.get(cellIdx);
      if (!candidateEdgeIds || candidateEdgeIds.length === 0) {
        if (v.poolSlot >= 0) this.vehiclePool.slots.free(v.poolSlot);
        continue;
      }

      const nearestStart =
        v.isFlyover && hasFly
          ? (newGraph.nodeByCell.get(TOTAL_CELLS + cellIdx) ??
            newGraph.edges[candidateEdgeIds[0]].nodeA)
          : findNearestRoadNode(newGraph, roads, v.gx, v.gz, 2);
      if (nearestStart < 0) {
        if (v.poolSlot >= 0) this.vehiclePool.slots.free(v.poolSlot);
        continue;
      }

      let targetNode = v.destNode;
      if (targetNode < 0 || targetNode >= newGraph.nodes.length) {
        const altEdge = newGraph.edges[candidateEdgeIds[0]];
        targetNode = altEdge.nodeA === nearestStart ? altEdge.nodeB : altEdge.nodeA;
      }

      const rerouted = findAStarRoute(newGraph, nearestStart, targetNode, this.edgeCongestion);
      if (!rerouted || rerouted.length === 0) {
        const links = newGraph.adj.get(nearestStart);
        if (!links || links.length === 0) {
          if (v.poolSlot >= 0) this.vehiclePool.slots.free(v.poolSlot);
          continue;
        }
        v.route = [{ edgeId: links[0].edgeId, forward: links[0].forward }];
        v.originNode = nearestStart;
        v.destNode = links[0].toNode;
      } else {
        v.route = rerouted;
        v.originNode = nearestStart;
        v.destNode = targetNode;
      }

      v.stepIndex = 0;
      v.distOnEdge = 0;
      v.waitingForRoute = false;
      v.idleWithTaskSec = 0;
      updateVehicleTransform(v, newGraph, heights, driveSide, true);
      if (v.poolSlot >= 0) {
        this.vehiclePool.writeCurrSlot(v.poolSlot, v.x, v.y, v.z, v.yaw, v.gx, v.gz, v.speed, true);
      }
      surviving.push(v);
    }

    this.vehicles = surviving;

    const survivingPeds: PedestrianAgent[] = [];
    for (let i = 0; i < this.pedestrians.length; i++) {
      const p = this.pedestrians[i];
      const keep =
        p.mode === 'park' ||
        (isValidCell(p.gx, p.gz) && roads[cellIndex(p.gx, p.gz)] !== ROAD_NONE);
      if (keep) {
        survivingPeds.push(p);
      } else if (p.poolSlot >= 0) {
        this.pedestrianPool.slots.free(p.poolSlot);
      }
    }
    this.pedestrians = survivingPeds;
  }

  private pickTripEndpoints(
    roads: Uint8Array,
    buildings: ReadonlyArray<BuildingRecord>,
    hasTransit: boolean,
    rand: () => number
  ): { startNode: number; endNode: number; kind: VehicleKind } | null {
    if (this.graph.edges.length === 0 || this.graph.nodes.length < 2) return null;

    if (
      this.nodePoolGraphVersion !== this.graphVersion ||
      this.nodePoolBuildingCount !== buildings.length ||
      this.simClockSec - this.lastNodePoolSec >= 2.0
    ) {
      this.nodePoolGraphVersion = this.graphVersion;
      this.nodePoolBuildingCount = buildings.length;
      this.lastNodePoolSec = this.simClockSec;
      this.cachedResNodes.length = 0;
      this.cachedComNodes.length = 0;
      this.cachedIndNodes.length = 0;
      this.cachedAllEndpointNodes.length = 0;

      for (let i = 0; i < buildings.length; i++) {
        const b = buildings[i];
        if (b.abandoned) continue;
        const node = findNearestRoadNode(this.graph, roads, b.gx, b.gz, 3);
        if (node < 0) continue;
        if (b.zoneCode === ZONE_RES_LOW || b.zoneCode === ZONE_RES_HIGH) {
          this.cachedResNodes.push(node);
          this.cachedAllEndpointNodes.push(node);
        } else if (b.zoneCode === ZONE_COM_LOW || b.zoneCode === ZONE_COM_HIGH) {
          this.cachedComNodes.push(node);
          this.cachedAllEndpointNodes.push(node);
        } else if (b.zoneCode === ZONE_IND || b.zoneCode === ZONE_IND_HIGH) {
          this.cachedIndNodes.push(node);
          this.cachedAllEndpointNodes.push(node);
        }
      }
    }

    const resNodes = this.cachedResNodes;
    const comNodes = this.cachedComNodes;
    const indNodes = this.cachedIndNodes;
    const allNodes = this.cachedAllEndpointNodes;

    let kind: VehicleKind = rand() < 0.42 ? 'suv' : 'car';
    let startNode = -1;
    let endNode = -1;

    if (hasTransit && resNodes.length > 0 && rand() < 0.14) {
      kind = 'bus';
      startNode = resNodes[Math.floor(rand() * resNodes.length)];
      const targets = comNodes.length > 0 ? comNodes : resNodes;
      endNode = targets[Math.floor(rand() * targets.length)];
    } else if (indNodes.length > 0 && rand() < 0.28) {
      kind = 'truck';
      startNode = indNodes[Math.floor(rand() * indNodes.length)];
      const targets = comNodes.length > 0 ? comNodes : resNodes;
      if (targets.length > 0) {
        endNode = targets[Math.floor(rand() * targets.length)];
      }
    } else if (resNodes.length > 0 && (comNodes.length > 0 || indNodes.length > 0)) {
      kind = rand() < 0.42 ? 'suv' : 'car';
      startNode = resNodes[Math.floor(rand() * resNodes.length)];
      const jobs = comNodes.length > 0 && (indNodes.length === 0 || rand() < 0.6) ? comNodes : indNodes;
      endNode = jobs[Math.floor(rand() * jobs.length)];
    } else if (allNodes.length > 0) {
      startNode = allNodes[Math.floor(rand() * allNodes.length)];
      kind =
        indNodes.length > 0 && resNodes.length === 0 && rand() < 0.45
          ? 'truck'
          : rand() < 0.42
            ? 'suv'
            : 'car';
    }

    if (startNode < 0) {
      const e = this.graph.edges[Math.floor(rand() * this.graph.edges.length)];
      startNode = e.nodeA;
      endNode = e.nodeB;
    } else if (endNode < 0 || endNode === startNode) {
      const links = this.graph.adj.get(startNode);
      if (links && links.length > 0) {
        const pickedLink = links[Math.floor(rand() * links.length)];
        endNode = pickedLink.toNode;
      } else {
        const other = Math.floor(rand() * this.graph.nodes.length);
        if (other !== startNode) endNode = other;
      }
    }

    if (startNode < 0 || endNode < 0 || startNode === endNode) return null;
    return { startNode, endNode, kind };
  }

  public step(
    dt: number,
    roads: Uint8Array,
    heights: Float32Array,
    buildings: ReadonlyArray<BuildingRecord>,
    facilities: ReadonlyArray<FacilityRecord>,
    population: number,
    driveSide: DriveSide,
    vehicleCap: number,
    pedCap: number,
    rand: () => number = Math.random,
    syncImmediate = false,
    seaLanes?: Uint8Array
  ): void {
    const moveStartMs = performance.now();
    this.simClockSec += dt;
    const cappedVehicleLimit = Math.max(0, Math.min(MAX_VEHICLES, vehicleCap));
    const cappedPedLimit = Math.max(0, Math.min(MAX_PEDESTRIANS, pedCap));

    // Snapshot prev transforms for smooth 60fps render interpolation
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      v.prevX = v.x;
      v.prevY = v.y;
      v.prevZ = v.z;
      v.prevYaw = v.yaw;
      if (v.poolSlot >= 0) {
        this.vehiclePool.capturePrevSlot(v.poolSlot, v.x, v.y, v.z, v.yaw);
      }
    }
    for (let i = 0; i < this.pedestrians.length; i++) {
      const p = this.pedestrians[i];
      p.prevX = p.x;
      p.prevY = p.y;
      p.prevZ = p.z;
      p.prevYaw = p.yaw;
      if (p.poolSlot >= 0) {
        this.pedestrianPool.capturePrevSlot(p.poolSlot, p.x, p.y, p.z, p.yaw);
      }
    }
    for (let i = 0; i < this.ships.length; i++) {
      const s = this.ships[i];
      s.prevX = s.x;
      s.prevY = s.y;
      s.prevZ = s.z;
      s.prevYaw = s.yaw;
      if (s.poolSlot >= 0) {
        this.shipPool.capturePrevSlot(s.poolSlot, s.x, s.y, s.z, s.yaw);
      }
    }

    let hasTransit = false;
    for (let i = 0; i < facilities.length; i++) {
      const f = facilities[i];
      if (!isFacilityOperational(f)) continue;
      if (f.type === 'bus_depot' || f.type === 'metro_station') {
        hasTransit = true;
        break;
      }
    }

    while (this.vehicles.length > cappedVehicleLimit) {
      const removed = this.vehicles.pop();
      if (removed && removed.poolSlot >= 0) this.vehiclePool.slots.free(removed.poolSlot);
    }
    while (this.pedestrians.length > cappedPedLimit) {
      const removed = this.pedestrians.pop();
      if (removed && removed.poolSlot >= 0) this.pedestrianPool.slots.free(removed.poolSlot);
    }

    let totalLaneLength = 0;
    for (let e = 0; e < this.graph.edges.length; e++) {
      const edge = this.graph.edges[e];
      totalLaneLength += edge.length * Math.max(1, edge.lanes);
    }
    const maxNetworkVehicles =
      this.graph.edges.length === 0
        ? 0
        : Math.max(12, Math.floor(totalLaneLength * 1.15));

    const desiredVehicles =
      this.graph.edges.length === 0
        ? 0
        : Math.min(
            cappedVehicleLimit,
            maxNetworkVehicles,
            Math.max(
              buildings.length > 0 ? Math.min(8, buildings.length * 2) : 0,
              Math.round(population * 0.28 + buildings.length * 1.1)
            )
          );

    this.spawnAccumSec += dt;
    if (this.vehicles.length < desiredVehicles && this.spawnAccumSec >= 0.08) {
      this.spawnAccumSec = 0;
      const batch = syncImmediate ? Math.min(12, desiredVehicles - this.vehicles.length) : 3;
      for (let b = 0; b < batch; b++) {
        const trip = this.pickTripEndpoints(roads, buildings, hasTransit, rand);
        if (!trip) break;
        const alloc = this.vehiclePool.slots.alloc();
        if (!alloc) break;

        const startNode = this.graph.nodes[trip.startNode];
        const v: VehicleAgent = {
          id: this.nextVehicleId++,
          poolSlot: alloc.slot,
          kind: trip.kind,
          colorVariant: Math.floor(
            rand() * (trip.kind === 'car' || trip.kind === 'suv' ? 5 : 3)
          ),
          laneSlot: rand() < 0.5 ? 0 : 1,
          originNode: trip.startNode,
          destNode: trip.endNode,
          route: [],
          stepIndex: 0,
          distOnEdge: 0,
          speed: 1.5,
          prevX: 0,
          prevY: 0,
          prevZ: 0,
          prevYaw: 0,
          x: 0,
          y: 0,
          z: 0,
          yaw: 0,
          gx: startNode.gx,
          gz: startNode.gz,
          isFlyover: Boolean(startNode.isFlyover),
          tripElapsedSec: 0,
          freeFlowSec: 1,
          idleWithTaskSec: 0,
          waitingForRoute: true,
        };

        if (syncImmediate) {
          const steps = this.router.solveAndCache(
            this.graph,
            trip.startNode,
            trip.endNode,
            this.edgeCongestion
          );
          if (steps && steps.length > 0) {
            v.route = steps;
            v.waitingForRoute = false;
            v.freeFlowSec = computeRouteFreeFlowSeconds(this.graph, steps);
            updateVehicleTransform(v, this.graph, heights, driveSide, true);
            this.vehicles.push(v);
          } else {
            this.vehiclePool.slots.free(alloc.slot);
          }
        } else {
          const cached = this.router.getCachedRoute(this.graph, trip.startNode, trip.endNode);
          if (cached && cached.length > 0) {
            v.route = cached;
            v.waitingForRoute = false;
            v.freeFlowSec = computeRouteFreeFlowSeconds(this.graph, cached);
            updateVehicleTransform(v, this.graph, heights, driveSide, true);
            this.vehicles.push(v);
          } else {
            this.vehicles.push(v);
            this.router.enqueueRequest(v.id, trip.startNode, trip.endNode);
          }
        }
      }
    }

    // 2. Process bounded per-tick A* pathfinding queue (<= 4ms & <= 18 reqs)
    const vehiclesById = this.vehiclesByIdPool;
    vehiclesById.clear();
    for (let i = 0; i < this.vehicles.length; i++) {
      vehiclesById.set(this.vehicles[i].id, this.vehicles[i]);
    }
    this.router.processQueuedRequests(
      this.graph,
      this.edgeCongestion,
      vehiclesById,
      heights,
      driveSide
    );
    this.lastProfiler.routingMs = this.router.lastPathComputeMs;

    // Drop vehicles whose queued path failed or waited excessively
    for (let i = this.vehicles.length - 1; i >= 0; i--) {
      const v = this.vehicles[i];
      if (v.waitingForRoute) {
        v.idleWithTaskSec += dt;
        if (v.idleWithTaskSec > 30) {
          if (v.poolSlot >= 0) this.vehiclePool.slots.free(v.poolSlot);
          this.vehicles.splice(i, 1);
        }
      } else if (v.route.length === 0) {
        if (v.poolSlot >= 0) this.vehiclePool.slots.free(v.poolSlot);
        this.vehicles.splice(i, 1);
      }
    }

    // 3. Lane headway grouping & movement (reusing lane buckets to prevent GC churn)
    const lanes = this.lanesPool;
    let poolIdx = 0;
    lanes.clear();
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (v.waitingForRoute || v.route.length === 0) continue;
      const step = v.route[v.stepIndex];
      if (!step) continue;
      const edge = this.graph.edges[step.edgeId];
      if (!edge) continue;
      const key = `${step.edgeId}:${step.forward ? 1 : 0}:${edge.lanes >= 2 ? v.laneSlot : 0}`;
      let arr = lanes.get(key);
      if (!arr) {
        arr = this.laneBucketPool[poolIdx];
        if (!arr) {
          arr = [];
          this.laneBucketPool.push(arr);
        } else {
          arr.length = 0;
        }
        poolIdx++;
        lanes.set(key, arr);
      }
      arr.push(v);
    }

    for (const laneVehicles of lanes.values()) {
      laneVehicles.sort((a, b) => b.distOnEdge - a.distOnEdge);
      for (let i = 0; i < laneVehicles.length; i++) {
        const v = laneVehicles[i];
        const step = v.route[v.stepIndex];
        const edge = this.graph.edges[step.edgeId];
        const cong = this.edgeCongestion[edge.id] ?? 0;

        let targetSpeed =
          edge.speed *
          (1 - cong * 0.65) *
          (v.kind === 'truck' ? 0.84 : v.kind === 'bus' ? 0.9 : 1.0);

        const toNodeId = step.forward ? edge.nodeB : edge.nodeA;
        const toNode = this.graph.nodes[toNodeId];
        if (toNode && toNode.degree >= 3 && edge.length - v.distOnEdge < 0.85) {
          targetSpeed *= TRAFFIC_INTERSECTION_SLOW_FACTOR;
        }

        let maxAllowedDist = edge.length + 0.5;
        if (i > 0) {
          const ahead = laneVehicles[i - 1];
          const aheadSameStep =
            !ahead.waitingForRoute &&
            ahead.route.length > 0 &&
            ahead.route[ahead.stepIndex] === step;
          const aheadDist = aheadSameStep
            ? ahead.distOnEdge
            : edge.length + (ahead.waitingForRoute || ahead.route.length === 0 ? 0.6 : ahead.distOnEdge);
          const gap = aheadDist - v.distOnEdge;
          if (gap < TRAFFIC_SAFE_HEADWAY) {
            const brake = Math.max(0, (gap - 0.36) / (TRAFFIC_SAFE_HEADWAY - 0.36));
            targetSpeed = Math.min(targetSpeed, Math.max(0.18, ahead.speed * brake));
          }
          maxAllowedDist = Math.max(v.distOnEdge, aheadDist - 0.38);
        }

        const accel = targetSpeed > v.speed ? 4.2 : 7.5;
        v.speed += (targetSpeed - v.speed) * Math.min(1, dt * accel);
        v.speed = Math.max(0, v.speed);

        const nextDist = Math.min(maxAllowedDist, v.distOnEdge + v.speed * dt);
        const advanced = Math.abs(nextDist - v.distOnEdge) > 1e-4;
        v.tripElapsedSec += dt;
        v.idleWithTaskSec = advanced ? 0 : v.idleWithTaskSec + dt;
        if (v.idleWithTaskSec > 35) {
          v.route = [];
          continue;
        }

        if (nextDist >= edge.length) {
          const overflow = nextDist - edge.length;
          if (v.stepIndex + 1 < v.route.length) {
            v.stepIndex++;
            v.distOnEdge = Math.min(
              this.graph.edges[v.route[v.stepIndex].edgeId].length * 0.5,
              overflow
            );
            v.idleWithTaskSec = 0;
          } else {
            const ratio = Math.max(1, v.tripElapsedSec / Math.max(0.5, v.freeFlowSec));
            this.commuteSamples.push(ratio);
            if (this.commuteSamples.length > 80) this.commuteSamples.shift();

            if (this.vehicles.length <= desiredVehicles) {
              const prevOrigin = v.originNode;
              v.originNode = v.destNode;
              const nextTrip = this.pickTripEndpoints(roads, buildings, hasTransit, rand);
              v.destNode =
                nextTrip && nextTrip.endNode !== v.originNode
                  ? nextTrip.endNode
                  : prevOrigin;

              const cached = this.router.getCachedRoute(this.graph, v.originNode, v.destNode);
              if (cached && cached.length > 0) {
                v.route = cached;
                v.stepIndex = 0;
                v.distOnEdge = 0;
                v.tripElapsedSec = 0;
                v.idleWithTaskSec = 0;
                v.freeFlowSec = computeRouteFreeFlowSeconds(this.graph, cached);
              } else if (syncImmediate) {
                const solved = this.router.solveAndCache(
                  this.graph,
                  v.originNode,
                  v.destNode,
                  this.edgeCongestion
                );
                if (solved && solved.length > 0) {
                  v.route = solved;
                  v.stepIndex = 0;
                  v.distOnEdge = 0;
                  v.tripElapsedSec = 0;
                  v.idleWithTaskSec = 0;
                  v.freeFlowSec = computeRouteFreeFlowSeconds(this.graph, solved);
                } else {
                  v.route = [];
                }
              } else {
                v.waitingForRoute = true;
                v.idleWithTaskSec = 0;
                this.router.enqueueRequest(v.id, v.originNode, v.destNode);
              }
            } else {
              v.route = [];
            }
          }
        } else {
          v.distOnEdge = nextDist;
        }
      }
    }

    // Enforce minimum post-transition same-lane spacing cleanly before world transforms
    poolIdx = 0;
    lanes.clear();
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (v.waitingForRoute || v.route.length === 0) continue;
      const step = v.route[v.stepIndex];
      if (!step) continue;
      const edge = this.graph.edges[step.edgeId];
      if (!edge) continue;
      const key = `${step.edgeId}:${step.forward ? 1 : 0}:${edge.lanes >= 2 ? v.laneSlot : 0}`;
      let arr = lanes.get(key);
      if (!arr) {
        arr = this.laneBucketPool[poolIdx];
        if (!arr) {
          arr = [];
          this.laneBucketPool.push(arr);
        } else {
          arr.length = 0;
        }
        poolIdx++;
        lanes.set(key, arr);
      }
      arr.push(v);
    }
    for (const laneVehicles of lanes.values()) {
      if (laneVehicles.length > 1) {
        laneVehicles.sort((a, b) => b.distOnEdge - a.distOnEdge);
        for (let i = 1; i < laneVehicles.length; i++) {
          const ahead = laneVehicles[i - 1];
          const v = laneVehicles[i];
          if (ahead.distOnEdge - v.distOnEdge < 0.32) {
            v.distOnEdge = Math.max(0, ahead.distOnEdge - 0.32);
          }
        }
      }
      for (let i = 0; i < laneVehicles.length; i++) {
        updateVehicleTransform(laneVehicles[i], this.graph, heights, driveSide, false);
      }
    }

    for (let i = this.vehicles.length - 1; i >= 0; i--) {
      const v = this.vehicles[i];
      if (!v.waitingForRoute && v.route.length === 0) {
        if (v.poolSlot >= 0) this.vehiclePool.slots.free(v.poolSlot);
        this.vehicles.splice(i, 1);
      }
    }

    // 4. Compute per-edge congestion & write cellCongestion
    const edgeCountLen = this.graph.edges.length;
    if (this.edgeCongestion.length !== edgeCountLen) {
      this.edgeCongestion = new Float32Array(edgeCountLen);
    }
    if (this.edgeCountsScratch.length < edgeCountLen) {
      this.edgeCountsScratch = new Uint16Array(Math.max(edgeCountLen, 64));
    }
    const edgeCounts = this.edgeCountsScratch;
    edgeCounts.fill(0, 0, edgeCountLen);
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (v.waitingForRoute) continue;
      const step = v.route[v.stepIndex];
      if (step && step.edgeId < edgeCounts.length) {
        edgeCounts[step.edgeId]++;
      }
    }

    this.cellCongestion.fill(0);
    let overloadedCount = 0;
    let overloadedCell: { gx: number; gz: number } | null = null;
    let maxCong = 0;

    for (let eIdx = 0; eIdx < this.graph.edges.length; eIdx++) {
      const edge = this.graph.edges[eIdx];
      const targetCong = Math.min(1, edgeCounts[eIdx] / Math.max(1, edge.capacity));
      const prev = this.edgeCongestion[eIdx];
      const next = syncImmediate ? targetCong : prev + (targetCong - prev) * Math.min(1, dt * 3.0);
      this.edgeCongestion[eIdx] = next;

      if (next > maxCong) maxCong = next;
      if (edge.isStreetTier && next >= TRAFFIC_BUSY_THRESHOLD) {
        overloadedCount++;
        if (!overloadedCell && edge.cells.length > 0) {
          const mid = edge.cells[Math.floor(edge.cells.length / 2)];
          overloadedCell = { gx: mid.gx, gz: mid.gz };
        }
      }

      for (let c = 0; c < edge.cells.length; c++) {
        const ci = cellIndex(edge.cells[c].gx, edge.cells[c].gz);
        if (next > this.cellCongestion[ci]) {
          this.cellCongestion[ci] = next;
        }
      }
    }

    this.overloadedStreetCount = overloadedCount;
    this.overloadedStreetCell = overloadedCell;
    this.maxCongestion = maxCong;

    if (this.commuteSamples.length > 0) {
      let sum = 0;
      for (let i = 0; i < this.commuteSamples.length; i++) sum += this.commuteSamples[i];
      this.avgCommuteRatio = sum / this.commuteSamples.length;
    } else {
      this.avgCommuteRatio = 1 + maxCong * 0.4;
    }

    // 5. Step Pedestrians (sidewalks + parks)
    this.stepPedestrians(dt, roads, heights, facilities, population, cappedPedLimit, rand);

    // 6. Step Maritime Ships (Cargo ships, Cruise ferries, Sailboats along sea lanes & deep bay)
    this.stepShips(dt, heights, facilities, seaLanes, rand, syncImmediate);

    // 7. Refresh intrusive spatial hashes & typed transform pools
    const shStartMs = performance.now();
    this.vehiclePool.spatial.clear();
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (v.poolSlot >= 0) {
        this.vehiclePool.writeCurrSlot(v.poolSlot, v.x, v.y, v.z, v.yaw, v.gx, v.gz, v.speed, false);
        this.vehiclePool.idleWithTaskSec[v.poolSlot] = v.idleWithTaskSec;
        if (!v.waitingForRoute && v.route.length > 0) {
          this.vehiclePool.spatial.insert(v.poolSlot, v.gx, v.gz);
        }
      }
    }
    this.pedestrianPool.spatial.clear();
    for (let i = 0; i < this.pedestrians.length; i++) {
      const p = this.pedestrians[i];
      if (p.poolSlot >= 0) {
        this.pedestrianPool.writeCurrSlot(p.poolSlot, p.x, p.y, p.z, p.yaw, p.gx, p.gz, p.speed, false);
        this.pedestrianPool.spatial.insert(p.poolSlot, p.gx, p.gz);
      }
    }
    this.shipPool.spatial.clear();
    for (let i = 0; i < this.ships.length; i++) {
      const s = this.ships[i];
      if (s.poolSlot >= 0) {
        this.shipPool.writeCurrSlot(s.poolSlot, s.x, s.y, s.z, s.yaw, s.gx, s.gz, s.speed, false);
        this.shipPool.spatial.insert(s.poolSlot, s.gx, s.gz);
      }
    }
    const shEndMs = performance.now();
    this.lastProfiler.spatialHashMs = shEndMs - shStartMs;
    this.lastProfiler.trafficMoveMs = Math.max(0, shEndMs - moveStartMs - this.lastProfiler.routingMs);
  }

  private stepShips(
    dt: number,
    heights: Float32Array,
    facilities: ReadonlyArray<FacilityRecord>,
    seaLanes: Uint8Array | undefined,
    rand: () => number,
    syncImmediate = false
  ): void {
    let hasCargoHarbor = false;
    let hasCruisePort = false;
    for (let i = 0; i < facilities.length; i++) {
      const f = facilities[i];
      if (!isFacilityOperational(f)) continue;
      if (f.type === 'cargo_harbor') hasCargoHarbor = true;
      if (f.type === 'cruise_port') hasCruisePort = true;
    }

    if (this.seaCacheDirty || syncImmediate || this.simClockSec - this.lastSeaScanSec >= 4.0) {
      this.seaCacheDirty = false;
      this.lastSeaScanSec = this.simClockSec;
      this.cachedSeaCells.length = 0;
      this.cachedDeepWaterCells.length = 0;
      for (let gz = 2; gz < GRID_SIZE - 2; gz += 2) {
        for (let gx = 2; gx < GRID_SIZE - 2; gx += 2) {
          const idx = cellIndex(gx, gz);
          if (heights[idx] < WATER_LEVEL - 0.55) {
            this.cachedDeepWaterCells.push({ gx, gz });
          }
        }
      }
      if (seaLanes) {
        for (let gz = 1; gz < GRID_SIZE - 1; gz++) {
          for (let gx = 1; gx < GRID_SIZE - 1; gx++) {
            const idx = cellIndex(gx, gz);
            if (seaLanes[idx] !== SEA_LANE_NONE && isWaterCell(heights, gx, gz)) {
              this.cachedSeaCells.push({ gx, gz });
            }
          }
        }
      }
    }

    const seaCells = this.cachedSeaCells;
    const deepWaterCells = this.cachedDeepWaterCells;

    const desiredShips = Math.min(
      MAX_SHIPS,
      (seaCells.length > 0 ? Math.min(20, Math.ceil(seaCells.length / 4)) : 0) +
        (hasCargoHarbor ? 4 : 0) +
        (hasCruisePort ? 3 : 0) +
        (deepWaterCells.length > 20 ? 5 : 0)
    );

    while (this.ships.length > desiredShips) {
      const removed = this.ships.pop();
      if (removed && removed.poolSlot >= 0) this.shipPool.slots.free(removed.poolSlot);
    }

    this.shipSpawnAccumSec += dt;
    if (this.ships.length < desiredShips && this.shipSpawnAccumSec >= 0.35) {
      this.shipSpawnAccumSec = 0;
      const useLane = seaCells.length > 0 && rand() < 0.72;
      const pool = useLane ? seaCells : deepWaterCells;
      if (pool.length > 0) {
        const alloc = this.shipPool.slots.alloc();
        if (alloc) {
          const start = pool[Math.floor(rand() * pool.length)];
          const kind: ShipKind = useLane
            ? rand() < (hasCruisePort ? 0.45 : 0.32)
              ? 'cruise_ferry'
              : 'cargo_ship'
            : 'sailboat';
          const w = cellToWorld(start.gx, start.gz);
          const initYaw = rand() * Math.PI * 2;
          this.ships.push({
            id: this.nextShipId++,
            poolSlot: alloc.slot,
            kind,
            gx: start.gx,
            gz: start.gz,
            targetGx: start.gx,
            targetGz: start.gz,
            progress: 1,
            speed: kind === 'sailboat' ? 0.75 : kind === 'cruise_ferry' ? 1.15 : 0.95,
            prevX: w.x,
            prevY: WATER_LEVEL + 0.04,
            prevZ: w.z,
            prevYaw: initYaw,
            x: w.x,
            y: WATER_LEVEL + 0.04,
            z: w.z,
            yaw: initYaw,
            colorVariant: Math.floor(rand() * 4),
            phase: rand() * Math.PI * 2,
          });
        }
      }
    }

    for (let i = this.ships.length - 1; i >= 0; i--) {
      const s = this.ships[i];
      if (!isWaterCell(heights, s.gx, s.gz)) {
        if (s.poolSlot >= 0) this.shipPool.slots.free(s.poolSlot);
        this.ships.splice(i, 1);
        continue;
      }

      s.progress += dt * s.speed;
      if (s.progress >= 1) {
        s.progress -= 1;
        const prevGx = s.gx;
        const prevGz = s.gz;
        s.gx = s.targetGx;
        s.gz = s.targetGz;

        const laneChoices: Array<{ gx: number; gz: number }> = [];
        const waterChoices: Array<{ gx: number; gz: number }> = [];
        for (let d = 0; d < 4; d++) {
          const nx = s.gx + ORTHO_DIRS[d][0];
          const nz = s.gz + ORTHO_DIRS[d][1];
          if (!isValidCell(nx, nz) || !isWaterCell(heights, nx, nz)) continue;
          const idx = cellIndex(nx, nz);
          if (seaLanes && seaLanes[idx] !== SEA_LANE_NONE) {
            laneChoices.push({ gx: nx, gz: nz });
          } else if (heights[idx] < WATER_LEVEL - 0.38) {
            waterChoices.push({ gx: nx, gz: nz });
          }
        }
        const candidates =
          s.kind !== 'sailboat' && laneChoices.length > 0 ? laneChoices : waterChoices.length > 0 ? waterChoices : laneChoices;
        const forward = candidates.filter((c) => c.gx !== prevGx || c.gz !== prevGz);
        const pickPool = forward.length > 0 ? forward : candidates;
        if (pickPool.length > 0) {
          const next = pickPool[Math.floor(rand() * pickPool.length)];
          s.targetGx = next.gx;
          s.targetGz = next.gz;
        }
      }

      const a = cellToWorld(s.gx, s.gz);
      const b = cellToWorld(s.targetGx, s.targetGz);
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      s.x = a.x + dx * s.progress;
      s.z = a.z + dz * s.progress;
      s.y = WATER_LEVEL + 0.04;
      if (Math.hypot(dx, dz) > 0.05) {
        s.yaw = Math.atan2(dx, dz);
      }
    }
  }

  private stepPedestrians(
    dt: number,
    roads: Uint8Array,
    heights: Float32Array,
    facilities: ReadonlyArray<FacilityRecord>,
    population: number,
    pedCap: number,
    rand: () => number
  ): void {
    const parks = facilities.filter(
      (f) => f.type === 'small_park' || f.type === 'large_park' || f.type === 'botanical_plaza'
    );
    const desiredPeds =
      this.graph.edges.length === 0 && parks.length === 0
        ? 0
        : Math.min(
            pedCap,
            Math.round(population * 0.14 + parks.length * 6 + Math.min(20, this.graph.edges.length * 1.5))
          );

    this.pedSpawnAccumSec += dt;
    if (this.pedestrians.length < desiredPeds && this.pedSpawnAccumSec >= 0.12) {
      this.pedSpawnAccumSec = 0;
      const toSpawn = Math.min(4, desiredPeds - this.pedestrians.length);
      for (let s = 0; s < toSpawn; s++) {
        if (parks.length > 0 && (this.graph.edges.length === 0 || rand() < 0.35)) {
          const alloc = this.pedestrianPool.slots.alloc();
          if (!alloc) break;
          const pk = parks[Math.floor(rand() * parks.length)];
          const base = cellToWorld(pk.gx, pk.gz);
          const off = pk.footprint === 2 ? CELL_SIZE * 0.5 : 0;
          const angle = rand() * Math.PI * 2;
          const span = pk.footprint === 2 ? 0.62 : 0.32;
          const x = base.x + off + Math.cos(angle) * span;
          const z = base.z + off + Math.sin(angle) * span;
          const y = getCellHeight(heights, pk.gx, pk.gz) + 0.08;
          this.pedestrians.push({
            id: this.nextPedId++,
            poolSlot: alloc.slot,
            mode: 'park',
            gx: pk.gx,
            gz: pk.gz,
            targetGx: pk.gx,
            targetGz: pk.gz,
            progress: 0,
            speed: 0.42 + rand() * 0.25,
            sideSign: 1,
            parkCenterX: base.x + off,
            parkCenterZ: base.z + off,
            parkHalfSpan: span,
            angle,
            prevX: x,
            prevY: y,
            prevZ: z,
            prevYaw: angle + Math.PI / 2,
            x,
            y,
            z,
            yaw: angle + Math.PI / 2,
            colorVariant: Math.floor(rand() * 5),
          });
        } else if (this.graph.edges.length > 0) {
          const edge = this.graph.edges[Math.floor(rand() * this.graph.edges.length)];
          const ci = Math.floor(rand() * edge.cells.length);
          const c = edge.cells[ci];
          if (roads[cellIndex(c.gx, c.gz)] === ROAD_HIGHWAY) continue;
          const alloc = this.pedestrianPool.slots.alloc();
          if (!alloc) break;
          const neighbors: Array<{ gx: number; gz: number }> = [];
          for (let d = 0; d < 4; d++) {
            const nx = c.gx + ORTHO_DIRS[d][0];
            const nz = c.gz + ORTHO_DIRS[d][1];
            if (isValidCell(nx, nz) && roads[cellIndex(nx, nz)] !== ROAD_NONE && roads[cellIndex(nx, nz)] !== ROAD_HIGHWAY) {
              neighbors.push({ gx: nx, gz: nz });
            }
          }
          const target = neighbors.length > 0 ? neighbors[Math.floor(rand() * neighbors.length)] : c;
          const w = cellToWorld(c.gx, c.gz);
          const y = getCellHeight(heights, c.gx, c.gz) + 0.08;
          this.pedestrians.push({
            id: this.nextPedId++,
            poolSlot: alloc.slot,
            mode: 'road',
            gx: c.gx,
            gz: c.gz,
            targetGx: target.gx,
            targetGz: target.gz,
            progress: rand(),
            speed: 0.48 + rand() * 0.25,
            sideSign: rand() < 0.5 ? 1 : -1,
            parkCenterX: 0,
            parkCenterZ: 0,
            parkHalfSpan: 0,
            angle: 0,
            prevX: w.x,
            prevY: y,
            prevZ: w.z,
            prevYaw: 0,
            x: w.x,
            y,
            z: w.z,
            yaw: 0,
            colorVariant: Math.floor(rand() * 5),
          });
        }
      }
    }

    for (let i = 0; i < this.pedestrians.length; i++) {
      const p = this.pedestrians[i];
      if (p.mode === 'park') {
        p.angle = (p.angle + dt * p.speed * 0.85) % (Math.PI * 2);
        const r = p.parkHalfSpan * (0.72 + 0.25 * Math.sin(p.id + p.angle * 2));
        p.x = p.parkCenterX + Math.cos(p.angle) * r;
        p.z = p.parkCenterZ + Math.sin(p.angle) * r;
        p.y = getCellHeight(heights, p.gx, p.gz) + 0.08;
        p.yaw = Math.atan2(-Math.sin(p.angle), Math.cos(p.angle));
      } else {
        p.progress += dt * p.speed;
        if (p.progress >= 1) {
          p.progress -= 1;
          const prevGx = p.gx;
          const prevGz = p.gz;
          p.gx = p.targetGx;
          p.gz = p.targetGz;

          const choices: Array<{ gx: number; gz: number }> = [];
          for (let d = 0; d < 4; d++) {
            const nx = p.gx + ORTHO_DIRS[d][0];
            const nz = p.gz + ORTHO_DIRS[d][1];
            if (!isValidCell(nx, nz)) continue;
            const code = roads[cellIndex(nx, nz)];
            if (code === ROAD_NONE || code === ROAD_HIGHWAY) continue;
            choices.push({ gx: nx, gz: nz });
          }
          const forwardChoices = choices.filter((c) => c.gx !== prevGx || c.gz !== prevGz);
          const pool = forwardChoices.length > 0 ? forwardChoices : choices;
          if (pool.length > 0) {
            const next = pool[Math.floor(rand() * pool.length)];
            p.targetGx = next.gx;
            p.targetGz = next.gz;
          }
        }

        const a = cellToWorld(p.gx, p.gz);
        const b = cellToWorld(p.targetGx, p.targetGz);
        const rawDx = b.x - a.x;
        const rawDz = b.z - a.z;
        const len = Math.hypot(rawDx, rawDz) || 1;
        const dx = rawDx / len;
        const dz = rawDz / len;
        const rx = -dz;
        const rz = dx;
        const sidewalkOffset = 0.39 * p.sideSign;

        p.x = a.x + rawDx * p.progress + rx * sidewalkOffset;
        p.z = a.z + rawDz * p.progress + rz * sidewalkOffset;
        const cA = roads[cellIndex(p.gx, p.gz)];
        const cB = roads[cellIndex(p.targetGx, p.targetGz)];
        const yA = isBridgeCode(cA) ? WATER_LEVEL + 0.44 : getCellHeight(heights, p.gx, p.gz) + 0.085;
        const yB = isBridgeCode(cB) ? WATER_LEVEL + 0.44 : getCellHeight(heights, p.targetGx, p.targetGz) + 0.085;
        p.y = yA + (yB - yA) * p.progress;
        p.yaw = Math.atan2(dx, dz);
      }
    }
  }

  public getStats(): TrafficStatsSnapshot {
    const ratio = this.avgCommuteRatio;
    const commutePenalty = Math.max(
      0,
      Math.min(1, (ratio - 1.2) * 0.65 + Math.max(0, this.maxCongestion - 0.5) * 0.5)
    );
    return {
      activeVehicles: this.vehicles.length,
      activePedestrians: this.pedestrians.length,
      activeShips: this.ships.length,
      pathRequestsPerFrame: this.router.lastPathRequests,
      pathComputeMs: this.router.lastPathComputeMs,
      avgCommuteRatio: Number(ratio.toFixed(2)),
      commutePenalty: Number(commutePenalty.toFixed(2)),
      overloadedStreetCount: this.overloadedStreetCount,
      overloadedStreetCell: this.overloadedStreetCell,
      maxCongestion: Number(this.maxCongestion.toFixed(2)),
      edgeCount: this.graph.edges.length,
      nodeCount: this.graph.nodes.length,
    };
  }
}

// --- 3D Instanced Traffic, Pedestrian & Maritime Renderer ---

const CAR_PALETTE = PALETTE.cars;
const TRUCK_PALETTE = PALETTE.trucks;
const BUS_PALETTE = PALETTE.buses;
const SHIP_PALETTE = PALETTE.ships;
const PED_PALETTE = PALETTE.pedestrians;

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

function colorPart(geo: THREE.BufferGeometry, colorHex: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  g.computeVertexNormals();
  const count = g.attributes.position.count;
  const cols = new Float32Array(count * 3);
  const c = new THREE.Color(colorHex);
  for (let i = 0; i < count; i++) {
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.dispose();
  return g;
}

function vBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  colorHex: number
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y + h * 0.5, z);
  return colorPart(g, colorHex);
}

function vWheel(x: number, y: number, z: number, radius = 0.025, width = 0.022): THREE.BufferGeometry {
  const tire = new THREE.CylinderGeometry(radius, radius, width, 12);
  tire.rotateZ(Math.PI / 2);
  tire.translate(x, y + radius, z);
  const rim = new THREE.CylinderGeometry(radius * 0.54, radius * 0.54, width + 0.004, 12);
  rim.rotateZ(Math.PI / 2);
  rim.translate(x, y + radius, z);
  const merged = mergeGeometries([colorPart(tire, 0x20242a), colorPart(rim, 0x9aa4b0)], false);
  return merged;
}

function buildCarGeometry(): THREE.BufferGeometry {
  // Smooth contoured sedan side silhouette (Z is forward +Z, Y is up)
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-0.145, 0.022);
  bodyShape.lineTo(0.145, 0.022);
  bodyShape.quadraticCurveTo(0.156, 0.048, 0.146, 0.068);
  bodyShape.lineTo(0.088, 0.082);
  bodyShape.lineTo(0.042, 0.128);
  bodyShape.lineTo(-0.064, 0.128);
  bodyShape.lineTo(-0.118, 0.084);
  bodyShape.lineTo(-0.146, 0.072);
  bodyShape.quadraticCurveTo(-0.154, 0.046, -0.145, 0.022);

  const body = new THREE.ExtrudeGeometry(bodyShape, {
    depth: 0.144,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.008,
    bevelThickness: 0.008,
    curveSegments: 6,
  });
  body.translate(0, 0, -0.072);
  body.rotateY(-Math.PI / 2);

  // Sloped tinted cabin greenhouse
  const glassShape = new THREE.Shape();
  glassShape.moveTo(-0.098, 0.082);
  glassShape.lineTo(0.078, 0.082);
  glassShape.lineTo(0.038, 0.122);
  glassShape.lineTo(-0.06, 0.122);
  glassShape.closePath();

  const cabin = new THREE.ExtrudeGeometry(glassShape, {
    depth: 0.126,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.005,
    bevelThickness: 0.005,
    curveSegments: 4,
  });
  cabin.translate(0, 0, -0.063);
  cabin.rotateY(-Math.PI / 2);

  const parts: THREE.BufferGeometry[] = [
    colorPart(body, 0xffffff),
    colorPart(cabin, 0x36495e),
    // Side mirrors, front grille & rear spoiler accent
    vBox(0.022, 0.012, 0.014, -0.088, 0.078, 0.036, 0x2a333d),
    vBox(0.022, 0.012, 0.014, 0.088, 0.078, 0.036, 0x2a333d),
    vBox(0.082, 0.018, 0.01, 0, 0.036, 0.15, 0x20262e),
    vBox(0.12, 0.008, 0.022, 0, 0.086, -0.132, 0x252d36),
    // Subtle front headlights & rear taillights
    vBox(0.032, 0.014, 0.012, -0.048, 0.052, 0.15, 0xf8f3d4),
    vBox(0.032, 0.014, 0.012, 0.048, 0.052, 0.15, 0xf8f3d4),
    vBox(0.034, 0.014, 0.012, -0.048, 0.056, -0.15, 0xd94848),
    vBox(0.034, 0.014, 0.012, 0.048, 0.056, -0.15, 0xd94848),
    // 12-segment wheels + hubcaps
    vWheel(-0.078, 0, 0.092, 0.023, 0.022),
    vWheel(0.078, 0, 0.092, 0.023, 0.022),
    vWheel(-0.078, 0, -0.092, 0.023, 0.022),
    vWheel(0.078, 0, -0.092, 0.023, 0.022),
  ];
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function buildSuvGeometry(): THREE.BufferGeometry {
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-0.152, 0.028);
  bodyShape.lineTo(0.152, 0.028);
  bodyShape.lineTo(0.156, 0.078);
  bodyShape.lineTo(0.096, 0.092);
  bodyShape.lineTo(0.062, 0.145);
  bodyShape.lineTo(-0.125, 0.145);
  bodyShape.lineTo(-0.152, 0.088);
  bodyShape.closePath();

  const body = new THREE.ExtrudeGeometry(bodyShape, {
    depth: 0.154,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.008,
    bevelThickness: 0.008,
  });
  body.translate(0, 0, -0.077);
  body.rotateY(-Math.PI / 2);

  const glassShape = new THREE.Shape();
  glassShape.moveTo(-0.112, 0.094);
  glassShape.lineTo(0.086, 0.094);
  glassShape.lineTo(0.056, 0.138);
  glassShape.lineTo(-0.108, 0.138);
  glassShape.closePath();

  const cabin = new THREE.ExtrudeGeometry(glassShape, {
    depth: 0.136,
    bevelEnabled: true,
    bevelSegments: 1,
    steps: 1,
    bevelSize: 0.005,
    bevelThickness: 0.005,
  });
  cabin.translate(0, 0, -0.068);
  cabin.rotateY(-Math.PI / 2);

  const parts: THREE.BufferGeometry[] = [
    colorPart(body, 0xffffff),
    colorPart(cabin, 0x36495e),
    // Roof rack rails + spare tire on tailgate
    vBox(0.014, 0.012, 0.15, -0.055, 0.15, -0.02, 0x2a333d),
    vBox(0.014, 0.012, 0.15, 0.055, 0.15, -0.02, 0x2a333d),
    vBox(0.032, 0.016, 0.012, -0.052, 0.062, 0.156, 0xf8f3d4),
    vBox(0.032, 0.016, 0.012, 0.052, 0.062, 0.156, 0xf8f3d4),
    vBox(0.034, 0.016, 0.012, -0.052, 0.068, -0.156, 0xd94848),
    vBox(0.034, 0.016, 0.012, 0.052, 0.068, -0.156, 0xd94848),
    vWheel(-0.084, 0, 0.098, 0.027, 0.024),
    vWheel(0.084, 0, 0.098, 0.027, 0.024),
    vWheel(-0.084, 0, -0.098, 0.027, 0.024),
    vWheel(0.084, 0, -0.098, 0.027, 0.024),
  ];
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function buildBusGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    // Lower coach chassis + upper roof
    vBox(0.172, 0.072, 0.42, 0, 0.024, 0, 0xffffff),
    vBox(0.168, 0.028, 0.415, 0, 0.146, 0, 0xf1f5f9),
    // Tinted panoramic bus window wrap
    vBox(0.175, 0.056, 0.39, 0, 0.092, 0.008, 0x32475b),
    // Rooftop HVAC pods + illuminated route sign
    vBox(0.11, 0.02, 0.1, 0, 0.174, 0.07, 0xcbd5e1),
    vBox(0.11, 0.02, 0.1, 0, 0.174, -0.08, 0xcbd5e1),
    vBox(0.11, 0.018, 0.012, 0, 0.152, 0.21, 0xfbbf24),
    vBox(0.03, 0.014, 0.012, -0.056, 0.048, 0.212, 0xfef3c7),
    vBox(0.03, 0.014, 0.012, 0.056, 0.048, 0.212, 0xfef3c7),
    vWheel(-0.088, 0, 0.135, 0.026, 0.024),
    vWheel(0.088, 0, 0.135, 0.026, 0.024),
    vWheel(-0.088, 0, -0.135, 0.026, 0.024),
    vWheel(0.088, 0, -0.135, 0.026, 0.024),
  ];
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function buildTruckGeometry(): THREE.BufferGeometry {
  const cargoShape = new THREE.Shape();
  cargoShape.moveTo(-0.175, 0.042);
  cargoShape.lineTo(0.058, 0.042);
  cargoShape.lineTo(0.058, 0.168);
  cargoShape.lineTo(-0.175, 0.168);
  cargoShape.closePath();
  const cargo = new THREE.ExtrudeGeometry(cargoShape, {
    depth: 0.168,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.008,
    bevelThickness: 0.008,
  });
  cargo.translate(0, 0, -0.084);
  cargo.rotateY(-Math.PI / 2);

  // Rounded aerodynamic cab with roof deflector
  const cabShape = new THREE.Shape();
  cabShape.moveTo(0.068, 0.035);
  cabShape.lineTo(0.168, 0.035);
  cabShape.lineTo(0.172, 0.092);
  cabShape.lineTo(0.152, 0.145);
  cabShape.lineTo(0.068, 0.16);
  cabShape.closePath();
  const cab = new THREE.ExtrudeGeometry(cabShape, {
    depth: 0.152,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.007,
    bevelThickness: 0.007,
  });
  cab.translate(0, 0, -0.076);
  cab.rotateY(-Math.PI / 2);

  const parts: THREE.BufferGeometry[] = [
    colorPart(cargo, 0xffffff),
    colorPart(cab, 0xdbe2e8),
    vBox(0.142, 0.042, 0.016, 0, 0.092, 0.164, 0x3b4d5e),
    vBox(0.016, 0.08, 0.016, -0.08, 0.09, 0.062, 0x94a3b8),
    vBox(0.03, 0.014, 0.012, -0.052, 0.05, 0.172, 0xf8f3d4),
    vBox(0.03, 0.014, 0.012, 0.052, 0.05, 0.172, 0xf8f3d4),
    vWheel(-0.088, 0, 0.118, 0.026, 0.025),
    vWheel(0.088, 0, 0.118, 0.026, 0.025),
    vWheel(-0.088, 0, -0.065, 0.026, 0.025),
    vWheel(0.088, 0, -0.065, 0.026, 0.025),
    vWheel(-0.088, 0, -0.13, 0.026, 0.025),
    vWheel(0.088, 0, -0.13, 0.026, 0.025),
  ];
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function buildHeadlightGeometry(): THREE.BufferGeometry {
  const left = new THREE.PlaneGeometry(0.12, 0.28);
  left.rotateX(-Math.PI / 2);
  left.translate(-0.055, 0.03, 0.28);
  const right = new THREE.PlaneGeometry(0.12, 0.28);
  right.rotateX(-Math.PI / 2);
  right.translate(0.055, 0.03, 0.28);
  const merged = mergeGeometries([left, right], false);
  left.dispose();
  right.dispose();
  return merged;
}

function buildPedestrianGeometry(): THREE.BufferGeometry {
  const head = new THREE.SphereGeometry(0.026, 10, 8);
  head.translate(0, 0.156, 0);
  const hair = new THREE.SphereGeometry(0.027, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55);
  hair.translate(0, 0.159, -0.003);
  const parts: THREE.BufferGeometry[] = [
    // Jacket torso + backpack
    vBox(0.05, 0.064, 0.032, 0, 0.066, 0, 0xffffff),
    vBox(0.036, 0.044, 0.018, 0, 0.078, -0.022, 0x475569),
    // Two distinct arms
    vBox(0.014, 0.052, 0.016, -0.032, 0.07, 0.004, 0xffffff),
    vBox(0.014, 0.052, 0.016, 0.032, 0.07, -0.004, 0xffffff),
    // Two distinct legs & shoes
    vBox(0.02, 0.056, 0.022, -0.013, 0.01, 0.005, 0x334155),
    vBox(0.02, 0.056, 0.022, 0.013, 0.01, -0.005, 0x334155),
    vBox(0.02, 0.012, 0.028, -0.013, 0, 0.008, 0x1e293b),
    vBox(0.02, 0.012, 0.028, 0.013, 0, -0.002, 0x1e293b),
    colorPart(head, 0xf2d1b3),
    colorPart(hair, 0x3b2f2f),
  ];
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function buildCargoShipGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    // Lower hull + bow
    vBox(0.36, 0.14, 1.05, 0, 0.0, 0, 0x7c2d2d),
    vBox(0.38, 0.1, 1.08, 0, 0.12, 0, 0x334155),
    // Aft bridge superstructure
    vBox(0.32, 0.24, 0.24, 0, 0.22, -0.34, 0xf8fafc),
    vBox(0.36, 0.06, 0.16, 0, 0.38, -0.32, 0xe2e8f0),
    vBox(0.28, 0.04, 0.04, 0, 0.4, -0.23, 0x1e3a5f),
    vBox(0.06, 0.14, 0.06, 0, 0.44, -0.38, 0xd97706),
    // Stacked cargo containers (instance color tints main stack)
    vBox(0.28, 0.12, 0.26, 0, 0.22, 0.06, 0xffffff),
    vBox(0.26, 0.1, 0.24, 0, 0.22, 0.35, 0x3b82f6),
    vBox(0.24, 0.09, 0.22, 0, 0.34, 0.06, 0xeab308),
  ];
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function buildCruiseFerryGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    vBox(0.34, 0.13, 0.96, 0, 0.0, 0, 0x1e3a5f),
    vBox(0.32, 0.14, 0.78, 0, 0.13, -0.02, 0xf8fafc),
    vBox(0.28, 0.1, 0.62, 0, 0.27, -0.04, 0xf1f5f9),
    // Glass promenade band + upper funnel
    vBox(0.33, 0.045, 0.72, 0, 0.19, 0, 0x38bdf8),
    vBox(0.08, 0.14, 0.1, 0, 0.37, -0.18, 0xffffff),
    vBox(0.2, 0.02, 0.2, 0, 0.37, 0.12, 0x0ea5e9),
  ];
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function buildSailboatGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    vBox(0.14, 0.06, 0.34, 0, 0.0, 0, 0xffffff),
    vBox(0.11, 0.035, 0.18, 0, 0.06, -0.02, 0xe2e8f0),
    vBox(0.015, 0.34, 0.015, 0, 0.06, 0.02, 0x94a3b8),
    vBox(0.012, 0.25, 0.16, 0, 0.12, -0.05, 0xf8fafc),
    vBox(0.01, 0.2, 0.1, 0, 0.12, 0.08, 0x38bdf8),
  ];
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function createVehicleBlobShadowTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 4, half, half, half - 2);
  grad.addColorStop(0, 'rgba(12, 16, 26, 0.56)');
  grad.addColorStop(0.65, 'rgba(12, 16, 26, 0.28)');
  grad.addColorStop(1, 'rgba(12, 16, 26, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export class TrafficRenderer {
  public readonly group: THREE.Group;

  private carMesh: THREE.InstancedMesh;
  private suvMesh: THREE.InstancedMesh;
  private busMesh: THREE.InstancedMesh;
  private truckMesh: THREE.InstancedMesh;
  private cargoShipMesh: THREE.InstancedMesh;
  private cruiseFerryMesh: THREE.InstancedMesh;
  private sailboatMesh: THREE.InstancedMesh;
  private shadowMesh: THREE.InstancedMesh;
  private headlightMesh: THREE.InstancedMesh;
  private headlightMat: THREE.MeshBasicMaterial;
  private pedMesh: THREE.InstancedMesh;
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    scene.add(this.group);

    const vehicleMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.4,
      metalness: 0.22,
      flatShading: true,
    });

    const carGeo = buildCarGeometry();
    this.carMesh = new THREE.InstancedMesh(carGeo, vehicleMat, MAX_VEHICLES);
    this.carMesh.castShadow = true;
    this.carMesh.receiveShadow = true;
    this.carMesh.frustumCulled = false;
    this.carMesh.count = 0;

    const suvGeo = buildSuvGeometry();
    this.suvMesh = new THREE.InstancedMesh(suvGeo, vehicleMat, MAX_VEHICLES);
    this.suvMesh.castShadow = true;
    this.suvMesh.receiveShadow = true;
    this.suvMesh.frustumCulled = false;
    this.suvMesh.count = 0;

    const busGeo = buildBusGeometry();
    this.busMesh = new THREE.InstancedMesh(busGeo, vehicleMat, Math.max(64, Math.floor(MAX_VEHICLES / 3)));
    this.busMesh.castShadow = true;
    this.busMesh.receiveShadow = true;
    this.busMesh.frustumCulled = false;
    this.busMesh.count = 0;

    const truckGeo = buildTruckGeometry();
    this.truckMesh = new THREE.InstancedMesh(truckGeo, vehicleMat, MAX_VEHICLES);
    this.truckMesh.castShadow = true;
    this.truckMesh.receiveShadow = true;
    this.truckMesh.frustumCulled = false;
    this.truckMesh.count = 0;

    const cargoShipGeo = buildCargoShipGeometry();
    this.cargoShipMesh = new THREE.InstancedMesh(cargoShipGeo, vehicleMat, MAX_SHIPS);
    this.cargoShipMesh.castShadow = true;
    this.cargoShipMesh.receiveShadow = true;
    this.cargoShipMesh.frustumCulled = false;
    this.cargoShipMesh.count = 0;

    const cruiseGeo = buildCruiseFerryGeometry();
    this.cruiseFerryMesh = new THREE.InstancedMesh(cruiseGeo, vehicleMat, MAX_SHIPS);
    this.cruiseFerryMesh.castShadow = true;
    this.cruiseFerryMesh.receiveShadow = true;
    this.cruiseFerryMesh.frustumCulled = false;
    this.cruiseFerryMesh.count = 0;

    const sailGeo = buildSailboatGeometry();
    this.sailboatMesh = new THREE.InstancedMesh(sailGeo, vehicleMat, MAX_SHIPS);
    this.sailboatMesh.castShadow = true;
    this.sailboatMesh.receiveShadow = true;
    this.sailboatMesh.frustumCulled = false;
    this.sailboatMesh.count = 0;

    const hlGeo = buildHeadlightGeometry();
    this.headlightMat = new THREE.MeshBasicMaterial({
      color: PALETTE.headlightGlow,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.headlightMesh = new THREE.InstancedMesh(hlGeo, this.headlightMat, MAX_VEHICLES);
    this.headlightMesh.frustumCulled = false;
    this.headlightMesh.count = 0;
    this.headlightMesh.visible = false;

    const pedGeo = buildPedestrianGeometry();
    const pedMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      flatShading: true,
    });
    this.pedMesh = new THREE.InstancedMesh(pedGeo, pedMat, MAX_PEDESTRIANS);
    this.pedMesh.castShadow = false;
    this.pedMesh.frustumCulled = false;
    this.pedMesh.count = 0;

    const shadowGeo = new THREE.PlaneGeometry(0.28, 0.42);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowTex = createVehicleBlobShadowTexture();
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.shadowMesh = new THREE.InstancedMesh(shadowGeo, shadowMat, MAX_VEHICLES);
    this.shadowMesh.frustumCulled = false;
    this.shadowMesh.count = 0;
    this.shadowMesh.renderOrder = 2;

    this.group.add(
      this.shadowMesh,
      this.carMesh,
      this.suvMesh,
      this.busMesh,
      this.truckMesh,
      this.cargoShipMesh,
      this.cruiseFerryMesh,
      this.sailboatMesh,
      this.headlightMesh,
      this.pedMesh
    );
    this.disposables.push(
      vehicleMat,
      carGeo,
      suvGeo,
      busGeo,
      truckGeo,
      cargoShipGeo,
      cruiseGeo,
      sailGeo,
      hlGeo,
      this.headlightMat,
      pedGeo,
      pedMat,
      shadowGeo,
      shadowTex,
      shadowMat
    );
  }

  public sync(
    vehicles: ReadonlyArray<VehicleAgent>,
    pedestrians: ReadonlyArray<PedestrianAgent>,
    nightFactor: number,
    rainFactor: number,
    ships: ReadonlyArray<ShipAgent> = [],
    elapsedSec = 0,
    interpAlpha = 1
  ): void {
    const a = Math.max(0, Math.min(1, interpAlpha));
    let carCount = 0;
    let suvCount = 0;
    let busCount = 0;
    let truckCount = 0;
    let shadowCount = 0;
    let hlCount = 0;

    const hlStrength = Math.max(0, Math.min(1, nightFactor * 1.15 + rainFactor * 0.45 - 0.15));
    const showHeadlights = hlStrength > 0.02;
    this.headlightMesh.visible = showHeadlights;
    this.headlightMat.opacity = hlStrength * 0.42;

    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      if (v.waitingForRoute || v.route.length === 0) continue;

      const vx = a >= 0.999 ? v.x : v.prevX + (v.x - v.prevX) * a;
      const vy = a >= 0.999 ? v.y : v.prevY + (v.y - v.prevY) * a;
      const vz = a >= 0.999 ? v.z : v.prevZ + (v.z - v.prevZ) * a;
      const vyaw = a >= 0.999 ? v.yaw : lerpAngleRad(v.prevYaw, v.yaw, a);

      _dummy.position.set(vx, vy, vz);
      _dummy.rotation.set(0, vyaw, 0);
      _dummy.scale.setScalar(1);
      _dummy.updateMatrix();

      if (v.kind === 'truck') {
        if (truckCount < this.truckMesh.instanceMatrix.count) {
          this.truckMesh.setMatrixAt(truckCount, _dummy.matrix);
          _color.setHex(TRUCK_PALETTE[v.colorVariant % TRUCK_PALETTE.length]);
          this.truckMesh.setColorAt(truckCount, _color);
          truckCount++;
        }
      } else if (v.kind === 'bus') {
        if (busCount < this.busMesh.instanceMatrix.count) {
          this.busMesh.setMatrixAt(busCount, _dummy.matrix);
          _color.setHex(BUS_PALETTE[v.colorVariant % BUS_PALETTE.length]);
          this.busMesh.setColorAt(busCount, _color);
          busCount++;
        }
      } else if (v.kind === 'suv') {
        if (suvCount < this.suvMesh.instanceMatrix.count) {
          this.suvMesh.setMatrixAt(suvCount, _dummy.matrix);
          _color.setHex(CAR_PALETTE[v.colorVariant % CAR_PALETTE.length]);
          this.suvMesh.setColorAt(suvCount, _color);
          suvCount++;
        }
      } else {
        if (carCount < this.carMesh.instanceMatrix.count) {
          this.carMesh.setMatrixAt(carCount, _dummy.matrix);
          _color.setHex(CAR_PALETTE[v.colorVariant % CAR_PALETTE.length]);
          this.carMesh.setColorAt(carCount, _color);
          carCount++;
        }
      }

      if (shadowCount < this.shadowMesh.instanceMatrix.count) {
        _dummy.position.set(vx, vy - 0.004, vz);
        _dummy.rotation.set(0, vyaw, 0);
        _dummy.scale.set(
          v.kind === 'truck' || v.kind === 'bus' ? 1.18 : 1.0,
          1,
          v.kind === 'bus' ? 1.35 : v.kind === 'truck' ? 1.2 : 1.0
        );
        _dummy.updateMatrix();
        this.shadowMesh.setMatrixAt(shadowCount++, _dummy.matrix);
      }

      if (showHeadlights && hlCount < this.headlightMesh.instanceMatrix.count) {
        _dummy.position.set(vx, vy, vz);
        _dummy.rotation.set(0, vyaw, 0);
        _dummy.scale.setScalar(1);
        _dummy.updateMatrix();
        this.headlightMesh.setMatrixAt(hlCount++, _dummy.matrix);
      }
    }

    const commitColoredBatch = (mesh: THREE.InstancedMesh, count: number) => {
      mesh.count = count;
      mesh.visible = count > 0;
      if (count > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    };

    commitColoredBatch(this.carMesh, carCount);
    commitColoredBatch(this.suvMesh, suvCount);
    commitColoredBatch(this.busMesh, busCount);
    commitColoredBatch(this.truckMesh, truckCount);

    this.shadowMesh.count = shadowCount;
    this.shadowMesh.visible = shadowCount > 0;
    if (shadowCount > 0) this.shadowMesh.instanceMatrix.needsUpdate = true;

    this.headlightMesh.count = hlCount;
    this.headlightMesh.visible = showHeadlights && hlCount > 0;
    if (showHeadlights && hlCount > 0) this.headlightMesh.instanceMatrix.needsUpdate = true;

    // Ships with gentle wave pitch/roll bobbing & tick interpolation
    let cargoShipCount = 0;
    let cruiseCount = 0;
    let sailCount = 0;
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      const sx = a >= 0.999 ? s.x : s.prevX + (s.x - s.prevX) * a;
      const sy = a >= 0.999 ? s.y : s.prevY + (s.y - s.prevY) * a;
      const sz = a >= 0.999 ? s.z : s.prevZ + (s.z - s.prevZ) * a;
      const syaw = a >= 0.999 ? s.yaw : lerpAngleRad(s.prevYaw, s.yaw, a);
      const bob = Math.sin(elapsedSec * 1.4 + s.phase) * 0.025;
      const roll = Math.sin(elapsedSec * 1.1 + s.phase) * 0.04;
      _dummy.position.set(sx, sy + bob, sz);
      _dummy.rotation.set(0, syaw, roll);
      _dummy.scale.setScalar(1);
      _dummy.updateMatrix();
      if (s.kind === 'cargo_ship') {
        if (cargoShipCount < this.cargoShipMesh.instanceMatrix.count) {
          this.cargoShipMesh.setMatrixAt(cargoShipCount, _dummy.matrix);
          _color.setHex(SHIP_PALETTE[s.colorVariant % SHIP_PALETTE.length]);
          this.cargoShipMesh.setColorAt(cargoShipCount, _color);
          cargoShipCount++;
        }
      } else if (s.kind === 'cruise_ferry') {
        if (cruiseCount < this.cruiseFerryMesh.instanceMatrix.count) {
          this.cruiseFerryMesh.setMatrixAt(cruiseCount, _dummy.matrix);
          _color.setHex(SHIP_PALETTE[(s.colorVariant + 1) % SHIP_PALETTE.length]);
          this.cruiseFerryMesh.setColorAt(cruiseCount, _color);
          cruiseCount++;
        }
      } else if (sailCount < this.sailboatMesh.instanceMatrix.count) {
        this.sailboatMesh.setMatrixAt(sailCount, _dummy.matrix);
        _color.setHex(SHIP_PALETTE[s.colorVariant % SHIP_PALETTE.length]);
        this.sailboatMesh.setColorAt(sailCount, _color);
        sailCount++;
      }
    }
    commitColoredBatch(this.cargoShipMesh, cargoShipCount);
    commitColoredBatch(this.cruiseFerryMesh, cruiseCount);
    commitColoredBatch(this.sailboatMesh, sailCount);

    let pedCount = 0;
    for (let i = 0; i < pedestrians.length && pedCount < MAX_PEDESTRIANS; i++) {
      const p = pedestrians[i];
      const px = a >= 0.999 ? p.x : p.prevX + (p.x - p.prevX) * a;
      const py = a >= 0.999 ? p.y : p.prevY + (p.y - p.prevY) * a;
      const pz = a >= 0.999 ? p.z : p.prevZ + (p.z - p.prevZ) * a;
      const pyaw = a >= 0.999 ? p.yaw : lerpAngleRad(p.prevYaw, p.yaw, a);
      _dummy.position.set(px, py, pz);
      _dummy.rotation.set(0, pyaw, 0);
      _dummy.scale.setScalar(1);
      _dummy.updateMatrix();
      this.pedMesh.setMatrixAt(pedCount, _dummy.matrix);
      _color.setHex(PED_PALETTE[p.colorVariant % PED_PALETTE.length]);
      this.pedMesh.setColorAt(pedCount, _color);
      pedCount++;
    }
    commitColoredBatch(this.pedMesh, pedCount);
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
