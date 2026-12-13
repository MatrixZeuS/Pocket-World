import * as THREE from 'three';
import { CityCamera } from './camera';
import { FacilityType } from './facilities';
import { RoadPathMode, RoadToolMode } from './roads';
import { TerrainRenderer, isValidCell, worldToCell } from './terrain';
import { ZonePaintMode, ZoneType } from './zones';

export type DockCategory =
  | 'select'
  | 'zones'
  | 'roads'
  | 'sea_lanes'
  | 'electricity'
  | 'water'
  | 'garbage'
  | 'healthcare'
  | 'fire'
  | 'police'
  | 'education'
  | 'transit'
  | 'parks'
  | 'landmarks'
  | 'bulldoze'
  | 'info';

export function isFacilityDockCategory(cat: DockCategory): boolean {
  return (
    cat === 'electricity' ||
    cat === 'water' ||
    cat === 'garbage' ||
    cat === 'healthcare' ||
    cat === 'fire' ||
    cat === 'police' ||
    cat === 'education' ||
    cat === 'transit' ||
    cat === 'parks' ||
    cat === 'landmarks'
  );
}

export interface ActiveToolState {
  category: DockCategory;
  roadMode: RoadToolMode;
  roadPathMode: RoadPathMode;
  roadUpgradeMode: boolean;
  zoneType: ZoneType;
  zonePaintMode: ZonePaintMode;
  brushSize: number;
  facilityType: FacilityType;
}

export interface InputCallbacks {
  onFirstGesture: () => void;
  onHoverCell: (cell: { gx: number; gz: number } | null) => void;
  onPointerScreenPos?: (pos: { x: number; y: number } | null) => void;
  onDragUpdate: (
    startCell: { gx: number; gz: number },
    endCell: { gx: number; gz: number },
    isNewStroke: boolean
  ) => void;
  onDragCommit: (startCell: { gx: number; gz: number }, endCell: { gx: number; gz: number }) => void;
  onDragCancel: () => void;
  onInspectCell: (cell: { gx: number; gz: number }) => void;
  onPlaceFacility: (cell: { gx: number; gz: number }) => void;
}

export class CityInputController {
  private domElement: HTMLElement;
  private camera: CityCamera;
  private terrainRenderer: TerrainRenderer;
  private callbacks: InputCallbacks;

  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private lastHoverMs = 0;

  private isEnabled = false;
  private activeTool: ActiveToolState = {
    category: 'select',
    roadMode: 'street',
    roadPathMode: 'l_shaped',
    roadUpgradeMode: false,
    zoneType: 'res_low',
    zonePaintMode: 'brush',
    brushSize: 1,
    facilityType: 'coal_plant',
  };

  private activePointerId: number | null = null;
  private isDragging = false;
  private dragStartCell: { gx: number; gz: number } | null = null;
  private dragCurrentCell: { gx: number; gz: number } | null = null;

  private tapPointerId: number | null = null;
  private tapStartX = 0;
  private tapStartY = 0;
  private tapKind: 'info' | 'facility' | null = null;

  private cleanups: Array<() => void> = [];

  constructor(
    domElement: HTMLElement,
    camera: CityCamera,
    terrainRenderer: TerrainRenderer,
    callbacks: InputCallbacks
  ) {
    this.domElement = domElement;
    this.camera = camera;
    this.terrainRenderer = terrainRenderer;
    this.callbacks = callbacks;
    this.bindEvents();
  }

  public setEnabled(enabled: boolean): void {
    this.isEnabled = enabled;
    if (!enabled) {
      this.cancelActiveDrag();
    }
  }

  public setToolState(state: ActiveToolState): void {
    this.activeTool = { ...state };
    this.cancelActiveDrag();
  }

  public cancelActiveDrag(): void {
    const releaseId = this.activePointerId ?? this.tapPointerId;
    if (releaseId !== null) {
      try {
        if (this.domElement.hasPointerCapture(releaseId)) {
          this.domElement.releasePointerCapture(releaseId);
        }
      } catch {
        // Ignore if pointer capture already released
      }
    }
    this.tapPointerId = null;
    this.tapKind = null;
    if (!this.isDragging && this.activePointerId === null) return;
    this.isDragging = false;
    this.activePointerId = null;
    this.dragStartCell = null;
    this.dragCurrentCell = null;
    this.callbacks.onDragCancel();
  }

  private raycastCell(clientX: number, clientY: number): { gx: number; gz: number } | null {
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera.camera);

