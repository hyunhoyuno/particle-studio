import { BLUE, ORANGE, DEFAULT_LOOK, DENIM_SOURCE, type StudioState, type LookParams, type SourceRef, type CameraParams, type OutputParams } from './types';

export interface Template {
  id: string;
  name: string;
  note: string;
  source: SourceRef;
  look: Partial<LookParams>;
  camera?: Partial<CameraParams>;
  output?: Partial<OutputParams>;
  relief?: number;
}

export const TEMPLATES: Template[] = [
  {
    id: 'denim-indigo',
    name: 'Denim / Indigo',
    note: '65,536점 · 얕은 부조 · 정면 · Blue',
    source: DENIM_SOURCE,
    look: { ...DEFAULT_LOOK, count: 65536, palette: BLUE.map((s) => ({ ...s })), colorMode: 'mix', paletteAssign: 'luminance', orbitSpeed: 0 },
    camera: { azimuth: 0, elevation: 0, zoom: 1, offsetX: 0, offsetY: 0, targetX: 0, targetY: 0, targetZ: 0 },
    output: { width: 1080, height: 1350, background: '#06080C', transparent: false },
    relief: 0.18,
  },
  {
    id: 'amber-drift',
    name: 'Amber Drift',
    note: '32,768점 · Orange · 넓은 산개 · 느린 유영',
    source: DENIM_SOURCE,
    look: {
      ...DEFAULT_LOOK,
      count: 32768,
      sizePx: 3.4,
      sizeVar: 0.6,
      scatter: 3.6,
      depth: 3.8,
      driftSpeed: 0.16,
      turbulence: 0.26,
      stagger: 1.3,
      bend: 0.8,
      palette: ORANGE.map((s) => ({ ...s })),
      colorMode: 'mix',
      paletteAssign: 'luminance',
      orbitSpeed: 0,
    },
    output: { background: '#0B0806', transparent: false },
    relief: 0.22,
  },
  {
    id: 'spectrum-object',
    name: 'Spectrum Object',
    note: '65,536점 · 시드 랜덤색 · 메시 · 완만한 궤도 회전',
    source: { kind: 'builtin', id: 'procedural-knot', name: 'procedural_knot' },
    look: {
      ...DEFAULT_LOOK,
      count: 65536,
      sizePx: 2.4,
      sizeVar: 0.5,
      scatter: 2.6,
      depth: 2.6,
      driftSpeed: 0.3,
      turbulence: 0.18,
      edgeRatio: 0,
      colorMode: 'random',
      lumToBrightness: 0,
      orbitSpeed: 9,
    },
    camera: { azimuth: -20, elevation: 12, zoom: 1, offsetX: 0, offsetY: 0, targetX: 0, targetY: 0, targetZ: 0 },
    output: { width: 1080, height: 1080, background: '#07070A', transparent: false },
  },
];

/** withSource=false 이면 룩만 적용 (사용자 소스·판형 유지) */
export function applyTemplate(state: StudioState, t: Template, withSource: boolean): StudioState {
  const look = { ...state.look, ...t.look, palette: (t.look.palette ?? state.look.palette).map((s) => ({ ...s })) } as LookParams;
  look.seed = state.look.seed;
  const next: StudioState = { ...state, look };
  if (withSource) {
    next.source = t.source;
    next.camera = { ...state.camera, ...(t.camera ?? {}) };
    next.output = { ...state.output, ...(t.output ?? {}) };
    if (t.relief !== undefined) next.image = { ...state.image, relief: t.relief };
  } else if (t.output?.background) {
    next.output = { ...state.output, background: t.output.background };
  }
  return next;
}
