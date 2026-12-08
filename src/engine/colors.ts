// 입자 색 계산 (위치 데이터와 완전히 분리). 팔레트만 바꿔도 위치·타임코드는 그대로다.
import type { LookParams } from './types';
import type { TargetData } from './target';
import { hash01 } from './random';

export function hexToRgb01(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function hsl2rgb(h: number, s: number, l: number): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
}

export function computeColors(look: LookParams, t: TargetData, count: number, out?: Float32Array): Float32Array {
  const colors = out && out.length === count * 3 ? out : new Float32Array(count * 3);
  const seed = look.seed;
  const pal = look.palette.slice(0, 5).map((s) => ({ rgb: hexToRgb01(s.hex), w: Math.max(0, s.weight) }));
  const wsum = pal.reduce((a, s) => a + s.w, 0) || 1;
  const cum: number[] = [];
  let acc = 0;
  for (const s of pal) {
    acc += s.w / wsum;
    cum.push(acc);
  }
  const solid = hexToRgb01(look.solid);

  // 명암 순서 배정: 입자 휘도의 순위(백분위)를 비중 구간에 매핑
  let rank: Float32Array | null = null;
  if (look.colorMode === 'mix' && look.paletteAssign === 'luminance') {
    const idx = new Uint32Array(count);
    for (let i = 0; i < count; i++) idx[i] = i;
    // 같은 휘도는 ID 해시로 섞어 띠 무늬 방지
    const key = new Float32Array(count);
    for (let i = 0; i < count; i++) key[i] = t.lum[i] + (hash01(i, seed, 40) - 0.5) * 0.06;
    idx.sort((a, b) => key[a] - key[b]);
    rank = new Float32Array(count);
    for (let r = 0; r < count; r++) rank[idx[r]] = (r + 0.5) / count;
  }

  for (let i = 0; i < count; i++) {
    let c: [number, number, number];
    switch (look.colorMode) {
      case 'solid':
        c = solid;
        break;
      case 'random':
        c = hsl2rgb(hash01(i, seed, 41), 0.72, 0.42 + 0.26 * hash01(i, seed, 42));
        break;
      case 'source':
        c = [t.sourceColors[i * 3], t.sourceColors[i * 3 + 1], t.sourceColors[i * 3 + 2]];
        break;
      default: {
        const u = rank ? rank[i] : hash01(i, seed, 43);
        let k = cum.findIndex((v) => u <= v);
        if (k < 0) k = pal.length - 1;
        c = pal[k].rgb;
      }
    }
    // 소스 명암 → 밝기 (최저 밝기 보장)
    let m = 1;
    if (look.lumToBrightness > 0 && look.colorMode !== 'source') {
      const b = look.minBrightness + (1 - look.minBrightness) * Math.min(1, t.lum[i] * 1.25);
      m = 1 - look.lumToBrightness + look.lumToBrightness * b;
    }
    if (look.colorMode === 'source') {
      // 검은 면도 보이도록 최저 밝기 리프트
      const lift = look.minBrightness * 0.35;
      c = [lift + (1 - lift) * c[0], lift + (1 - lift) * c[1], lift + (1 - lift) * c[2]];
    }
    colors[i * 3] = c[0] * m;
    colors[i * 3 + 1] = c[1] * m;
    colors[i * 3 + 2] = c[2] * m;
  }
  return colors;
}
