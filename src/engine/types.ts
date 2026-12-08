// 편집기 전체에서 공유하는 설정 스키마. 프리셋 JSON 도 이 구조를 그대로 저장한다.

export type ColorMode = 'solid' | 'mix' | 'random' | 'source';
export type PaletteAssign = 'weight' | 'luminance';

export interface Swatch {
  hex: string;
  weight: number; // 0..100 상대 비중
}

export interface LookParams {
  count: number; // 4096..131072
  sizePx: number; // 1080px 기준 지름 0.5..12
  sizeVar: number; // 0..1
  scatter: number; // 산개 범위
  depth: number; // 산개 깊이(z)
  driftSpeed: number; // 유영 속도
  turbulence: number; // 난류 진폭
  stagger: number; // 입자별 출발 지연 최대(초)
  bend: number; // 호 휘어짐
  arrive: number; // 도착 감속 (1 = 대칭 smootherstep, 클수록 일찍 모이고 천천히 정착)
  edgeRatio: number; // 0..1 가장자리 샘플 비율
  opacity: number; // 0..1
  seed: number;
  colorMode: ColorMode;
  solid: string;
  palette: Swatch[]; // 3..5
  paletteAssign: PaletteAssign;
  lumToBrightness: number; // 0..1 소스 명암 → 밝기
  minBrightness: number; // 0..1 최저 밝기
  orbitSpeed: number; // deg/s, 시간 함수(결정적)
  floatOn: boolean; // 완성 후 주변 부유 사용
  floatRatio: number; // 부유 입자 비율 0..0.5
  floatRange: number; // 부유 범위 (형상 높이 2 기준 거리)
  floatSpeed: number; // 부유 속도
  floatRise: number; // 완성 후 떠오르는 데 걸리는 시간(초)
}

export interface ImageSourceParams {
  relief: number; // 0 = 평면, 0..0.4 얕은 부조
  includeBackground: boolean; // 불투명 이미지: 배경 포함
  keyColor: string; // 색상 키
  keyTolerance: number; // 0..1
  alphaThreshold: number; // 0..255
}

export interface TimingParams {
  duration: number;
  start: number; // 집결 시작
  end: number; // 형상 완성
  fps: 24 | 25 | 30 | 60;
  speed: number;
  loop: boolean;
  inPoint: number;
  outPoint: number;
}

export interface CameraParams {
  azimuth: number; // deg
  elevation: number; // deg
  zoom: number; // 1 = 자동 맞춤 거리
  targetX: number;
  targetY: number;
  targetZ: number;
  offsetX: number; // 프레임 중심 오프셋 (프레임 높이 비율)
  offsetY: number;
  fov: number;
}

export interface OutputParams {
  width: number;
  height: number;
  lockRatio: boolean;
  transparent: boolean;
  background: string;
  streamToFile: boolean;
}

export type SourceRef =
  | { kind: 'builtin'; id: 'denim' | 'sample-glb' | 'procedural-knot'; name: string }
  | { kind: 'file'; name: string; hash: string; mime: string; mode: 'image' | 'mesh' };

export interface StudioState {
  source: SourceRef;
  look: LookParams;
  image: ImageSourceParams;
  timing: TimingParams;
  camera: CameraParams;
  output: OutputParams;
}

export const SCHEMA_VERSION = 1;

export const BLUE: Swatch[] = [
  { hex: '#10264F', weight: 22 },
  { hex: '#2057A5', weight: 26 },
  { hex: '#4488DF', weight: 22 },
  { hex: '#81BAF0', weight: 18 },
  { hex: '#D1E8FF', weight: 12 },
];

export const ORANGE: Swatch[] = [
  { hex: '#813712', weight: 22 },
  { hex: '#B9511B', weight: 24 },
  { hex: '#ED7728', weight: 24 },
  { hex: '#FFAA57', weight: 18 },
  { hex: '#FFD3A0', weight: 12 },
];

export const DEFAULT_LOOK: LookParams = {
  count: 65536,
  sizePx: 2.8,
  sizeVar: 0.45,
  scatter: 1.7,
  depth: 2.4,
  driftSpeed: 0.35,
  turbulence: 0.14,
  stagger: 0.7,
  bend: 0.45,
  arrive: 2.6,
  edgeRatio: 0.35,
  opacity: 0.92,
  seed: 1,
  colorMode: 'mix',
  solid: '#4488DF',
  palette: BLUE.map((s) => ({ ...s })),
  paletteAssign: 'luminance',
  lumToBrightness: 0.35,
  minBrightness: 0.35,
  orbitSpeed: 0,
  floatOn: false,
  floatRatio: 0.08,
  floatRange: 0.12,
  floatSpeed: 0.4,
  floatRise: 0.8,
};

export const DEFAULT_IMAGE: ImageSourceParams = {
  relief: 0.18,
  includeBackground: false,
  keyColor: '#FFFFFF',
  keyTolerance: 0.12,
  alphaThreshold: 128,
};

export const DEFAULT_TIMING: TimingParams = {
  duration: 5,
  start: 0.8,
  end: 3.0,
  fps: 30,
  speed: 1,
  loop: true,
  inPoint: 0,
  outPoint: 5,
};

export const DEFAULT_CAMERA: CameraParams = {
  azimuth: 0,
  elevation: 0,
  zoom: 1,
  targetX: 0,
  targetY: 0,
  targetZ: 0,
  offsetX: 0,
  offsetY: 0,
  fov: 30,
};

export const DEFAULT_OUTPUT: OutputParams = {
  width: 1080,
  height: 1350,
  lockRatio: true,
  transparent: false,
  background: '#06080C',
  streamToFile: false,
};

export const DENIM_SOURCE: SourceRef = { kind: 'builtin', id: 'denim', name: 'denim.png' };

export function defaultState(): StudioState {
  return {
    source: DENIM_SOURCE,
    look: { ...DEFAULT_LOOK, palette: DEFAULT_LOOK.palette.map((s) => ({ ...s })) },
    image: { ...DEFAULT_IMAGE },
    timing: { ...DEFAULT_TIMING },
    camera: { ...DEFAULT_CAMERA },
    output: { ...DEFAULT_OUTPUT },
  };
}

export const FRAME_PRESETS: { label: string; w: number; h: number }[] = [
  { label: '1:1 · 1080×1080', w: 1080, h: 1080 },
  { label: '4:5 · 1080×1350', w: 1080, h: 1350 },
  { label: '9:16 · 1080×1920', w: 1080, h: 1920 },
  { label: '16:9 · 1920×1080', w: 1920, h: 1080 },
  { label: '4:3 · 1600×1200', w: 1600, h: 1200 },
  { label: 'A4 · 2480×3508', w: 2480, h: 3508 },
];

export const COUNT_PRESETS = [16384, 32768, 65536, 131072];
