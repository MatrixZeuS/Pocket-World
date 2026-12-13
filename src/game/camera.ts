import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  CAMERA_DAMPING,
  CAMERA_KEY_ROTATE_SPEED,
  CAMERA_MAX_DISTANCE,
  CAMERA_MAX_POLAR,
  CAMERA_MIN_DISTANCE,
  CAMERA_MIN_POLAR,
  CAMERA_PAN_SPEED,
  CAMERA_TERRAIN_CLEARANCE,
  CELL_SIZE,
  GRID_SIZE,
} from './constants';
import { getCellHeight, worldToCell } from './terrain';

const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _offset = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

export class CityCamera {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private domElement: HTMLElement;
  private keysPressed = new Set<string>();
  private shiftDown = false;
  private prevTwoFingerAngle: number | null = null;
  private cleanups: Array<() => void> = [];

  constructor(domElement: HTMLElement, aspect: number, isSoftwareGl: boolean) {
    this.domElement = domElement;
    this.camera = new THREE.PerspectiveCamera(42, aspect, 0.25, 480);
    // Warm aerial three-quarter view framing the valley & river
    this.camera.position.set(26, 24, 30);

    this.controls = new OrbitControls(this.camera, domElement);
    this.controls.target.set(0, 0.4, 0);
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = false; // pan along ground plane
    this.controls.enableDamping = !isSoftwareGl;
    this.controls.dampingFactor = CAMERA_DAMPING;
    this.controls.rotateSpeed = 0.72;
    this.controls.panSpeed = 0.85;
    this.controls.zoomSpeed = 0.95;
    this.controls.minDistance = CAMERA_MIN_DISTANCE;
    this.controls.maxDistance = CAMERA_MAX_DISTANCE;
    this.controls.minPolarAngle = CAMERA_MIN_POLAR;
    this.controls.maxPolarAngle = CAMERA_MAX_POLAR;
    this.controls.autoRotate = false;

    // Desktop: Right-drag orbits, Middle-drag (or Shift+Left) pans, Wheel zooms
    // Touch: 1-finger builds/zones (handled by InputController), 2-finger pan/rotate/zoom
    this.syncMouseButtons();
    this.controls.touches = {
      ONE: null,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };

    this.controls.update();
    this.bindControlsEvents();
  }

  private syncMouseButtons(): void {
    this.controls.mouseButtons = {
      LEFT: this.shiftDown ? THREE.MOUSE.PAN : null,
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: THREE.MOUSE.ROTATE,
    };
  }

