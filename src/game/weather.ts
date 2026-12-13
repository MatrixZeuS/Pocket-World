import * as THREE from 'three';
import type { AssetManager } from './assetManager';
import { estimateTextureGpuBytes } from './assetManager';
import { PALETTE, WeatherType } from './constants';

const RAIN_STREAK_COUNT = 420;
const RAIN_RIPPLE_COUNT = 84;
const CLOUD_COUNT = 28;
const AMBIENT_PARTICLE_COUNT = 52;
const CONFETTI_COUNT = 64;
const SPARKLE_COUNT = 24;

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _topDay = new THREE.Color(PALETTE.skyDayZenith);
const _topNight = new THREE.Color(PALETTE.skyNightZenith);
const _topRain = new THREE.Color(PALETTE.skyOvercast);
const _topCol = new THREE.Color();

interface RainDropState {
  ox: number;
  oy: number;
  oz: number;
  speed: number;
}

interface RippleState {
  x: number;
  z: number;
  age: number;
  life: number;
}

interface CloudState {
  x: number;
  y: number;
  z: number;
  speed: number;
  scaleX: number;
  scaleY: number;
  col: number;
  row: number;
}

interface AmbientState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rot: number;
  rotSpeed: number;
  scale: number;
}

interface BurstParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  rot: number;
  rotSpeed: number;
  scale: number;
  colorHex: number;
}

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uTopColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uBottomColor;
  varying vec3 vWorldDir;
  void main() {
    float h = clamp(vWorldDir.y, -1.0, 1.0);
    vec3 col = h >= 0.0
      ? mix(uHorizonColor, uTopColor, pow(h, 0.55))
      : mix(uHorizonColor, uBottomColor, clamp(-h * 2.5, 0.0, 1.0));
    gl_FragColor = vec4(col, 1.0);
  }
