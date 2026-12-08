// sampleTarget(source, count, seed) 공통 규약
export interface TargetBounds {
  halfW: number;
  halfH: number;
  halfD: number;
}

export interface TargetData {
  positions: Float32Array; // xyz * count, 정규화된 좌표 (높이/최대변 2)
  sourceColors: Float32Array; // rgb * count, 0..1
  lum: Float32Array; // 소스 휘도 0..1 (색 계산용, 위치와 분리)
  bounds: TargetBounds;
}
