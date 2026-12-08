// 입자 ID 와 시드만으로 결정되는 난수. 입자 수가 바뀌어도 같은 ID 는 같은 값을 받는다.

function fmix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** [0,1) 균등 난수. (id, seed, channel) 이 같으면 언제나 같은 값. */
export function hash01(id: number, seed: number, channel: number): number {
  let h = fmix32((id + 0x9e3779b9) >>> 0);
  h = fmix32((h ^ Math.imul(seed | 0, 0x27d4eb2d)) >>> 0);
  h = fmix32((h ^ Math.imul(channel + 1, 0x165667b1)) >>> 0);
  return h / 4294967296;
}

export function hashGauss(id: number, seed: number, channel: number): number {
  const u = Math.max(1e-7, hash01(id, seed, channel));
  const v = hash01(id, seed, channel + 101);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** 문자열/버퍼 해시 (SHA-256, hex) */
export async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(d))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
