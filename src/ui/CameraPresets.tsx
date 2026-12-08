// 카메라 앵글 프리셋: 기본 앵글 + 사용자 저장 앵글(localStorage). 구도 전체(회전·줌·화각·타깃·프레임 오프셋)를 저장.
import { useState } from 'react';
import { DEFAULT_CAMERA, type CameraParams } from '../engine/types';

type Angle = { name: string; cam: Partial<CameraParams>; meshOnly?: boolean };

export const ANGLE_PRESETS: Angle[] = [
  { name: '정면', cam: { ...DEFAULT_CAMERA } },
  { name: '살짝 위', cam: { ...DEFAULT_CAMERA, elevation: 14, zoom: 1 } },
  { name: '살짝 아래', cam: { ...DEFAULT_CAMERA, elevation: -12 } },
  { name: '3/4 좌', cam: { ...DEFAULT_CAMERA, azimuth: -28, elevation: 8 } },
  { name: '3/4 우', cam: { ...DEFAULT_CAMERA, azimuth: 28, elevation: 8 } },
  { name: '클로즈업', cam: { ...DEFAULT_CAMERA, zoom: 1.9, fov: 26 } },
  { name: '와이드', cam: { ...DEFAULT_CAMERA, zoom: 0.7, fov: 42 } },
  { name: '측면', cam: { ...DEFAULT_CAMERA, azimuth: 90, elevation: 5 }, meshOnly: true },
  { name: '뒤', cam: { ...DEFAULT_CAMERA, azimuth: 180, elevation: 5 }, meshOnly: true },
  { name: '탑뷰', cam: { ...DEFAULT_CAMERA, elevation: 80 }, meshOnly: true },
  { name: '로우앵글', cam: { ...DEFAULT_CAMERA, elevation: -35, zoom: 1.1 }, meshOnly: true },
];

const KEY = 'pfs.cameraPresets.v1';
type UserAngle = { name: string; cam: CameraParams };
const load = (): UserAngle[] => {
  try {
    const a = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
};
const store = (a: UserAngle[]) => localStorage.setItem(KEY, JSON.stringify(a));

export function CameraPresets({ camera, isMesh, apply }: { camera: CameraParams; isMesh: boolean; apply: (c: Partial<CameraParams>) => void }) {
  const [user, setUser] = useState<UserAngle[]>(load);
  const [name, setName] = useState('내 앵글');
  const same = (c: Partial<CameraParams>) => (Object.keys(c) as (keyof CameraParams)[]).every((k) => Math.abs((camera[k] as number) - (c[k] as number)) < 1e-6);
  return (
    <div className="cam-presets">
      <div className="row chips" data-testid="angle-presets">
        {ANGLE_PRESETS.map((p) => (
          <button
            key={p.name}
            className={same(p.cam) ? 'on' : ''}
            title={p.meshOnly && !isMesh ? '이미지는 2.5D(뒷면 없음)라 이 앵글에선 얇게 보입니다' : ''}
            onClick={() => apply({ ...p.cam })}
          >
            {p.name}
            {p.meshOnly && !isMesh ? ' ·3D' : ''}
          </button>
        ))}
      </div>
      <div className="row gap">
        <input className="text" data-testid="angle-name" value={name} onChange={(e) => setName(e.target.value)} />
        <button
          data-testid="angle-save"
          onClick={() => {
            const n = name.trim() || '앵글';
            const list = load();
            let nn = n, i = 2;
            while (list.some((a) => a.name === nn)) nn = `${n} (${i++})`;
            const next = [...list, { name: nn, cam: { ...camera } }];
            store(next);
            setUser(next);
          }}
        >
          현재 앵글 저장
        </button>
      </div>
      {user.length > 0 && (
        <ul className="presets" data-testid="angle-user-list">
          {user.map((a) => (
            <li key={a.name}>
              <span className="pname">{a.name}</span>
              <span className="dim">{Math.round(a.cam.azimuth)}°/{Math.round(a.cam.elevation)}° ×{a.cam.zoom.toFixed(2)}</span>
              <button onClick={() => apply({ ...a.cam })}>적용</button>
              <button
                onClick={() => {
                  const next = load().map((x) => (x.name === a.name ? { ...x, cam: { ...camera } } : x));
                  store(next);
                  setUser(next);
                }}
                title="현재 구도로 갱신"
              >
                갱신
              </button>
              <button
                className="danger"
                onClick={() => {
                  if (!confirm(`“${a.name}” 앵글을 삭제할까요?`)) return;
                  const next = load().filter((x) => x.name !== a.name);
                  store(next);
                  setUser(next);
                }}
              >
                삭제
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
