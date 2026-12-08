import { memo, useEffect, useRef, useState } from 'react';
import type { StudioState } from '../engine/types';
import type { ImageField } from '../engine/sampleImage';
import type { SourceStatus } from '../App';
import { TEMPLATES, applyTemplate } from '../engine/templates';
import { NumField, Section, HexInput } from './controls';
import { listPresets, makePreset, savePreset, deletePreset, parsePresetJson, getSource, putSource, type PresetFile } from '../store/presets';
import { sha256Hex } from '../engine/random';
import { downloadBlob } from '../export/exporter';
import { DEFAULT_IMAGE } from '../engine/types';

interface Props {
  state: StudioState;
  update: (fn: (s: StudioState) => StudioState) => void;
  status: SourceStatus;
  imageField: ImageField | null;
  fieldError: string | null;
  openFile: (f: File) => void;
  notify: (m: string, err?: boolean) => void;
}

function MaskPreview({ field }: { field: ImageField }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    c.width = field.maskPreview.width;
    c.height = field.maskPreview.height;
    c.getContext('2d')!.putImageData(field.maskPreview, 0, 0);
  }, [field]);
  return <canvas ref={ref} className="thumb" data-testid="mask-preview" />;
}

export const LeftPanel = memo(function LeftPanel({ state, update, status, imageField, fieldError, openFile, notify }: Props) {
  const fileIn = useRef<HTMLInputElement>(null);
  const meshIn = useRef<HTMLInputElement>(null);
  const jsonIn = useRef<HTMLInputElement>(null);
  const relinkIn = useRef<HTMLInputElement>(null);
  const [showMask, setShowMask] = useState(false);
  const [showOrig, setShowOrig] = useState(true);
  const [presets, setPresets] = useState<PresetFile[]>(() => listPresets());
  const [presetName, setPresetName] = useState('내 프리셋');
  const [origUrl, setOrigUrl] = useState<string | null>(null);
  const isImage = status.kind === 'ready' && status.mode === 'image';
  const isMesh = status.kind === 'ready' && status.mode === 'mesh';
  const src = state.source;

  // 원본 썸네일 URL
  useEffect(() => {
    let url: string | null = null;
    let cancel = false;
    (async () => {
      if (src.kind === 'builtin' && src.id === 'denim') {
        setOrigUrl('assets/denim.png');
        return;
      }
      if (src.kind === 'file' && src.mode === 'image') {
        const s = await getSource(src.hash);
        if (s && !cancel) {
          url = URL.createObjectURL(s.blob);
          setOrigUrl(url);
          return;
        }
      }
      setOrigUrl(null);
    })();
    return () => {
      cancel = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [src]);

  const refresh = () => setPresets(listPresets());
  const loadPreset = (p: PresetFile) => {
    update(() => structuredClone(p.state));
    notify(`프리셋 “${p.name}” 불러옴`);
  };

  return (
    <div className="panel">
      <Section title="소스">
        <div className="row gap">
          <button data-testid="open-image" onClick={() => fileIn.current?.click()}>이미지 열기</button>
          <button onClick={() => update((s) => ({ ...s, source: { kind: 'builtin', id: 'denim', name: 'denim.png' }, image: { ...s.image, relief: s.image.relief } }))}>샘플 데님</button>
        </div>
        <div className="row gap">
          <button data-testid="open-glb" onClick={() => meshIn.current?.click()}>GLB 열기</button>
          <button data-testid="sample-glb" onClick={() => update((s) => ({ ...s, source: { kind: 'builtin', id: 'sample-glb', name: 'sample_knot.glb' } }))}>샘플 GLB</button>
          <button data-testid="procedural" onClick={() => update((s) => ({ ...s, source: { kind: 'builtin', id: 'procedural-knot', name: 'procedural_knot' } }))}>절차 메시</button>
        </div>
        <input ref={fileIn} data-testid="file-image" type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={(e) => e.target.files?.[0] && openFile(e.target.files[0])} />
        <input ref={meshIn} data-testid="file-glb" type="file" hidden accept=".glb,model/gltf-binary" onChange={(e) => e.target.files?.[0] && openFile(e.target.files[0])} />
        <p className="hint">뷰포트에 파일을 끌어다 놓아도 됩니다. 3D는 <b>GLB만 지원</b>합니다 (.gltf + 외부 .bin/텍스처는 미지원).</p>
        <div className="src-name" data-testid="source-name">
          {src.name} {src.kind === 'file' && <span className="dim">#{src.hash.slice(0, 8)}</span>}
        </div>
        {status.kind === 'loading' && <p className="hint">불러오는 중…</p>}
        {status.kind === 'error' && <p className="error">{status.message}</p>}
        {status.kind === 'missing' && (
          <div className="relink">
            <p className="error">원본이 이 컴퓨터에 없습니다. 같은 파일을 다시 연결하세요.</p>
            <button onClick={() => relinkIn.current?.click()}>원본 다시 연결…</button>
            <input
              ref={relinkIn}
              type="file"
              hidden
              accept="image/*,.glb"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f || status.ref.kind !== 'file') return;
                const buf = await f.arrayBuffer();
                const hash = await sha256Hex(buf);
                if (hash !== status.ref.hash) notify('다른 파일입니다 (해시 불일치). 새 소스로 연결합니다.', true);
                await putSource({ hash, name: f.name, mime: f.type || status.ref.mime, blob: new Blob([buf], { type: f.type }) });
                update((s) => ({ ...s, source: { ...(status.ref as Extract<typeof status.ref, { kind: 'file' }>), hash, name: f.name } }));
              }}
            />
          </div>
        )}
      </Section>

      {isImage && status.kind === 'ready' && status.mode === 'image' && (
        <Section title="이미지 옵션" right={<span className="badge">2.5D · 뒷면 없음</span>}>
          <div className="row gap">
            <label className="chk">
              <input type="checkbox" checked={showOrig} onChange={(e) => setShowOrig(e.target.checked)} /> 원본 보기
            </label>
            <label className="chk">
              <input type="checkbox" data-testid="show-mask" checked={showMask} onChange={(e) => setShowMask(e.target.checked)} /> 결과 마스크
            </label>
          </div>
          <div className="thumbs">
            {showOrig && origUrl && <img className="thumb checker-bg" src={origUrl} alt="원본" />}
            {showMask && imageField && <MaskPreview field={imageField} />}
          </div>
          <p className="hint">
            {status.img.width}×{status.img.height}px · {status.img.hasAlpha ? '투명 PNG — 투명 픽셀 제외' : '불투명 이미지'}
            {imageField && ` · 유효 ${imageField.valid.length.toLocaleString()}px`}
          </p>
          {fieldError && <p className="error">{fieldError}</p>}
          {status.img.hasAlpha ? (
            <NumField label="알파 임계" value={state.image.alphaThreshold} min={1} max={255} step={1} def={DEFAULT_IMAGE.alphaThreshold} onChange={(v) => update((s) => ({ ...s, image: { ...s.image, alphaThreshold: v } }))} />
          ) : (
            <>
              <label className="chk">
                <input type="checkbox" checked={state.image.includeBackground} onChange={(e) => update((s) => ({ ...s, image: { ...s.image, includeBackground: e.target.checked } }))} /> 배경 포함 (전체 픽셀 사용)
              </label>
              {!state.image.includeBackground && (
                <>
                  <div className="row">
                    <span className="lbl">색상 키</span>
                    <HexInput value={state.image.keyColor} onChange={(v) => update((s) => ({ ...s, image: { ...s.image, keyColor: v } }))} />
                  </div>
                  <NumField label="허용오차" value={state.image.keyTolerance} min={0} max={1} step={0.01} def={DEFAULT_IMAGE.keyTolerance} onChange={(v) => update((s) => ({ ...s, image: { ...s.image, keyTolerance: v } }))} />
                  <p className="hint">키 색과 가까운 픽셀만 제외합니다. 흰 옷·검은 데님이 지워지면 허용오차를 낮추거나 ‘배경 포함’을 켜세요.</p>
                </>
              )}
            </>
          )}
          <NumField label="부조 깊이" value={state.image.relief} min={0} max={0.6} step={0.01} def={DEFAULT_IMAGE.relief} title="0 = 평면. 저주파 명암 기반 얕은 부조" onChange={(v) => update((s) => ({ ...s, image: { ...s.image, relief: v } }))} testId="relief" />
          <NumField label="경계 비율" value={state.look.edgeRatio} min={0} max={1} step={0.01} def={0.35} title="명암·색 변화가 큰 경계 샘플 비율 (나머지는 균일 면)" onChange={(v) => update((s) => ({ ...s, look: { ...s.look, edgeRatio: v } }))} testId="edge-ratio" />
        </Section>
      )}
      {isMesh && status.kind === 'ready' && status.mode === 'mesh' && (
        <Section title="3D 옵션" right={<span className="badge">3D 표면</span>}>
          <p className="hint" data-testid="mesh-info">
            메시 {status.field.meshCount}개 · 삼각형 {status.field.triCount.toLocaleString()}개 · 면적 비례 표면 샘플
          </p>
          <p className="hint">뷰포트 드래그 = 회전 · Shift/우클릭 드래그 = 팬 · 휠 = 줌. 인스펙터 ‘카메라’에서 정면 복귀.</p>
        </Section>
      )}

      <Section title="시작 템플릿">
        {TEMPLATES.map((t) => (
          <div className="tpl" key={t.id}>
            <div>
              <b>{t.name}</b>
              <div className="dim">{t.note}</div>
            </div>
            <div className="row gap">
              <button data-testid={`tpl-${t.id}`} onClick={() => update((s) => applyTemplate(s, t, true))}>열기</button>
              <button data-testid={`tpl-look-${t.id}`} title="소스는 그대로 두고 입자·모션·팔레트만" onClick={() => update((s) => applyTemplate(s, t, false))}>룩만</button>
            </div>
          </div>
        ))}
      </Section>

      <Section title="전체 설정 프리셋">
        <p className="hint">소스 참조·해시, 입자·모션·부유, 색·팔레트·비중, 시드, 타이밍, 카메라 구도, 판형·배경 출력까지 한 번에 저장합니다. 원본 파일은 이 브라우저에 따로 보관됩니다.</p>
        <div className="row gap">
          <input className="text" data-testid="preset-name" value={presetName} onChange={(e) => setPresetName(e.target.value)} />
          <button
            data-testid="preset-save"
            onClick={() => {
              const p = savePreset(makePreset(presetName.trim() || '프리셋', state));
              refresh();
              notify(`“${p.name}” 저장됨`);
            }}
          >
            저장
          </button>
        </div>
        <ul className="presets" data-testid="preset-list">
          {presets.map((p) => (
            <li key={p.name}>
              <span className="pname" title={p.savedAt}>{p.name}</span>
              <button onClick={() => loadPreset(p)}>열기</button>
              <button
                title="현재 설정으로 이 프리셋을 덮어씁니다"
                onClick={() => {
                  if (!confirm(`“${p.name}”을 현재 설정으로 갱신할까요?`)) return;
                  savePreset(makePreset(p.name, state), true);
                  refresh();
                  notify(`“${p.name}” 갱신됨`);
                }}
              >
                갱신
              </button>
              <button onClick={() => (savePreset({ ...structuredClone(p), name: p.name + ' 복제' }), refresh())}>복제</button>
              <button onClick={() => downloadBlob(new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' }), `${p.name}.pfs.json`)}>JSON</button>
              <button
                className="danger"
                onClick={() => {
                  if (confirm(`“${p.name}” 프리셋을 삭제할까요?`)) {
                    deletePreset(p.name);
                    refresh();
                  }
                }}
              >
                삭제
              </button>
            </li>
          ))}
          {presets.length === 0 && <li className="dim">저장된 프리셋 없음</li>}
        </ul>
        <div className="row gap">
          <button data-testid="preset-export-current" onClick={() => downloadBlob(new Blob([JSON.stringify(makePreset(presetName, state), null, 2)], { type: 'application/json' }), `${presetName || 'preset'}.pfs.json`)}>
            현재 설정 JSON
          </button>
          <button onClick={() => jsonIn.current?.click()}>JSON 가져오기</button>
          <input
            ref={jsonIn}
            data-testid="preset-import"
            type="file"
            hidden
            accept="application/json,.json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                const p = parsePresetJson(await f.text());
                const saved = savePreset(p); // 같은 이름이면 새 이름으로 추가 (덮어쓰지 않음)
                refresh();
                loadPreset(saved);
              } catch (err) {
                notify((err as Error).message, true);
              }
            }}
          />
        </div>
      </Section>
    </div>
  );
});