`;

function paintCloudAtlas(canvas: HTMLCanvasElement, assets: AssetManager | null): void {
  const w = canvas.width;
  const h = canvas.height;
  const cellW = w / 4;
  const cellH = h / 2;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  for (let i = 0; i < 8; i++) {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const x0 = col * cellW;
    const y0 = row * cellH;
    const id = `sky-cloud-0${i + 1}`;
    const tex = assets
      ? assets.getTextureOrFallback(id, 'cloud', i)
      : null;
    const img = tex?.image as CanvasImageSource | undefined;
    if (img) {
      ctx.drawImage(img, x0 + 2, y0 + 2, cellW - 4, cellH - 4);
    } else {
      const g = ctx.createRadialGradient(
        x0 + cellW * 0.5,
        y0 + cellH * 0.52,
        cellW * 0.08,
        x0 + cellW * 0.5,
        y0 + cellH * 0.52,
        cellW * 0.36
      );
      g.addColorStop(0, 'rgba(255, 253, 248, 0.92)');
      g.addColorStop(1, 'rgba(255, 253, 248, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x0 + cellW * 0.5, y0 + cellH * 0.52, cellW * 0.36, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

export class WeatherAndSkyRenderer {
  public readonly group: THREE.Group;

  private skyMesh: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;

  private starsMesh: THREE.Mesh;
  private starsMat: THREE.MeshBasicMaterial;
  private sunMesh: THREE.Mesh;
  private sunMat: THREE.MeshBasicMaterial;
  private moonMesh: THREE.Mesh;
  private moonMat: THREE.MeshBasicMaterial;

  private cloudCanvas: HTMLCanvasElement;
  private cloudTex: THREE.CanvasTexture;
  private cloudMat: THREE.MeshBasicMaterial;
  private cloudMesh: THREE.InstancedMesh;
  private clouds: CloudState[] = [];

  private rainMesh: THREE.InstancedMesh;
  private rainMat: THREE.MeshBasicMaterial;
  private drops: RainDropState[] = [];

  private rippleMesh: THREE.InstancedMesh;
  private rippleMat: THREE.MeshBasicMaterial;
  private ripples: RippleState[] = [];

  private ambientMesh: THREE.InstancedMesh;
  private ambientMat: THREE.MeshBasicMaterial;
  private ambientParticles: AmbientState[] = [];
  private ambientTextures: {
    petal: THREE.Texture | null;
    leaf: THREE.Texture | null;
    snow: THREE.Texture | null;
  } = { petal: null, leaf: null, snow: null };
  private activeAmbientMode: 'petal' | 'leaf' | 'snow' = 'petal';

  private confettiMesh: THREE.InstancedMesh;
  private confettiMat: THREE.MeshBasicMaterial;
  private confetti: BurstParticle[] = [];

  private sparkleMesh: THREE.InstancedMesh;
  private sparkleMat: THREE.MeshBasicMaterial;
  private sparkles: BurstParticle[] = [];

  public rainFactor = 0;
  public fogFactor = 0;

  private disposables: Array<{ dispose: () => void }> = [];

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    scene.add(this.group);

    // 1. Smooth sky gradient dome (zenith to horizon)
    const skyGeo = new THREE.SphereGeometry(320, 28, 16);
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uTopColor: { value: new THREE.Color(PALETTE.skyDayZenith) },
        uHorizonColor: { value: new THREE.Color(PALETTE.skyDayHorizon) },
        uBottomColor: { value: new THREE.Color(PALETTE.skyDayHorizon).multiplyScalar(0.84) },
      },
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    this.skyMesh.renderOrder = -12;
    this.group.add(this.skyMesh);

    // 2. Night stars sphere layer
    const starsGeo = new THREE.SphereGeometry(300, 20, 12);
    this.starsMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.starsMesh = new THREE.Mesh(starsGeo, this.starsMat);
    this.starsMesh.renderOrder = -11;
    this.group.add(this.starsMesh);

    // 3. Sun & Moon billboards
    const celGeo = new THREE.PlaneGeometry(1, 1);
    this.sunMat = new THREE.MeshBasicMaterial({
      color: 0xfff8e6,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      fog: false,
    });
    this.sunMesh = new THREE.Mesh(celGeo, this.sunMat);
    this.sunMesh.scale.setScalar(42);
    this.sunMesh.renderOrder = -9;
    this.group.add(this.sunMesh);

    this.moonMat = new THREE.MeshBasicMaterial({
      color: 0xeaf2ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    this.moonMesh = new THREE.Mesh(celGeo, this.moonMat);
    this.moonMesh.scale.setScalar(22);
    this.moonMesh.renderOrder = -9;
    this.group.add(this.moonMesh);

    // 4. 1-draw-call InstancedMesh billboard clouds (4x2 atlas)
    this.cloudCanvas = document.createElement('canvas');
    this.cloudCanvas.width = 1024;
    this.cloudCanvas.height = 512;
    paintCloudAtlas(this.cloudCanvas, null);
    this.cloudTex = new THREE.CanvasTexture(this.cloudCanvas);
    this.cloudTex.colorSpace = THREE.SRGBColorSpace;
    this.cloudTex.needsUpdate = true;

    const cloudGeo = new THREE.PlaneGeometry(1, 1);
    const atlasOffsets = new Float32Array(CLOUD_COUNT * 2);
    for (let i = 0; i < CLOUD_COUNT; i++) {
      const col = i % 4;
      const row = Math.floor(i / 4) % 2;
      this.clouds.push({
        x: (Math.random() - 0.5) * 210,
        y: 22 + (i % 6) * 2.5 + Math.random() * 1.6,
        z: (Math.random() - 0.5) * 190,
        speed: 0.45 + (i % 4) * 0.18,
        scaleX: 10.5 + (i % 3) * 3.8,
        scaleY: 6.8 + (i % 3) * 2.1,
        col,
        row,
      });
      atlasOffsets[i * 2] = col * 0.25;
      // flipY=true -> row 0 is top half (v in [0.5..1.0])
      atlasOffsets[i * 2 + 1] = row === 0 ? 0.5 : 0.0;
    }
    cloudGeo.setAttribute('aCloudOffset', new THREE.InstancedBufferAttribute(atlasOffsets, 2));

    this.cloudMat = new THREE.MeshBasicMaterial({
      map: this.cloudTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    });
    this.cloudMat.onBeforeCompile = (shader) => {
      shader.vertexShader =
        'attribute vec2 aCloudOffset;\nvarying vec2 vCloudUv;\n' +
        shader.vertexShader.replace(
          '#include <uv_vertex>',
          `#include <uv_vertex>
           vCloudUv = vec2(uv.x * 0.25 + aCloudOffset.x, uv.y * 0.5 + aCloudOffset.y);`
        );
      shader.fragmentShader =
        'varying vec2 vCloudUv;\n' +
        shader.fragmentShader.replace(
          '#include <map_fragment>',
          `#ifdef USE_MAP
             vec4 sampledDiffuseColor = texture2D( map, vCloudUv );
             diffuseColor *= sampledDiffuseColor;
           #endif`
        );
    };

    this.cloudMesh = new THREE.InstancedMesh(cloudGeo, this.cloudMat, CLOUD_COUNT);
    this.cloudMesh.frustumCulled = false;
    this.cloudMesh.renderOrder = -6;
    this.group.add(this.cloudMesh);

    // 5. Textured Rain Streaks
    const rainGeo = new THREE.PlaneGeometry(0.14, 0.92);
    this.rainMat = new THREE.MeshBasicMaterial({
      color: 0xd9ecfa,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.rainMesh = new THREE.InstancedMesh(rainGeo, this.rainMat, RAIN_STREAK_COUNT);
    this.rainMesh.frustumCulled = false;
    this.rainMesh.visible = false;
    this.group.add(this.rainMesh);

    for (let i = 0; i < RAIN_STREAK_COUNT; i++) {
      this.drops.push({
        ox: (Math.random() - 0.5) * 42,
        oy: Math.random() * 20,
        oz: (Math.random() - 0.5) * 42,
        speed: 17 + Math.random() * 6,
      });
    }

    // 6. Expanding Rain Ripples
    const rippleGeo = new THREE.RingGeometry(0.08, 0.125, 14);
    rippleGeo.rotateX(-Math.PI / 2);
    this.rippleMat = new THREE.MeshBasicMaterial({
      color: 0xeaf6ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.rippleMesh = new THREE.InstancedMesh(rippleGeo, this.rippleMat, RAIN_RIPPLE_COUNT);
    this.rippleMesh.frustumCulled = false;
    this.rippleMesh.visible = false;
    this.group.add(this.rippleMesh);

    for (let i = 0; i < RAIN_RIPPLE_COUNT; i++) {
      this.ripples.push({
        x: (Math.random() - 0.5) * 34,
        z: (Math.random() - 0.5) * 34,
        age: Math.random() * 0.9,
        life: 0.7 + Math.random() * 0.45,
      });
    }

    // 7. Ambient drifting petals / leaves / snowflakes
    const ambGeo = new THREE.PlaneGeometry(0.28, 0.28);
    this.ambientMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ambientMesh = new THREE.InstancedMesh(ambGeo, this.ambientMat, AMBIENT_PARTICLE_COUNT);
    this.ambientMesh.frustumCulled = false;
    this.ambientMesh.count = 0;
    this.ambientMesh.renderOrder = 4;
    this.group.add(this.ambientMesh);

    for (let i = 0; i < AMBIENT_PARTICLE_COUNT; i++) {
      this.ambientParticles.push({
        x: (Math.random() - 0.5) * 34,
        y: 1.5 + Math.random() * 9,
        z: (Math.random() - 0.5) * 34,
        vx: 0.35 + Math.random() * 0.4,
        vy: -(0.35 + Math.random() * 0.45),
        vz: (Math.random() - 0.5) * 0.25,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 1.8,
        scale: 0.7 + Math.random() * 0.55,
      });
    }

    // 8. Milestone confetti + sparkle bursts
    const burstGeo = new THREE.PlaneGeometry(0.36, 0.36);
    this.confettiMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.confettiMesh = new THREE.InstancedMesh(burstGeo, this.confettiMat, CONFETTI_COUNT);
    this.confettiMesh.frustumCulled = false;
    this.confettiMesh.count = 0;
    this.confettiMesh.renderOrder = 5;
    this.group.add(this.confettiMesh);

    this.sparkleMat = new THREE.MeshBasicMaterial({
      color: 0xfff3b8,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.sparkleMesh = new THREE.InstancedMesh(burstGeo, this.sparkleMat, SPARKLE_COUNT);
    this.sparkleMesh.frustumCulled = false;
    this.sparkleMesh.count = 0;
    this.sparkleMesh.renderOrder = 5;
    this.group.add(this.sparkleMesh);

    this.disposables.push(
      skyGeo,
      this.skyMat,
      starsGeo,
      this.starsMat,
      celGeo,
      this.sunMat,
      this.moonMat,
      this.cloudTex,
      cloudGeo,
      this.cloudMat,
      rainGeo,
      this.rainMat,
      rippleGeo,
      this.rippleMat,
      ambGeo,
      this.ambientMat,
      burstGeo,
      this.confettiMat,
      this.sparkleMat
    );
  }

  public applyAssetTextures(assets: AssetManager): void {
    const cfg = assets.getQualityConfig();
    const targetW = cfg.enabled && !cfg.prefer512 ? 1024 : 512;
    const targetH = targetW / 2;
    if (this.cloudCanvas.width !== targetW) {
      this.cloudCanvas.width = targetW;
      this.cloudCanvas.height = targetH;
    }
    paintCloudAtlas(this.cloudCanvas, assets);
    this.cloudTex.anisotropy = cfg.anisotropy;
    this.cloudTex.needsUpdate = true;
    assets.registerSubsystemGpuUsage(
      'sky-cloud-atlas',
      1,
      estimateTextureGpuBytes(targetW, targetH, true)
    );

    const starsTex = assets.getTextureOrFallback('sky-stars-layer', 'stars');
    starsTex.wrapS = THREE.RepeatWrapping;
    starsTex.wrapT = THREE.RepeatWrapping;
    starsTex.repeat.set(3, 2);
    this.starsMat.map = starsTex;
    this.starsMat.needsUpdate = true;

    this.sunMat.map = assets.getTextureOrFallback('sky-sun-glow', 'sun');
    this.sunMat.needsUpdate = true;

    this.moonMat.map = assets.getTextureOrFallback('sky-moon', 'moon');
    this.moonMat.needsUpdate = true;

    this.rainMat.map = assets.getTextureOrFallback('vfx-rain-streak', 'rain');
    this.rainMat.needsUpdate = true;

    this.ambientTextures = {
      petal: assets.getTextureOrFallback('vfx-petal', 'petal'),
      leaf: assets.getTextureOrFallback('vfx-leaf', 'leaf'),
      snow: assets.getTextureOrFallback('vfx-snow-flake', 'snow'),
    };
    this.ambientMat.map = this.ambientTextures[this.activeAmbientMode];
    this.ambientMat.needsUpdate = true;

    this.confettiMat.map = assets.getTextureOrFallback('vfx-confetti-piece', 'confetti');
    this.confettiMat.needsUpdate = true;

    this.sparkleMat.map = assets.getTextureOrFallback('vfx-sparkle', 'sparkle');
    this.sparkleMat.needsUpdate = true;
  }

  public triggerMilestoneCelebration(wx: number, wy: number, wz: number): void {
    const palette = [0xf472b6, 0x60a5fa, 0xfbbf24, 0x34d399, 0xe879f9, 0xfb7185];
    for (let i = 0; i < CONFETTI_COUNT; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 2.2 + Math.random() * 4.5;
      this.confetti.push({
        x: wx + (Math.random() - 0.5) * 4,
        y: wy + 1.4 + Math.random() * 2,
        z: wz + (Math.random() - 0.5) * 4,
        vx: Math.cos(a) * spd,
        vy: 3.8 + Math.random() * 4.2,
        vz: Math.sin(a) * spd,
        age: 0,
        life: 2.2 + Math.random() * 1.1,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 8,
        scale: 0.75 + Math.random() * 0.65,
        colorHex: palette[i % palette.length],
      });
    }
    while (this.confetti.length > CONFETTI_COUNT) this.confetti.shift();

    for (let i = 0; i < SPARKLE_COUNT; i++) {
      const a = (i / SPARKLE_COUNT) * Math.PI * 2;
      const r = 1.5 + Math.random() * 4.5;
      this.sparkles.push({
        x: wx + Math.cos(a) * r,
        y: wy + 1.2 + Math.random() * 3.5,
        z: wz + Math.sin(a) * r,
        vx: Math.cos(a) * 0.8,
        vy: 1.2 + Math.random() * 1.4,
        vz: Math.sin(a) * 0.8,
        age: 0,
        life: 1.4 + Math.random() * 0.8,
        rot: Math.random() * Math.PI,
        rotSpeed: 2.5,
        scale: 0.8 + Math.random() * 0.7,
        colorHex: 0xffe896,
      });
    }
    while (this.sparkles.length > SPARKLE_COUNT) this.sparkles.shift();
  }

  public update(
    dt: number,
    weather: WeatherType,
    targetX: number,
    targetZ: number,
    horizonColor: THREE.Color,
    nightFactor: number,
    reducedMotion: boolean,
    cameraQuaternion?: THREE.Quaternion,
    sunDirection?: THREE.Vector3,
    month = 5
  ): { rainFactor: number; fogFactor: number } {
    const targetRain = weather === 'rain' ? 1 : 0;
    const targetFog = weather === 'fog' ? 1 : weather === 'rain' ? 0.35 : 0;

    const damp = 1 - Math.exp(-dt * 2.2);
    this.rainFactor += (targetRain - this.rainFactor) * damp;
    this.fogFactor += (targetFog - this.fogFactor) * damp;
    if (Math.abs(targetRain - this.rainFactor) < 0.004) this.rainFactor = targetRain;
    if (Math.abs(targetFog - this.fogFactor) < 0.004) this.fogFactor = targetFog;

    // 1. Sky dome + Stars
    _topCol
      .copy(_topDay)
      .lerp(_topRain, this.rainFactor * 0.75 + this.fogFactor * 0.35)
      .lerp(_topNight, nightFactor);

    this.skyMat.uniforms.uTopColor.value.copy(_topCol);
    this.skyMat.uniforms.uHorizonColor.value.copy(horizonColor);
    this.skyMat.uniforms.uBottomColor.value.copy(horizonColor).multiplyScalar(0.84);
    this.skyMesh.position.set(targetX, 0, targetZ);

    const starVis = Math.max(0, (nightFactor - 0.25) / 0.75) * (1 - Math.max(this.rainFactor * 0.85, this.fogFactor * 0.7));
    this.starsMesh.visible = starVis > 0.02;
    this.starsMat.opacity = starVis * 0.88;
    this.starsMesh.position.set(targetX, 0, targetZ);
    if (!reducedMotion && this.starsMesh.visible) {
      this.starsMesh.rotation.y += dt * 0.006;
    }

    // 2. Sun & Moon billboards
    if (cameraQuaternion) {
      this.sunMesh.quaternion.copy(cameraQuaternion);
      this.moonMesh.quaternion.copy(cameraQuaternion);
    }
    const sx = sunDirection?.x ?? 0.65;
    const sy = sunDirection?.y ?? 0.62;
    const sz = sunDirection?.z ?? 0.35;
    const sunVis = Math.max(0, 1 - nightFactor * 1.45) * (1 - this.rainFactor * 0.75 - this.fogFactor * 0.55);
    this.sunMesh.visible = sunVis > 0.02;
    this.sunMat.opacity = Math.max(0, sunVis) * 0.92;
    this.sunMesh.position.set(targetX + sx * 240, Math.max(-14, sy * 240), targetZ + sz * 240);

    const moonVis = Math.max(0, (nightFactor - 0.15) / 0.85) * (1 - this.rainFactor * 0.75 - this.fogFactor * 0.5);
    this.moonMesh.visible = moonVis > 0.02;
    this.moonMat.opacity = Math.max(0, moonVis) * 0.9;
    this.moonMesh.position.set(
      targetX - sx * 230,
      Math.max(40, -sy * 115 + 110),
      targetZ - sz * 230
    );

    // 3. Drifting Billboard Clouds (1 draw call)
    const motionDt = reducedMotion ? 0 : dt;
    const cloudBrightness = 1 - nightFactor * 0.58 - this.rainFactor * 0.28;
    this.cloudMat.color.setRGB(
      cloudBrightness,
      cloudBrightness * (1 - nightFactor * 0.05),
      cloudBrightness * (1 + nightFactor * 0.08)
    );
    this.cloudMat.opacity = 0.76 * (1 - this.fogFactor * 0.25);

    for (let i = 0; i < CLOUD_COUNT; i++) {
      const c = this.clouds[i];
      c.x += c.speed * motionDt;
      if (c.x > 105) c.x = -105;
      _dummy.position.set(targetX + c.x, c.y, targetZ + c.z);
      if (cameraQuaternion) {
        _dummy.quaternion.copy(cameraQuaternion);
      } else {
        _dummy.rotation.set(0, 0, 0);
      }
      _dummy.scale.set(c.scaleX, c.scaleY, 1);
      _dummy.updateMatrix();
      this.cloudMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.cloudMesh.instanceMatrix.needsUpdate = true;

    // 4. Rain Streaks & Surface Ripples
    const showRain = this.rainFactor > 0.02;
    this.rainMesh.visible = showRain;
    this.rippleMesh.visible = showRain;

    if (showRain) {
      this.rainMat.opacity = this.rainFactor * 0.52;
      this.rippleMat.opacity = this.rainFactor * 0.42;

      for (let i = 0; i < RAIN_STREAK_COUNT; i++) {
        const d = this.drops[i];
        d.oy -= d.speed * motionDt;
        d.ox -= 1.6 * motionDt;
        if (d.oy < 0.05) {
          d.oy = 18 + Math.random() * 4;
          d.ox = (Math.random() - 0.5) * 42;
          d.oz = (Math.random() - 0.5) * 42;
        }
        _dummy.position.set(targetX + d.ox, d.oy, targetZ + d.oz);
        if (cameraQuaternion) {
          _dummy.quaternion.copy(cameraQuaternion);
          _dummy.rotateZ(0.08);
        } else {
          _dummy.rotation.set(0, 0, 0.12);
        }
        _dummy.scale.set(1, 0.75 + this.rainFactor * 0.45, 1);
        _dummy.updateMatrix();
        this.rainMesh.setMatrixAt(i, _dummy.matrix);
      }
      this.rainMesh.instanceMatrix.needsUpdate = true;

      for (let i = 0; i < RAIN_RIPPLE_COUNT; i++) {
        const rp = this.ripples[i];
        rp.age += motionDt;
        if (rp.age >= rp.life) {
          rp.age = 0;
          rp.x = targetX + (Math.random() - 0.5) * 32;
          rp.z = targetZ + (Math.random() - 0.5) * 32;
        }
        const t = rp.age / rp.life;
        const scale = 0.45 + t * 2.3;
        _dummy.position.set(rp.x, 0.06, rp.z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(scale * (1 - t * 0.25), 1, scale * (1 - t * 0.25));
        _dummy.updateMatrix();
        this.rippleMesh.setMatrixAt(i, _dummy.matrix);
      }
      this.rippleMesh.instanceMatrix.needsUpdate = true;
    }

    // 5. Calm Seasonal Ambient Petals / Leaves / Snowflakes
    const desiredMode: 'petal' | 'leaf' | 'snow' =
      month === 12 || month <= 2 ? 'snow' : month >= 9 ? 'leaf' : 'petal';
    if (desiredMode !== this.activeAmbientMode) {
      this.activeAmbientMode = desiredMode;
      const tex = this.ambientTextures[desiredMode];
      if (tex) {
        this.ambientMat.map = tex;
        this.ambientMat.needsUpdate = true;
      }
    }
    const showAmbient = !reducedMotion && this.rainFactor < 0.45;
    this.ambientMesh.visible = showAmbient;
    if (showAmbient) {
      let aCount = 0;
      const fallMult = desiredMode === 'snow' ? 0.65 : 1.0;
      for (let i = 0; i < AMBIENT_PARTICLE_COUNT; i++) {
        const p = this.ambientParticles[i];
        p.x += p.vx * dt;
        p.y += p.vy * fallMult * dt;
        p.z += p.vz * dt;
        p.rot += p.rotSpeed * dt;
        if (p.y < 0.2) {
          p.y = 8 + Math.random() * 4;
          p.x = (Math.random() - 0.5) * 34;
          p.z = (Math.random() - 0.5) * 34;
        }
        _dummy.position.set(targetX + p.x, p.y, targetZ + p.z);
        if (cameraQuaternion) {
          _dummy.quaternion.copy(cameraQuaternion);
          _dummy.rotateZ(p.rot);
        } else {
          _dummy.rotation.set(0, 0, p.rot);
        }
        _dummy.scale.setScalar(p.scale);
        _dummy.updateMatrix();
        this.ambientMesh.setMatrixAt(aCount++, _dummy.matrix);
      }
      this.ambientMesh.count = aCount;
      this.ambientMesh.instanceMatrix.needsUpdate = true;
    }

    // 6. Milestone Confetti & Sparkle Burst
    let cCount = 0;
    for (let i = this.confetti.length - 1; i >= 0; i--) {
      const c = this.confetti[i];
      c.age += Math.max(dt, 0.008);
      if (c.age >= c.life) {
        this.confetti.splice(i, 1);
        continue;
      }
      c.vy -= 4.2 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.z += c.vz * dt;
      c.vx *= Math.pow(0.4, dt);
      c.vz *= Math.pow(0.4, dt);
      c.rot += c.rotSpeed * dt;
      const fade = c.age > c.life * 0.7 ? (1 - c.age / c.life) / 0.3 : 1;
      _dummy.position.set(c.x, Math.max(0.2, c.y), c.z);
      if (cameraQuaternion) {
        _dummy.quaternion.copy(cameraQuaternion);
        _dummy.rotateZ(c.rot);
      } else {
        _dummy.rotation.set(0, 0, c.rot);
      }
      _dummy.scale.setScalar(Math.max(0.05, c.scale * fade));
      _dummy.updateMatrix();
      this.confettiMesh.setMatrixAt(cCount, _dummy.matrix);
      _color.setHex(c.colorHex);
      this.confettiMesh.setColorAt(cCount, _color);
      cCount++;
    }
    this.confettiMesh.count = cCount;
    this.confettiMesh.visible = cCount > 0;
    if (cCount > 0) {
      this.confettiMesh.instanceMatrix.needsUpdate = true;
      if (this.confettiMesh.instanceColor) this.confettiMesh.instanceColor.needsUpdate = true;
    }

    let sCount = 0;
    for (let i = this.sparkles.length - 1; i >= 0; i--) {
      const sp = this.sparkles[i];
      sp.age += Math.max(dt, 0.008);
      if (sp.age >= sp.life) {
        this.sparkles.splice(i, 1);
        continue;
      }
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.z += sp.vz * dt;
      sp.rot += sp.rotSpeed * dt;
      const pulse = Math.sin((sp.age / sp.life) * Math.PI);
      _dummy.position.set(sp.x, sp.y, sp.z);
      if (cameraQuaternion) {
        _dummy.quaternion.copy(cameraQuaternion);
        _dummy.rotateZ(sp.rot);
      } else {
        _dummy.rotation.set(0, 0, sp.rot);
      }
      _dummy.scale.setScalar(Math.max(0.05, sp.scale * pulse * 1.3));
      _dummy.updateMatrix();
      this.sparkleMesh.setMatrixAt(sCount++, _dummy.matrix);
    }
    this.sparkleMesh.count = sCount;
    this.sparkleMesh.visible = sCount > 0;
    if (sCount > 0) {
      this.sparkleMesh.instanceMatrix.needsUpdate = true;
    }

    return { rainFactor: this.rainFactor, fogFactor: this.fogFactor };
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
