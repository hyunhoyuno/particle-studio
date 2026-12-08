// evaluate(t, seed, params, camera): 입자 위치는 이전 프레임에 의존하지 않고
// 절대시간 uTime 만으로 vertex shader 에서 계산된다. (역재생·스크럽·내보내기 동일)

export const vertexShader = /* glsl */ `
precision highp float;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;

uniform float uTime;
uniform float uStart;
uniform float uEnd;
uniform float uStagger;
uniform float uScatter;
uniform float uDepth;
uniform float uDriftSpeed;
uniform float uTurb;
uniform float uBend;
uniform float uArrive;
uniform float uFloatRatio;
uniform float uFloatRange;
uniform float uFloatSpeed;
uniform float uFloatRise;
uniform float uSizePx;
uniform float uSizeVar;
uniform float uSizeScale;
uniform float uRefDist;
uniform vec2 uViewport;

attribute vec3 position;   // 쿼드 모서리 (-1..1)
attribute vec3 aSpawn;     // 단위 산개 위치
attribute vec3 aTarget;    // 목표점
attribute vec3 aArc;       // 호 방향 시드
attribute vec3 aColor;
attribute vec4 aRand;      // x: 지연, y: 크기, z/w: 위상

varying vec3 vColor;
varying vec2 vUv;
varying float vRadiusPx;
varying float vCoverage;

const float PI = 3.14159265;

vec3 smoothFlow(float t, float s) {
  vec3 ph = vec3(aRand.z, aRand.w, fract(aRand.z * 7.31 + aRand.w * 3.17)) * 6.2831853;
  vec3 f = vec3(0.23, 0.19, 0.21) * (0.7 + 0.6 * vec3(aRand.w, aRand.z, aRand.y));
  float T = t * s * 6.2831853;
  return vec3(
    sin(T * f.x + ph.x) + 0.45 * sin(T * f.y * 2.3 + ph.z),
    sin(T * f.y + ph.y) + 0.45 * sin(T * f.z * 1.9 + ph.x),
    sin(T * f.z + ph.z) + 0.45 * sin(T * f.x * 2.7 + ph.y)
  );
}

float smootherstep01(float u) {
  return u * u * u * (u * (u * 6.0 - 15.0) + 10.0);
}

void main() {
  float span = max(1e-4, uEnd - uStart);
  float stagger = aRand.x * min(uStagger, 0.7 * span);
  float u = clamp((uTime - uStart - stagger) / max(1e-4, span - stagger), 0.0, 1.0);
  // 먼 곳에선 빠르게, 도착 직전엔 부드럽게: ease-out 왜곡 후 smootherstep (출발·도착 속도 0)
  float uw = 1.0 - pow(1.0 - u, uArrive);
  float k = smootherstep01(uw);

  vec3 drift = vec3(aSpawn.x * uScatter * 1.3, aSpawn.y * uScatter * 0.9, aSpawn.z * uDepth)
             + smoothFlow(uTime, uDriftSpeed) * uTurb;
  vec3 path = aTarget - drift;
  float dist = length(path);
  vec3 side = cross(path, normalize(aArc + vec3(1e-3)));
  float sl = length(side);
  vec3 arcDir = sl > 1e-5 ? side / sl : vec3(0.0);
  vec3 pos = mix(drift, aTarget, k) + arcDir * sin(PI * k) * uBend * dist * 0.35;
  if (uTime >= uEnd) pos = aTarget; // hold: 잔떨림 없이 정착

  // 완성 후 주변 부유: 선택된 일부 입자만 uEnd 이후 0에서 서서히 떠올라 형상 주변을 맴돈다.
  // (정확히 uEnd 프레임에는 오프셋 0 → 3초 완성 프레임은 그대로)
  float fsel = fract(aRand.z * 13.73 + aRand.w * 7.19 + aRand.y * 3.31);
  if (fsel < uFloatRatio && uTime > uEnd) {
    float ramp = smootherstep01(clamp((uTime - uEnd) / max(1e-3, uFloatRise), 0.0, 1.0));
    vec3 dir = normalize(aArc + vec3(1e-3));
    float reach = 0.35 + 0.65 * fract(fsel * 91.7 + aRand.x);
    vec3 off = dir * reach + 0.55 * smoothFlow(uTime - uEnd, uFloatSpeed);
    pos = aTarget + off * uFloatRange * ramp;
  }

  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  vec4 clip = projectionMatrix * mv;
  float persp = uRefDist / max(0.05, -mv.z);
  float sizeK = max(0.05, 1.0 + uSizeVar * (aRand.y * 1.6 - 0.8));
  float d = uSizePx * sizeK * uSizeScale * persp;  // 렌더 버퍼 px 지름
  float dd = max(d, 1.0);                          // 1px 미만은 커버리지로 표현
  vCoverage = clamp(d / dd, 0.0, 1.0);
  vCoverage *= vCoverage;
  vRadiusPx = dd * 0.5;
  vUv = position.xy;
  vColor = aColor;
  clip.xy += position.xy * (dd / uViewport) * clip.w;
  gl_Position = clip;
}
`;

export const fragmentShader = /* glsl */ `
precision highp float;
uniform float uOpacity;
varying vec3 vColor;
varying vec2 vUv;
varying float vRadiusPx;
varying float vCoverage;

void main() {
  float r = length(vUv);
  float aa = min(1.0, 1.0 / max(vRadiusPx, 0.5));
  float a = 1.0 - smoothstep(1.0 - aa, 1.0, r);
  if (a <= 0.0) discard;
  a *= uOpacity * vCoverage;
  gl_FragColor = vec4(vColor * a, a); // premultiplied
}
`;