  private bindControlsEvents(): void {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.key === 'Shift' && !this.shiftDown) {
        this.shiftDown = true;
        this.syncMouseButtons();
      }
      this.keysPressed.add(e.key.toLowerCase());
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift' && this.shiftDown) {
        this.shiftDown = false;
        this.syncMouseButtons();
      }
      this.keysPressed.delete(e.key.toLowerCase());
    };

    const onBlur = () => {
      this.keysPressed.clear();
      this.shiftDown = false;
      this.syncMouseButtons();
    };

    // 2-finger twist rotation alongside OrbitControls DOLLY_PAN for full pan/rotate/zoom on touch
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const dx = e.touches[1].clientX - e.touches[0].clientX;
        const dy = e.touches[1].clientY - e.touches[0].clientY;
        this.prevTwoFingerAngle = Math.atan2(dy, dx);
      } else {
        this.prevTwoFingerAngle = null;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && this.prevTwoFingerAngle !== null) {
        const dx = e.touches[1].clientX - e.touches[0].clientX;
        const dy = e.touches[1].clientY - e.touches[0].clientY;
        const angle = Math.atan2(dy, dx);
        let delta = angle - this.prevTwoFingerAngle;
        if (delta > Math.PI) delta -= Math.PI * 2;
        if (delta < -Math.PI) delta += Math.PI * 2;
        this.prevTwoFingerAngle = angle;

        if (Math.abs(delta) > 0.002 && Math.abs(delta) < 0.25) {
          this.rotateAroundTarget(-delta * 1.15);
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        this.prevTwoFingerAngle = null;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    this.domElement.addEventListener('touchstart', onTouchStart, { passive: true });
    this.domElement.addEventListener('touchmove', onTouchMove, { passive: true });
    this.domElement.addEventListener('touchend', onTouchEnd, { passive: true });

    this.cleanups.push(() => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      this.domElement.removeEventListener('touchstart', onTouchStart);
      this.domElement.removeEventListener('touchmove', onTouchMove);
      this.domElement.removeEventListener('touchend', onTouchEnd);
    });
  }

  private rotateAroundTarget(angleRad: number): void {
    _offset.copy(this.camera.position).sub(this.controls.target);
    const cos = Math.cos(angleRad);
    const sin = Math.sin(angleRad);
    const nx = _offset.x * cos - _offset.z * sin;
    const nz = _offset.x * sin + _offset.z * cos;
    _offset.x = nx;
    _offset.z = nz;
    this.camera.position.copy(this.controls.target).add(_offset);
  }

  public isShiftHeld(): boolean {
    return this.shiftDown;
  }

  public update(dt: number, heights: Float32Array): void {
    // WASD pan
    let panFwd = 0;
    let panRight = 0;
    if (this.keysPressed.has('w')) panFwd += 1;
    if (this.keysPressed.has('s')) panFwd -= 1;
    if (this.keysPressed.has('d')) panRight += 1;
    if (this.keysPressed.has('a')) panRight -= 1;

    if (panFwd !== 0 || panRight !== 0) {
      this.camera.getWorldDirection(_forward);
      _forward.y = 0;
      if (_forward.lengthSq() > 1e-5) {
        _forward.normalize();
      } else {
        _forward.set(0, 0, -1);
      }
      _right.crossVectors(_forward, _up).normalize();

      const distScale = Math.max(0.6, this.camera.position.distanceTo(this.controls.target) * 0.03);
      const step = CAMERA_PAN_SPEED * distScale * dt;
      const moveX = (_forward.x * panFwd + _right.x * panRight) * step;
      const moveZ = (_forward.z * panFwd + _right.z * panRight) * step;

      this.controls.target.x += moveX;
      this.controls.target.z += moveZ;
      this.camera.position.x += moveX;
      this.camera.position.z += moveZ;
    }

    // Q/E rotate
    let yawDelta = 0;
    if (this.keysPressed.has('q')) yawDelta += CAMERA_KEY_ROTATE_SPEED * dt;
    if (this.keysPressed.has('e')) yawDelta -= CAMERA_KEY_ROTATE_SPEED * dt;
    if (yawDelta !== 0) {
      this.rotateAroundTarget(yawDelta);
    }

    // Keep pan target bounded inside map region
    const bound = GRID_SIZE * CELL_SIZE * 0.54;
    const clampedTx = Math.max(-bound, Math.min(bound, this.controls.target.x));
    const clampedTz = Math.max(-bound, Math.min(bound, this.controls.target.z));
    if (clampedTx !== this.controls.target.x || clampedTz !== this.controls.target.z) {
      this.camera.position.x += clampedTx - this.controls.target.x;
      this.camera.position.z += clampedTz - this.controls.target.z;
      this.controls.target.x = clampedTx;
      this.controls.target.z = clampedTz;
    }

    this.controls.update();

    // Clamp camera strictly above terrain at camera's XZ position
    const camCell = worldToCell(this.camera.position.x, this.camera.position.z);
    const groundY = getCellHeight(heights, camCell.gx, camCell.gz);
    const minCamY = Math.max(0.2, groundY) + CAMERA_TERRAIN_CLEARANCE;
    if (this.camera.position.y < minCamY) {
      this.camera.position.y = minCamY;
    }
  }

  public getYawRad(): number {
    return Math.atan2(
      this.camera.position.x - this.controls.target.x,
      this.camera.position.z - this.controls.target.z
    );
  }

  public focusWorld(wx: number, wz: number): void {
    const bound = GRID_SIZE * CELL_SIZE * 0.54;
    const tx = Math.max(-bound, Math.min(bound, wx));
    const tz = Math.max(-bound, Math.min(bound, wz));
    const dx = tx - this.controls.target.x;
    const dz = tz - this.controls.target.z;
    this.controls.target.x = tx;
    this.controls.target.z = tz;
    this.camera.position.x += dx;
    this.camera.position.z += dz;
    this.controls.update();
  }

  public resetView(): void {
    this.controls.target.set(0, 0.4, 0);
    this.camera.position.set(26, 24, 30);
    this.controls.update();
  }

  public setShowcaseFraming(): void {
    this.controls.target.set(0, 1.0, -2.5);
    this.camera.position.set(19.5, 14.2, 24.5);
    this.controls.update();
  }

  public orbitShowcase(dt: number): void {
    this.rotateAroundTarget(0.055 * dt);
    this.controls.update();
  }

  public resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  public dispose(): void {
    this.cleanups.forEach((fn) => fn());
    this.cleanups = [];
    this.controls.dispose();
  }
}
