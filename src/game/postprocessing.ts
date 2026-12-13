import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

const GradeVignetteTiltShiftShader = {
  uniforms: {
    tDiffuse: { value: null },
    uEnableTiltShift: { value: 0.0 },
    uFocusY: { value: 0.48 },
    uFocusBand: { value: 0.2 },
    uBlurAmount: { value: 0.0024 },
    uAspect: { value: 1.5 },
    uSaturation: { value: 1.15 },
    uNightFactor: { value: 0.0 },
    uVignetteStrength: { value: 0.09 },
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
    uniform float uNightFactor;
    uniform float uVignetteStrength;
    varying vec2 vUv;

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 rgb = base.rgb;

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
          rgb = accum;
        }
      }

      // Crisp sunlit day / cool-night color grade + micro-contrast S-curve
      vec3 dayTint = vec3(1.02, 1.02, 0.99);
      vec3 nightTint = vec3(0.90, 0.96, 1.09);
      rgb *= mix(dayTint, nightTint, clamp(uNightFactor, 0.0, 1.0));

      float luma = dot(rgb, vec3(0.299, 0.587, 0.114));
      float sat = uEnableTiltShift > 0.5 ? 1.2 : uSaturation;
      rgb = mix(vec3(luma), rgb, sat);
      rgb = mix(rgb, rgb * rgb * (3.0 - 2.0 * clamp(rgb, 0.0, 1.0)), 0.14);

      // Soft cinematic edge vignette (keeps center crisp and UI clear)
      vec2 centered = (vUv - 0.5) * vec2(1.0, 0.92);
      float vigDist = length(centered);
      float vig = 1.0 - smoothstep(0.45, 0.98, vigDist) * uVignetteStrength;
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

    composer.addPass(renderPass);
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
      this.lastPostMs = performance.now() - t0;
      this.activePassesLabel = this.isSoftwareGl ? 'Direct (SW)' : 'Direct';
      return;
    }

    this.ensureComposer();
    if (!this.composer || !this.bloomPass || !this.gradePass || !this.ssaoPass) {
      this.renderer.render(this.scene, this.camera);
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

    this.gradePass.uniforms.uEnableTiltShift.value = useTiltShift ? 1.0 : 0.0;
    this.gradePass.uniforms.uNightFactor.value = options.nightFactor;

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