    const point = this.terrainRenderer.raycastTerrain(this.raycaster);
    if (!point) return null;
    const { gx, gz } = worldToCell(point.x, point.z);
    if (!isValidCell(gx, gz)) return null;
    return { gx, gz };
  }

  private bindEvents(): void {
    const canvas = this.domElement;

    const capturePointer = (pointerId: number) => {
      try {
        canvas.setPointerCapture(pointerId);
      } catch {
        // Ignore synthetic or non-capturable pointer events
      }
    };

    const releasePointer = (pointerId: number) => {
      try {
        if (canvas.hasPointerCapture(pointerId)) {
          canvas.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore if pointer capture already released
      }
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    const onPointerDown = (e: PointerEvent) => {
      this.callbacks.onFirstGesture();
      if (!this.isEnabled) return;

      if (e.pointerType === 'mouse') {
        if (e.button !== 0 || e.shiftKey || this.camera.isShiftHeld()) {
          return;
        }
      }

      if (
        (this.activePointerId !== null && e.pointerId !== this.activePointerId) ||
        (this.tapPointerId !== null && e.pointerId !== this.tapPointerId)
      ) {
        this.cancelActiveDrag();
        return;
      }

      const cell = this.raycastCell(e.clientX, e.clientY);
      if (!cell) return;

      this.callbacks.onPointerScreenPos?.({ x: e.clientX, y: e.clientY });
      this.callbacks.onHoverCell(cell);

      if (this.activeTool.category === 'info' || this.activeTool.category === 'select') {
        this.tapPointerId = e.pointerId;
        this.tapStartX = e.clientX;
        this.tapStartY = e.clientY;
        this.tapKind = 'info';
        capturePointer(e.pointerId);
        return;
      }

      if (isFacilityDockCategory(this.activeTool.category)) {
        this.tapPointerId = e.pointerId;
        this.tapStartX = e.clientX;
        this.tapStartY = e.clientY;
        this.tapKind = 'facility';
        capturePointer(e.pointerId);
        return;
      }

      this.activePointerId = e.pointerId;
      this.isDragging = true;
      this.dragStartCell = { ...cell };
      this.dragCurrentCell = { ...cell };
      capturePointer(e.pointerId);
      this.callbacks.onDragUpdate(this.dragStartCell, this.dragCurrentCell, true);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!this.isEnabled) return;

      if (this.isDragging && e.pointerId === this.activePointerId && this.dragStartCell) {
        this.callbacks.onPointerScreenPos?.({ x: e.clientX, y: e.clientY });
        const cell = this.raycastCell(e.clientX, e.clientY);
        if (!cell) return;
        if (
          this.dragCurrentCell &&
          cell.gx === this.dragCurrentCell.gx &&
          cell.gz === this.dragCurrentCell.gz
        ) {
          return;
        }
        this.dragCurrentCell = { ...cell };
        this.callbacks.onHoverCell(cell);
        this.callbacks.onDragUpdate(this.dragStartCell, this.dragCurrentCell, false);
        return;
      }

      const now = performance.now();
      if (now - this.lastHoverMs < 30) return;
      this.lastHoverMs = now;
      const cell = this.raycastCell(e.clientX, e.clientY);
      this.callbacks.onPointerScreenPos?.(cell ? { x: e.clientX, y: e.clientY } : null);
      this.callbacks.onHoverCell(cell);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (this.tapPointerId !== null && e.pointerId === this.tapPointerId) {
        const dist = Math.hypot(e.clientX - this.tapStartX, e.clientY - this.tapStartY);
        const kind = this.tapKind;
        this.tapPointerId = null;
        this.tapKind = null;
        releasePointer(e.pointerId);
        if (dist <= 10) {
          const cell = this.raycastCell(e.clientX, e.clientY);
          if (cell) {
            if (kind === 'info') {
              this.callbacks.onInspectCell(cell);
            } else if (kind === 'facility') {
              this.callbacks.onPlaceFacility(cell);
            }
          }
        }
        return;
      }

      if (!this.isDragging || e.pointerId !== this.activePointerId) return;
      const start = this.dragStartCell;
      const end = this.raycastCell(e.clientX, e.clientY) ?? this.dragCurrentCell ?? start;
      this.isDragging = false;
      this.activePointerId = null;
      this.dragStartCell = null;
      this.dragCurrentCell = null;
      releasePointer(e.pointerId);
      if (start && end) {
        this.callbacks.onDragCommit(start, end);
      }
    };

    const onPointerCancel = (e: PointerEvent) => {
      releasePointer(e.pointerId);
      if (e.pointerId === this.tapPointerId) {
        this.tapPointerId = null;
        this.tapKind = null;
      }
      if (this.isDragging && e.pointerId === this.activePointerId) {
        this.cancelActiveDrag();
      }
    };

    const onPointerLeave = () => {
      if (!this.isDragging) {
        this.callbacks.onPointerScreenPos?.(null);
        this.callbacks.onHoverCell(null);
      }
    };

    canvas.addEventListener('contextmenu', onContextMenu);
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    canvas.addEventListener('pointerleave', onPointerLeave);

    this.cleanups.push(() => {
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('pointerleave', onPointerLeave);
    });
  }

  public dispose(): void {
    this.cleanups.forEach((fn) => fn());
    this.cleanups = [];
  }
}
