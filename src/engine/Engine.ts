import * as THREE from 'three';
import { vertexShader, fragmentShader } from './shaders';
import type { StudioState, LookParams } from './types';
import type { TargetData } from './target';
import { hash01, hashGauss } from './random';
import { computeColors, hexToRgb01 } from './colors';

THREE.ColorManagement.enabled = false;

export interface FrameRect {
  x: number; // 캔버스 CSS px 기준
  y: number;
  w: number;
  h: number;
}

export interface GpuLimits {
  maxTexture: number;
  maxRenderbuffer: number;
  maxViewport: [number, number];
}

export function hasWebGL2(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
}

export class Engine {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(30, 1, 0.01, 200);
  material: THREE.RawShaderMaterial;
  geometry: THREE.InstancedBufferGeometry | null = null;
  mesh: THREE.Mesh | null = null;
  target: TargetData | null = null;
  count = 0;
  seed = 0;
  limits: GpuLimits;
  private rt: THREE.WebGLRenderTarget | null = null;
  private colorKey = '';

  constructor(public canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const vp = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
    this.limits = {
      maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      maxRenderbuffer: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
      maxViewport: [vp[0], vp[1]],
    };
    this.material = new THREE.RawShaderMaterial({
      vertexShader,
      fragmentShader,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
        uTime: { value: 0 },
        uStart: { value: 0.8 },
        uEnd: { value: 3 },
        uStagger: { value: 0.9 },
        uScatter: { value: 2 },
        uDepth: { value: 2 },
        uDriftSpeed: { value: 0.3 },
        uTurb: { value: 0.1 },
        uBend: { value: 0.5 },
        uArrive: { value: 2 },
        uFloatRatio: { value: 0 },
        uFloatRange: { value: 0.12 },
        uFloatSpeed: { value: 0.4 },
        uFloatRise: { value: 0.8 },
        uSizePx: { value: 2.5 },
        uSizeVar: { value: 0.4 },
        uSizeScale: { value: 1 },
        uRefDist: { value: 5 },
        uViewport: { value: new THREE.Vector2(1, 1) },
        uOpacity: { value: 1 },
      },
    });
  }

  /** 소스·입자 수·시드가 바뀔 때만 호출 (rAF 마다 호출하지 않음) */
  setTarget(td: TargetData, count: number, seed: number) {
    this.target = td;
    this.count = count;
    this.seed = seed;
    const spawn = new Float32Array(count * 3);
    const arc = new Float32Array(count * 3);
    const rnd = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      // 산개: 단위 타원체 안, 서로 다른 깊이
      const gx = hashGauss(i, seed, 10),
        gy = hashGauss(i, seed, 11),
        gz = hashGauss(i, seed, 12);
      const len = Math.hypot(gx, gy, gz) || 1;
      const rad = Math.pow(hash01(i, seed, 13), 0.42);
      spawn[i * 3] = (gx / len) * rad;
      spawn[i * 3 + 1] = (gy / len) * rad;
      spawn[i * 3 + 2] = (gz / len) * rad;
      arc[i * 3] = hashGauss(i, seed, 20);
      arc[i * 3 + 1] = hashGauss(i, seed, 21);
      arc[i * 3 + 2] = hashGauss(i, seed, 22);
      rnd[i * 4] = hash01(i, seed, 30);
      rnd[i * 4 + 1] = hash01(i, seed, 31);
      rnd[i * 4 + 2] = hash01(i, seed, 32);
      rnd[i * 4 + 3] = hash01(i, seed, 33);
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aSpawn', new THREE.InstancedBufferAttribute(spawn, 3));
    g.setAttribute('aTarget', new THREE.InstancedBufferAttribute(td.positions, 3));
    g.setAttribute('aArc', new THREE.InstancedBufferAttribute(arc, 3));
    g.setAttribute('aRand', new THREE.InstancedBufferAttribute(rnd, 4));
    g.setAttribute('aColor', new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3));
    g.instanceCount = count;
    if (this.mesh) this.scene.remove(this.mesh);
    this.geometry?.dispose(); // 이전 GPU 버퍼 해제
    this.geometry = g;
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
    this.colorKey = '';
  }

  /** 색만 갱신. 위치 버퍼는 건드리지 않는다. */
  setColors(look: LookParams) {
    if (!this.geometry || !this.target) return;
    const key = JSON.stringify([look.colorMode, look.solid, look.palette, look.paletteAssign, look.lumToBrightness, look.minBrightness, look.seed, this.count, this.target.positions.length]);
    if (key === this.colorKey) return;
    this.colorKey = key;
    const attr = this.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    computeColors(look, this.target, this.count, attr.array as Float32Array);
    attr.needsUpdate = true;
  }

  fitDistance(state: StudioState): number {
    const b = this.target?.bounds ?? { halfW: 1, halfH: 1, halfD: 0.1 };
    const A = state.output.width / state.output.height;
    const hv = Math.max(b.halfH, b.halfW / A) * 1.1;
    return hv / Math.tan(THREE.MathUtils.degToRad(state.camera.fov / 2)) + b.halfD;
  }

  /** 시간 t 의 카메라 (궤도 회전은 t 의 함수 → 결정적) */
  private setupCamera(cam: THREE.PerspectiveCamera, state: StudioState, t: number) {
    const c = state.camera;
    const dist = this.fitDistance(state) / Math.max(0.05, c.zoom);
    const az = THREE.MathUtils.degToRad(c.azimuth + state.look.orbitSpeed * t);
    const el = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(c.elevation, -89, 89));
    const tgt = new THREE.Vector3(c.targetX, c.targetY, c.targetZ);
    cam.fov = c.fov;
    cam.aspect = state.output.width / state.output.height;
    cam.near = Math.max(0.01, dist * 0.01);
    cam.far = dist * 20 + 50;
    cam.position.set(tgt.x + dist * Math.cos(el) * Math.sin(az), tgt.y + dist * Math.sin(el), tgt.z + dist * Math.cos(el) * Math.cos(az));
    cam.up.set(0, 1, 0);
    cam.lookAt(tgt);
    return dist;
  }

  private applyUniforms(state: StudioState, t: number, dist: number, sizeScale: number, vw: number, vh: number) {
    const u = this.material.uniforms;
    const L = state.look;
    u.uTime.value = t;
    u.uStart.value = state.timing.start;
    u.uEnd.value = state.timing.end;
    u.uStagger.value = L.stagger;
    u.uScatter.value = L.scatter;
    u.uDepth.value = L.depth;
    u.uDriftSpeed.value = L.driftSpeed;
    u.uTurb.value = L.turbulence;
    u.uBend.value = L.bend;
    u.uArrive.value = L.arrive ?? 2;
    u.uFloatRatio.value = L.floatOn ? L.floatRatio ?? 0.08 : 0;
    u.uFloatRange.value = L.floatRange ?? 0.12;
    u.uFloatSpeed.value = L.floatSpeed ?? 0.4;
    u.uFloatRise.value = L.floatRise ?? 0.8;
    u.uSizePx.value = L.sizePx;
    u.uSizeVar.value = L.sizeVar;
    u.uSizeScale.value = sizeScale;
    u.uRefDist.value = dist;
    u.uViewport.value.set(vw, vh);
    u.uOpacity.value = L.opacity;
  }

  private clear(state: StudioState) {
    if (state.output.transparent) this.renderer.setClearColor(0x000000, 0);
    else {
      const [r, g, b] = hexToRgb01(state.output.background);
      this.renderer.setClearColor(new THREE.Color(r, g, b), 1);
    }
  }

  /** 작업 뷰포트 렌더: 같은 가상 카메라의 viewOffset 으로 프레임 바깥까지 그린다 */
  renderPreview(state: StudioState, t: number, frame: FrameRect, cssW: number, cssH: number, dpr: number) {
    const r = this.renderer;
    if (r.getPixelRatio() !== dpr) r.setPixelRatio(dpr);
    const size = r.getSize(new THREE.Vector2());
    if (size.x !== cssW || size.y !== cssH) r.setSize(cssW, cssH, false);
    this.setColors(state.look);
    const W = state.output.width,
      H = state.output.height;
    const dist = this.setupCamera(this.camera, state, t);
    const k = frame.w / W; // CSS px per frame px
    const offX = state.camera.offsetX * H,
      offY = state.camera.offsetY * H;
    this.camera.setViewOffset(W, H, -frame.x / k - offX, -frame.y / k + offY, cssW / k, cssH / k);
    this.camera.updateProjectionMatrix();
    const bufW = Math.round(cssW * dpr),
      bufH = Math.round(cssH * dpr);
    const sizeScale = (Math.min(W, H) / 1080) * ((frame.h * dpr) / H);
    this.applyUniforms(state, t, dist, sizeScale, bufW, bufH);
    r.setRenderTarget(null);
    this.clear(state);
    r.clear();
    if (this.mesh) r.render(this.scene, this.camera);
  }

  canExport(W: number, H: number): string | null {
    const m = Math.min(this.limits.maxRenderbuffer, this.limits.maxTexture);
    if (W > m || H > m || W > this.limits.maxViewport[0] || H > this.limits.maxViewport[1])
      return `이 장치의 GPU 한계(${m}px)를 넘는 크기입니다 (${W}×${H}). 크기를 직접 줄여주세요. 자동으로 낮추지 않습니다.`;
    if (W * H * 4 > 512 * 1024 * 1024) return '프레임 버퍼가 512MB를 넘습니다. 크기를 줄여주세요.';
    return null;
  }

  /** 오프스크린 렌더 → 비프리멀티플라이 RGBA (위→아래 행 순서) */
  renderOffscreen(state: StudioState, t: number): ImageData {
    const W = state.output.width,
      H = state.output.height;
    const err = this.canExport(W, H);
    if (err) throw new Error(err);
    if (!this.rt || this.rt.width !== W || this.rt.height !== H) {
      this.rt?.dispose();
      this.rt = new THREE.WebGLRenderTarget(W, H, {
        type: THREE.UnsignedByteType,
        format: THREE.RGBAFormat,
        depthBuffer: false,
        stencilBuffer: false,
        generateMipmaps: false,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
      });
    }
    const cam = new THREE.PerspectiveCamera();
    const dist = this.setupCamera(cam, state, t);
    cam.setViewOffset(W, H, -state.camera.offsetX * H, state.camera.offsetY * H, W, H);
    cam.updateProjectionMatrix();
    this.setColors(state.look);
    this.applyUniforms(state, t, dist, Math.min(W, H) / 1080, W, H);
    const r = this.renderer;
    r.setRenderTarget(this.rt);
    this.clear(state);
    r.clear();
    if (this.mesh) r.render(this.scene, cam);
    const buf = new Uint8Array(W * H * 4);
    r.readRenderTargetPixels(this.rt, 0, 0, W, H, buf);
    r.setRenderTarget(null);
    const img = new ImageData(W, H);
    const out = img.data;
    const row = W * 4;
    for (let y = 0; y < H; y++) {
      const src = (H - 1 - y) * row; // GL 은 아래→위
      const dst = y * row;
      for (let x = 0; x < row; x += 4) {
        const a = buf[src + x + 3];
        if (a === 255 || a === 0) {
          out[dst + x] = buf[src + x];
          out[dst + x + 1] = buf[src + x + 1];
          out[dst + x + 2] = buf[src + x + 2];
        } else {
          const f = 255 / a; // 프리멀티플라이 해제
          out[dst + x] = Math.min(255, Math.round(buf[src + x] * f));
          out[dst + x + 1] = Math.min(255, Math.round(buf[src + x + 1] * f));
          out[dst + x + 2] = Math.min(255, Math.round(buf[src + x + 2] * f));
        }
        out[dst + x + 3] = a;
      }
    }
    return img;
  }

  releaseExportTarget() {
    this.rt?.dispose();
    this.rt = null;
  }

  dispose() {
    this.geometry?.dispose();
    this.material.dispose();
    this.rt?.dispose();
    this.renderer.dispose();
  }
}

export async function imageDataToPng(img: ImageData): Promise<Blob> {
  const c = new OffscreenCanvas(img.width, img.height);
  const ctx = c.getContext('2d', { colorSpace: 'srgb' })!;
  ctx.putImageData(img, 0, 0);
  return c.convertToBlob({ type: 'image/png' });
}
