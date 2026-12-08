// 이미지 → 목표점 필드. 로드/설정 변경 때 한 번 준비하고, 샘플링은 ID별 해시로 결정적으로 수행.
import type { ImageSourceParams } from './types';
import { hash01 } from './random';
import type { TargetData } from './target';

const MAX_SIDE = 1600;

export interface DecodedImage {
  width: number;
  height: number;
  data: Uint8ClampedArray; // RGBA
  hasAlpha: boolean;
  cornerColor: string; // 불투명 이미지용 기본 키 색
}

export async function decodeImage(blob: Blob): Promise<DecodedImage> {
  const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const cv = new OffscreenCanvas(w, h);
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const data = ctx.getImageData(0, 0, w, h).data;
  let hasAlpha = false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 250) {
      hasAlpha = true;
      break;
    }
  }
  // 네 모서리 평균
  const pts = [0, w - 1, (h - 1) * w, h * w - 1];
  let r = 0,
    g = 0,
    b = 0;
  for (const p of pts) {
    r += data[p * 4];
    g += data[p * 4 + 1];
    b += data[p * 4 + 2];
  }
  const hex = (v: number) => Math.round(v / 4).toString(16).padStart(2, '0');
  return { width: w, height: h, data, hasAlpha, cornerColor: `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase() };
}

export interface ImageField {
  width: number;
  height: number;
  valid: Int32Array; // 유효 픽셀 인덱스
  edgeCdf: Float64Array; // valid 와 같은 길이, 누적 가중치
  lum: Float32Array; // 픽셀 휘도 0..1 (전체 픽셀)
  lowLum: Float32Array; // 저주파 휘도 (깊이용)
  lumLo: number;
  lumHi: number;
  lowMean: number;
  lowStd: number;
  rgba: Uint8ClampedArray;
  maskPreview: ImageData; // 결과 마스크 미리보기 (축소)
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const win = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let acc = 0;
    const row = y * w;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / win;
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / win;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

export function buildImageField(img: DecodedImage, p: ImageSourceParams): ImageField {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const lum = new Float32Array(n);
  const mask = new Uint8Array(n);
  const [kr, kg, kb] = hexToRgb(p.keyColor);
  const tol = p.keyTolerance * 441.7; // RGB 거리 최대값 기준
  for (let i = 0; i < n; i++) {
    const r = data[i * 4],
      g = data[i * 4 + 1],
      b = data[i * 4 + 2],
      a = data[i * 4 + 3];
    lum[i] = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    let ok: boolean;
    if (img.hasAlpha) {
      ok = a >= p.alphaThreshold;
    } else if (p.includeBackground) {
      ok = true;
    } else {
      const d = Math.hypot(r - kr, g - kg, b - kb);
      ok = d > tol;
    }
    mask[i] = ok ? 1 : 0;
  }
  let count = 0;
  for (let i = 0; i < n; i++) count += mask[i];
  if (count === 0) {
    throw new Error('유효한 픽셀이 없습니다. 알파 임계값이나 색상 키 허용오차를 조정하세요.');
  }
  const valid = new Int32Array(count);
  for (let i = 0, k = 0; i < n; i++) if (mask[i]) valid[k++] = i;

  // 경계 가중치: 가벼운 블러 후 소벨. 데님 능직 잡음은 중앙값을 빼서 억제.
  const soft = boxBlur(lum, w, h, 1);
  const grad = new Float32Array(n);
  const at = (x: number, y: number) => {
    const xi = Math.min(w - 1, Math.max(0, x));
    const yi = Math.min(h - 1, Math.max(0, y));
    const i = yi * w + xi;
    return mask[i] ? soft[i] : 0; // 실루엣 경계도 경계로 취급
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      grad[y * w + x] = Math.hypot(gx, gy);
    }
  }
  const gv = new Float32Array(count);
  for (let k = 0; k < count; k++) gv[k] = grad[valid[k]];
  const sorted = Float32Array.from(gv).sort();
  const median = sorted[Math.floor(count * 0.82)];
  const edgeCdf = new Float64Array(count);
  let acc = 0;
  for (let k = 0; k < count; k++) {
    acc += Math.pow(Math.max(0, gv[k] - median), 1.5);
    edgeCdf[k] = acc;
  }
  if (acc <= 0) for (let k = 0; k < count; k++) edgeCdf[k] = k + 1; // 완전 균일 이미지

  // 휘도 정규화 범위 (유효 픽셀의 2~98%)
  const lv = new Float32Array(count);
  for (let k = 0; k < count; k++) lv[k] = lum[valid[k]];
  lv.sort();
  const lumLo = lv[Math.floor(count * 0.02)];
  const lumHi = Math.max(lumLo + 1e-3, lv[Math.floor(count * 0.98)]);

  // 저주파 휘도 (실 한 올이 돌기가 되지 않도록 큰 반경)
  const r = Math.max(4, Math.round(Math.max(w, h) / 36));
  const masked = new Float32Array(n);
  for (let i = 0; i < n; i++) masked[i] = mask[i] ? lum[i] : 0;
  const m = new Float32Array(n);
  for (let i = 0; i < n; i++) m[i] = mask[i];
  let lowL = boxBlur(boxBlur(masked, w, h, r), w, h, r);
  let lowM = boxBlur(boxBlur(m, w, h, r), w, h, r);
  const lowLum = new Float32Array(n);
  for (let i = 0; i < n; i++) lowLum[i] = lowM[i] > 1e-4 ? lowL[i] / lowM[i] : 0;
  let s = 0,
    s2 = 0;
  for (let k = 0; k < count; k++) {
    const v = lowLum[valid[k]];
    s += v;
    s2 += v * v;
  }
  const lowMean = s / count;
  const lowStd = Math.sqrt(Math.max(1e-8, s2 / count - lowMean * lowMean));

  // 마스크 미리보기 (최대 240px)
  const ps = Math.min(1, 240 / Math.max(w, h));
  const pw = Math.max(1, Math.round(w * ps)),
    ph = Math.max(1, Math.round(h * ps));
  const prev = new ImageData(pw, ph);
  for (let y = 0; y < ph; y++)
    for (let x = 0; x < pw; x++) {
      const si = Math.min(h - 1, Math.floor(y / ps)) * w + Math.min(w - 1, Math.floor(x / ps));
      const o = (y * pw + x) * 4;
      const v = mask[si] ? 230 : 30;
      prev.data[o] = mask[si] ? 90 : v;
      prev.data[o + 1] = mask[si] ? 170 : v;
      prev.data[o + 2] = v;
      prev.data[o + 3] = 255;
    }
  void lowL;
  void lowM;
  lowL = lowM = new Float32Array(0);

  return { width: w, height: h, valid, edgeCdf, lum, lowLum, lumLo, lumHi, lowMean, lowStd, rgba: data, maskPreview: prev };
}

function searchCdf(cdf: Float64Array, v: number): number {
  let lo = 0,
    hi = cdf.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cdf[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** sampleTarget 규약의 이미지 어댑터 */
export function sampleImageTarget(f: ImageField, count: number, seed: number, edgeRatio: number, relief: number): TargetData {
  const positions = new Float32Array(count * 3);
  const sourceColors = new Float32Array(count * 3);
  const lum = new Float32Array(count);
  const scale = 2 / Math.max(f.width, f.height);
  const total = f.edgeCdf[f.edgeCdf.length - 1];
  const nValid = f.valid.length;
  let zMin = Infinity,
    zMax = -Infinity;
  for (let i = 0; i < count; i++) {
    const useEdge = hash01(i, seed, 0) < edgeRatio;
    const r = hash01(i, seed, 1);
    const k = useEdge ? searchCdf(f.edgeCdf, r * total) : Math.min(nValid - 1, Math.floor(r * nValid));
    const pix = f.valid[k];
    const px = pix % f.width;
    const py = (pix - px) / f.width;
    const jx = hash01(i, seed, 2);
    const jy = hash01(i, seed, 3);
    const x = (px + jx - f.width / 2) * scale;
    const y = -(py + jy - f.height / 2) * scale;
    const z = ((f.lowLum[pix] - f.lowMean) / f.lowStd) * relief * 0.12;
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    zMin = Math.min(zMin, z);
    zMax = Math.max(zMax, z);
    sourceColors[i * 3] = f.rgba[pix * 4] / 255;
    sourceColors[i * 3 + 1] = f.rgba[pix * 4 + 1] / 255;
    sourceColors[i * 3 + 2] = f.rgba[pix * 4 + 2] / 255;
    lum[i] = Math.min(1, Math.max(0, (f.lum[pix] - f.lumLo) / (f.lumHi - f.lumLo)));
  }
  return {
    positions,
    sourceColors,
    lum,
    bounds: {
      halfW: (f.width * scale) / 2,
      halfH: (f.height * scale) / 2,
      halfD: Math.max(Math.abs(zMin), Math.abs(zMax), 0.01),
    },
  };
}
