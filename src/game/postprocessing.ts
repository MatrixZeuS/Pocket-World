import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

export const COLOR_GRADE_CONFIG = {
  enabledOnLow: false,
  saturationBoost: 1.15, // +15% saturation (target +10% to +15%)
  contrast: 1.16,
  contrastPivot: 0.56,
  warmHighlights: 0xfff0d4,
  coolShadows: 0xcce0ff,
  splitToneStrength: 0.28,
  vignetteStrength: 0.14,
  vignetteStart: 0.44,
  vignetteEnd: 0.98,
} as const;

const GradeVignetteTiltShiftShader = {
  uniforms: {
    tDiffuse: { value: null },
    uEnableTiltShift: { value: 0.0 },
    uFocusY: { value: 0.48 },
    uFocusBand: { value: 0.2 },
    uBlurAmount: { value: 0.0024 },
    uAspect: { value: 1.5 },
    uSaturation: { value: COLOR_GRADE_CONFIG.saturationBoost },
    uContrast: { value: COLOR_GRADE_CONFIG.contrast },
    uContrastPivot: { value: COLOR_GRADE_CONFIG.contrastPivot },
    uWarmHighlights: { value: new THREE.Color(COLOR_GRADE_CONFIG.warmHighlights) },
    uCoolShadows: { value: new THREE.Color(COLOR_GRADE_CONFIG.coolShadows) },
    uSplitToneStrength: { value: COLOR_GRADE_CONFIG.splitToneStrength },
    uNightFactor: { value: 0.0 },
    uVignetteStrength: { value: COLOR_GRADE_CONFIG.vignetteStrength },
    uVignetteStart: { value: COLOR_GRADE_CONFIG.vignetteStart },
    uVignetteEnd: { value: COLOR_GRADE_CONFIG.vignetteEnd },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uEnableTiltShift;
    uniform float uFocusY;
    uniform float uFocusBand;
    uniform float uBlurAmount;
    uniform float uAspect;
    uniform float uSaturation;
    uniform float uContrast;
    uniform float uContrastPivot;
    uniform vec3 uWarmHighlights;
    uniform vec3 uCoolShadows;
    uniform float uSplitToneStrength;
    uniform float uNightFactor;
    uniform float uVignetteStrength;
    uniform float uVignetteStart;
    uniform float uVignetteEnd;
    varying vec2 vUv;

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 rgb = max(base.rgb, vec3(0.0));

      if (uEnableTiltShift > 0.5) {
        float dist = max(0.0, abs(vUv.y - uFocusY) - uFocusBand);
        float radius = clamp(dist * 3.1, 0.0, 1.0) * uBlurAmount;
        if (radius > 0.0001) {
          vec2 offX = vec2(radius / max(0.5, uAspect), 0.0);
          vec2 offY = vec2(0.0, radius);
          vec3 accum = rgb * 0.28;
          accum += texture2D(tDiffuse, vUv + offX).rgb * 0.12;
          accum += texture2D(tDiffuse, vUv - offX).rgb * 0.12;
          accum += texture2D(tDiffuse, vUv + offY).rgb * 0.12;
          accum += texture2D(tDiffuse, vUv - offY).rgb * 0.12;
          accum += texture2D(tDiffuse, vUv + offX + offY).rgb * 0.06;
          accum += texture2D(tDiffuse, vUv - offX + offY).rgb * 0.06;
          accum += texture2D(tDiffuse, vUv + offX - offY).rgb * 0.06;
          accum += texture2D(tDiffuse, vUv - offX - offY).rgb * 0.06;
          rgb = max(accum, vec3(0.0));
        }
      }

      // Split-tone: cool shadows & warm highlights (subtle night cool shift preserved)
      float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
      float shadowW = 1.0 - smoothstep(0.06, 0.42, luma);
      float highlightW = smoothstep(0.32, 0.95, luma);
      vec3 splitTint = mix(vec3(1.0), uCoolShadows, shadowW * uSplitToneStrength);
      splitTint *= mix(vec3(1.0), uWarmHighlights, highlightW * uSplitToneStrength * (1.0 - uNightFactor * 0.6));
      vec3 nightTint = mix(vec3(1.0), vec3(0.88, 0.94, 1.08), clamp(uNightFactor, 0.0, 1.0));
      rgb *= splitTint * nightTint;

      // Saturation boost (+10-15%)
      float postLuma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
      float sat = uEnableTiltShift > 0.5 ? min(1.22, uSaturation + 0.04) : uSaturation;
      rgb = mix(vec3(postLuma), rgb, sat);

      // Gentle contrast touch around mid-high linear pivot (adds depth to midtones without blowing out highlights)
      float pivot = max(0.05, uContrastPivot);
      vec3 contrasted = pivot * pow(max(rgb / pivot, vec3(1e-5)), vec3(uContrast));
      rgb = mix(rgb, contrasted, 0.72);

      // Light edge vignette
      vec2 centered = (vUv - 0.5) * vec2(1.0, 0.92);
      float vigDist = length(centered);
      float vig = 1.0 - smoothstep(uVignetteStart, uVignetteEnd, vigDist) * uVignetteStrength;
      rgb *= vig;

      gl_FragColor = vec4(max(rgb, vec3(0.0)), base.a);
    }
  `,
};

export interface PostProcessingRenderOptions {
  miniatureLook: boolean;
  allowPost: boolean;
  allowNightBloom: boolean;
  allowSsao: boolean;
  nightFactor: number;
  rainFactor: number;
}

export class CityPostProcessing {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private isSoftwareGl: boolean;

  private composer: EffectComposer | null = null;
  private msaaTarget: THREE.WebGLRenderTarget | null = null;
  private renderPass: RenderPass | null = null;
  private ssaoPass: SSAOPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private gradePass: ShaderPass | null = null;
  private smaaPass: SMAAPass | null = null;
  private outputPass: OutputPass | null = null;

  private width = 1;
  private height = 1;
  private usesMsaa = false;

  public lastPostMs = 0;
  public lastSceneDrawCalls = 0;
  public lastSceneTriangles = 0;
  public activePassesLabel = 'Direct';

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    isSoftwareGl: boolean
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.isSoftwareGl = isSoftwareGl;
  }

  private ensureComposer(): void {
    if (this.composer || this.isSoftwareGl) return;

    const isWebGL2 = this.renderer.capabilities.isWebGL2;
    this.usesMsaa = isWebGL2;
    const samples = isWebGL2 ? Math.min(4, this.renderer.capabilities.maxSamples || 4) : 0;

    const renderTarget = new THREE.WebGLRenderTarget(this.width, this.height, {
      type: THREE.HalfFloatType,
      samples,
    });
    this.msaaTarget = renderTarget;

    const composer = new EffectComposer(this.renderer, renderTarget);
    const renderPass = new RenderPass(this.scene, this.camera);

    // Half-resolution SSAO (enabled only on High desktop via allowSsao)
    const halfW = Math.max(1, Math.floor(this.width * 0.5));
    const halfH = Math.max(1, Math.floor(this.height * 0.5));
    const ssaoPass = new SSAOPass(this.scene, this.camera, halfW, halfH, 16);
    ssaoPass.kernelRadius = 0.54;
    ssaoPass.minDistance = 0.001;
    ssaoPass.maxDistance = 0.082;
    ssaoPass.enabled = false;

    // Exclude transparent non-alphaTested overlays/FX quads from SSAO normal buffer (cached every 30 frames)
    const ssaoInternal = ssaoPass as unknown as {
      overrideVisibility?: () => void;
    };
    if (typeof ssaoInternal.overrideVisibility === 'function') {
      const origOverride = ssaoInternal.overrideVisibility.bind(ssaoPass);
      const cachedTransparent: THREE.Object3D[] = [];
      let cacheCountdown = 0;
      ssaoInternal.overrideVisibility = () => {
        origOverride();
        if (cacheCountdown <= 0) {
          cachedTransparent.length = 0;
          cacheCountdown = 30;
          this.scene.traverse((obj) => {
            const mat = (obj as THREE.Mesh).material;
            if (
              mat &&
              !Array.isArray(mat) &&
              mat.transparent &&
              !(mat as THREE.MeshStandardMaterial).alphaTest
            ) {
              cachedTransparent.push(obj);
            }
          });
        } else {
          cacheCountdown--;
        }
        for (let i = 0; i < cachedTransparent.length; i++) {
          cachedTransparent[i].visible = false;
        }
      };
    }

    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(this.width, this.height),
      0.24,
      0.38,
      0.9
    );
    bloomPass.enabled = false;

    const gradePass = new ShaderPass(GradeVignetteTiltShiftShader);
    gradePass.uniforms.uAspect.value = this.width / Math.max(1, this.height);

    const outputPass = new OutputPass();

    // Captures true main-scene draw calls & triangles right after RenderPass before post passes reset renderer.info
    const statsProbe = new Pass();
    statsProbe.needsSwap = false;
    statsProbe.render = (renderer) => {
      this.lastSceneDrawCalls = renderer.info.render.calls;
      this.lastSceneTriangles = renderer.info.render.triangles;
    };

    composer.addPass(renderPass);
    composer.addPass(statsProbe);
    composer.addPass(ssaoPass);
    composer.addPass(bloomPass);
    composer.addPass(gradePass);

    let smaaPass: SMAAPass | null = null;
    if (!this.usesMsaa) {
      smaaPass = new SMAAPass(this.width, this.height);
      composer.addPass(smaaPass);
    }

    composer.addPass(outputPass);
    composer.setPixelRatio(this.renderer.getPixelRatio());
    composer.setSize(this.width, this.height);

    this.composer = composer;
    this.renderPass = renderPass;
    this.ssaoPass = ssaoPass;
    this.bloomPass = bloomPass;
    this.gradePass = gradePass;
    this.smaaPass = smaaPass;
    this.outputPass = outputPass;
  }

  public resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    if (this.composer) {
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(this.width, this.height);
      if (this.ssaoPass) {
        const pr = this.renderer.getPixelRatio();
        this.ssaoPass.setSize(
          Math.max(1, Math.floor((this.width * pr) * 0.5)),
          Math.max(1, Math.floor((this.height * pr) * 0.5))
        );
      }
      if (this.gradePass) {
        this.gradePass.uniforms.uAspect.value = this.width / Math.max(1, this.height);
      }
      if (this.bloomPass) {
        this.bloomPass.resolution.set(this.width, this.height);
      }
      if (this.smaaPass) {
        const pr = this.renderer.getPixelRatio();
        this.smaaPass.setSize(Math.floor(this.width * pr), Math.floor(this.height * pr));
      }
    }
  }

  public render(options: PostProcessingRenderOptions): void {
    const t0 = performance.now();

    if (this.isSoftwareGl || !options.allowPost) {
      this.renderer.render(this.scene, this.camera);
      this.lastSceneDrawCalls = this.renderer.info.render.calls;
      this.lastSceneTriangles = this.renderer.info.render.triangles;
      this.lastPostMs = performance.now() - t0;
      this.activePassesLabel = this.isSoftwareGl ? 'Direct (SW)' : 'Direct';
      return;
    }

    this.ensureComposer();
    if (!this.composer || !this.bloomPass || !this.gradePass || !this.ssaoPass) {
      this.renderer.render(this.scene, this.camera);
      this.lastSceneDrawCalls = this.renderer.info.render.calls;
      this.lastSceneTriangles = this.renderer.info.render.triangles;
      this.lastPostMs = performance.now() - t0;
      this.activePassesLabel = 'Direct';
      return;
    }

    const useSsao = options.allowSsao;
    const bloomDrive = Math.max(options.nightFactor, options.rainFactor * 0.35, 0.25);
    const useBloom = options.allowNightBloom;
    const useTiltShift = options.miniatureLook;

    this.ssaoPass.enabled = useSsao;
    this.bloomPass.enabled = useBloom;
    this.bloomPass.strength = 0.08 + 0.24 * Math.min(1, bloomDrive * 1.15);

    this.gradePass.enabled = options.allowPost || COLOR_GRADE_CONFIG.enabledOnLow;
    this.gradePass.uniforms.uEnableTiltShift.value = useTiltShift ? 1.0 : 0.0;
    this.gradePass.uniforms.uNightFactor.value = options.nightFactor;
    this.gradePass.uniforms.uSaturation.value = COLOR_GRADE_CONFIG.saturationBoost;
    this.gradePass.uniforms.uContrast.value = COLOR_GRADE_CONFIG.contrast;
    this.gradePass.uniforms.uContrastPivot.value = COLOR_GRADE_CONFIG.contrastPivot;
    this.gradePass.uniforms.uSplitToneStrength.value = COLOR_GRADE_CONFIG.splitToneStrength;
    this.gradePass.uniforms.uVignetteStrength.value = COLOR_GRADE_CONFIG.vignetteStrength;

    const tags: string[] = [this.usesMsaa ? 'MSAA' : 'SMAA'];
    if (useSsao) tags.push('SSAO(1/2)');
    if (useBloom) tags.push('Bloom');
    tags.push(useTiltShift ? 'Grade+TiltShift' : 'Grade+Vig');
    this.activePassesLabel = tags.join(' · ');

    this.composer.render();
    this.lastPostMs = performance.now() - t0;
  }

  public dispose(): void {
    this.bloomPass?.dispose();
    if (this.ssaoPass) {
      (this.ssaoPass as unknown as { dispose?: () => void }).dispose?.();
    }
    this.gradePass?.dispose();
    this.smaaPass?.dispose();
    this.outputPass?.dispose();
    this.msaaTarget?.dispose();
    this.composer?.dispose();
    this.composer = null;
    this.msaaTarget = null;
    this.renderPass = null;
    this.ssaoPass = null;
    this.bloomPass = null;
    this.gradePass = null;
    this.smaaPass = null;
    this.outputPass = null;
  }
}
