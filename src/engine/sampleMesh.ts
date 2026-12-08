// 3D 메시 → 목표점. 월드 변환 후 삼각형 면적 비례로 모든 가시 메시 표면을 샘플링한다.
// 포맷 지원은 MESH_ADAPTERS 에 어댑터를 추가하는 것만으로 확장된다.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { hash01 } from './random';
import type { TargetData } from './target';

export interface MeshAdapter {
  id: string;
  label: string;
  extensions: string[];
  load(buf: ArrayBuffer): Promise<THREE.Object3D>;
}

export const MESH_ADAPTERS: MeshAdapter[] = [
  {
    id: 'glb',
    label: 'glTF Binary (.glb)',
    extensions: ['glb'],
    load: (buf) =>
      new Promise((resolve, reject) => {
        new GLTFLoader().parse(buf, '', (g) => resolve(g.scene), (e) => reject(new Error('GLB 해석 실패: ' + (e as unknown as Error)?.message)));
      }),
  },
  // 예: { id:'obj', extensions:['obj'], load: buf => new OBJLoader().parse(new TextDecoder().decode(buf)) }
];

export function adapterFor(fileName: string): MeshAdapter | undefined {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  return MESH_ADAPTERS.find((a) => a.extensions.includes(ext));
}

export interface MeshField {
  tris: Float32Array; // 9 * T (정규화된 월드 좌표)
  cols: Float32Array; // 9 * T (정점별 rgb)
  cdf: Float64Array; // T
  triCount: number;
  meshCount: number;
  bounds: { halfW: number; halfH: number; halfD: number };
}

/** Object3D 트리에서 삼각형과 색(재질색 × 정점색)을 모은다. 결과 후 원본 리소스는 dispose. */
export function buildMeshField(root: THREE.Object3D): MeshField {
  root.updateMatrixWorld(true);
  const triList: number[] = [];
  const colList: number[] = [];
  let meshCount = 0;
  const v = new THREE.Vector3();
  root.traverseVisible((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const g = mesh.geometry as THREE.BufferGeometry;
    const pos = g.getAttribute('position');
    if (!pos) return;
    meshCount++;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const colorAttr = g.getAttribute('color');
    const index = g.getIndex();
    const groups = g.groups.length ? g.groups : [{ start: 0, count: index ? index.count : pos.count, materialIndex: 0 }];
    for (const grp of groups) {
      const mat = mats[grp.materialIndex ?? 0] as THREE.MeshStandardMaterial | undefined;
      if (mat && mat.visible === false) continue;
      const mc = mat?.color ?? new THREE.Color(1, 1, 1);
      const useVC = !!colorAttr;
      for (let k = grp.start; k + 2 < grp.start + grp.count; k += 3) {
        for (let c = 0; c < 3; c++) {
          const vi = index ? index.getX(k + c) : k + c;
          v.fromBufferAttribute(pos, vi).applyMatrix4(mesh.matrixWorld);
          triList.push(v.x, v.y, v.z);
          let r = mc.r,
            gg = mc.g,
            b = mc.b;
          if (useVC) {
            r *= colorAttr.getX(vi);
            gg *= colorAttr.getY(vi);
            b *= colorAttr.getZ(vi);
          }
          // 선형 → sRGB (편집기는 sRGB 값으로 색을 다룬다)
          colList.push(lin2srgb(r), lin2srgb(gg), lin2srgb(b));
        }
      }
    }
  });
  // 리소스 해제
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry?.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        for (const key of Object.keys(m)) {
          const val = (m as unknown as Record<string, unknown>)[key];
          if (val && (val as THREE.Texture).isTexture) (val as THREE.Texture).dispose();
        }
        m.dispose();
      }
    }
  });
  const triCount = triList.length / 9;
  if (triCount === 0) throw new Error('보이는 메시 표면이 없습니다.');
  const tris = new Float32Array(triList);
  // 중심·크기 자동 맞춤
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i += 3)
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], tris[i + a]);
      max[a] = Math.max(max[a], tris[i + a]);
    }
  const ctr = [0, 1, 2].map((a) => (min[a] + max[a]) / 2);
  const ext = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;
  const s = 2.1 / ext;
  for (let i = 0; i < tris.length; i += 3) for (let a = 0; a < 3; a++) tris[i + a] = (tris[i + a] - ctr[a]) * s;
  const cdf = new Float64Array(triCount);
  let acc = 0;
  const e1 = new THREE.Vector3(),
    e2 = new THREE.Vector3();
  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    e1.set(tris[o + 3] - tris[o], tris[o + 4] - tris[o + 1], tris[o + 5] - tris[o + 2]);
    e2.set(tris[o + 6] - tris[o], tris[o + 7] - tris[o + 1], tris[o + 8] - tris[o + 2]);
    acc += e1.cross(e2).length() * 0.5;
    cdf[t] = acc;
  }
  return {
    tris,
    cols: new Float32Array(colList),
    cdf,
    triCount,
    meshCount,
    bounds: { halfW: ((max[0] - min[0]) * s) / 2, halfH: ((max[1] - min[1]) * s) / 2, halfD: ((max[2] - min[2]) * s) / 2 },
  };
}

function lin2srgb(c: number) {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

export function sampleMeshTarget(f: MeshField, count: number, seed: number): TargetData {
  const positions = new Float32Array(count * 3);
  const sourceColors = new Float32Array(count * 3);
  const lum = new Float32Array(count);
  const total = f.cdf[f.triCount - 1];
  for (let i = 0; i < count; i++) {
    const r = hash01(i, seed, 1) * total;
    let lo = 0,
      hi = f.triCount - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (f.cdf[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    const o = lo * 9;
    const su = Math.sqrt(hash01(i, seed, 2));
    const b = hash01(i, seed, 3);
    const w0 = 1 - su,
      w1 = su * (1 - b),
      w2 = su * b;
    for (let a = 0; a < 3; a++) {
      positions[i * 3 + a] = w0 * f.tris[o + a] + w1 * f.tris[o + 3 + a] + w2 * f.tris[o + 6 + a];
      sourceColors[i * 3 + a] = w0 * f.cols[o + a] + w1 * f.cols[o + 3 + a] + w2 * f.cols[o + 6 + a];
    }
    const c = sourceColors.subarray(i * 3, i * 3 + 3);
    lum[i] = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  return { positions, sourceColors, lum, bounds: f.bounds };
}

/** GLB 없이도 동작 확인용 절차 생성 메시 */
export function proceduralKnot(): THREE.Object3D {
  const g = new THREE.TorusKnotGeometry(1, 0.34, 360, 40, 2, 3);
  const pos = g.getAttribute('position');
  const cols = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) + 1.4) / 2.8;
    const c = new THREE.Color().setHSL(0.6 - 0.5 * t, 0.7, 0.55);
    cols.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const root = new THREE.Group();
  root.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true })));
  const s = new THREE.Mesh(new THREE.IcosahedronGeometry(0.45, 3), new THREE.MeshBasicMaterial({ color: 0xffaa57 }));
  root.add(s);
  return root;
}
