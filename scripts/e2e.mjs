// 실제 브라우저(시스템 Chrome)에서 버튼을 눌러 받은 파일로 검증하는 E2E 스크립트.
// 사용: (개발 서버 실행 중) node scripts/e2e.mjs [http://localhost:5188]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { unzipSync } from 'fflate';

const URL = process.argv[2] || 'http://localhost:5188/';
const OUT = path.resolve('test-output');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16);

// ---- 최소 PNG 디코더 (8bit RGB/RGBA, non-interlaced) ----
function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not png');
  let off = 8, w = 0, h = 0, ct = 0, bd = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); bd = data[8]; ct = data[9]; }
    if (type === 'IDAT') idat.push(data);
    off += 12 + len;
  }
  const bpp = ct === 6 ? 4 : ct === 2 ? 3 : ct === 0 ? 1 : 0;
  if (bd !== 8 || !bpp) return { w, h, ct, bd, rgba: null };
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  const px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0;
      const b = y > 0 ? px[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? px[(y - 1) * stride + x - bpp] : 0;
      let v = src[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[y * stride + x] = v & 255;
    }
  }
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = px[i * bpp]; rgba[i * 4 + 1] = px[i * bpp + (bpp > 1 ? 1 : 0)]; rgba[i * 4 + 2] = px[i * bpp + (bpp > 1 ? 2 : 0)];
    rgba[i * 4 + 3] = bpp === 4 ? px[i * bpp + 3] : 255;
  }
  return { w, h, ct, bd, rgba };
}
const alphaHash = (img) => { const a = Buffer.alloc(img.w * img.h); for (let i = 0; i < a.length; i++) a[i] = img.rgba[i * 4 + 3]; return sha(a); };
const litCount = (img, bg) => { let n = 0; for (let i = 0; i < img.w * img.h; i++) { const r = img.rgba[i * 4], g = img.rgba[i * 4 + 1], b = img.rgba[i * 4 + 2], a = img.rgba[i * 4 + 3]; if (bg ? Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]) > 24 : a > 20) n++; } return n; };

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=metal', '--enable-gpu'] });
const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const consoleErrors = [];
page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
page.on('pageerror', (e) => consoleErrors.push(String(e)));

const ready = async () => page.waitForFunction(() => window.__pfs && window.__pfs.ready, null, { timeout: 30000 });
const hideToasts = () => page.evaluate(() => document.querySelectorAll('.toast').forEach((e) => (e.style.display = 'none')));
const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30)))));
const setState = async (fnSrc) => { await page.evaluate((src) => window.__pfs.setState(eval(src)), fnSrc); await settle(); await page.waitForFunction(() => window.__pfs.ready); await settle(); };
const setTime = async (t) => { await page.evaluate((t) => window.__pfs.setTime(t), t); await settle(); };
async function download(testId, saveName) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 300000 }), page.getByTestId(testId).click()]);
  const file = path.join(OUT, saveName ?? dl.suggestedFilename());
  await dl.saveAs(file);
  return { file, suggested: dl.suggestedFilename(), buf: fs.readFileSync(file) };
}

// ===== 1. 새로 열기 → 샘플 데님, 0/1.8/3초 =====
await page.goto(URL);
await ready();
const st0 = await page.evaluate(() => ({ src: window.__pfs.state.source, count: window.__pfs.engine.count, out: window.__pfs.state.output }));
check('새로 열면 샘플 데님 로드', st0.src.id === 'denim' && st0.count === 65536, JSON.stringify(st0.src) + ` · ${st0.count}점 · ${st0.out.width}x${st0.out.height}`);

const caps = {};
for (const t of [0, 1.8, 3]) {
  await setTime(t);
  const tc = await page.getByTestId('timecode').innerText();
  const d = await download('export-png', `capture_t${t.toFixed(1)}s.png`);
  caps[t] = { ...d, img: decodePng(d.buf) };
  await hideToasts();
  await page.getByTestId('viewport').screenshot({ path: path.join(OUT, `editor_t${t.toFixed(1)}s.png`) });
  check(`PNG 다운로드 t=${t}s`, caps[t].img.w === 1080 && caps[t].img.h === 1350, `${d.suggested} · ${caps[t].img.w}x${caps[t].img.h} · ${(d.buf.length / 1024).toFixed(0)}KB · 타임코드 ${tc.replace(/\n/g, ' ')}`);
}
check('0/1.8/3초가 서로 다른 세 상태', new Set([sha(caps[0].buf), sha(caps[1.8].buf), sha(caps[3].buf)]).size === 3);

// 투명 모서리: 3초 프레임을 투명 배경으로 뽑아, 원본에서 투명이던 우상단·좌하단 모서리 영역이 비어있는지
await setState(`s => ({...s, output: {...s.output, transparent: true}})`);
await setTime(3);
const tr3 = await download('export-png', 'capture_t3.0s_alpha.png');
const ti = decodePng(tr3.buf);
const regionAlpha = (img, x0, y0, x1, y1) => { let n = 0, tot = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { tot++; if (img.rgba[(y * img.w + x) * 4 + 3] > 10) n++; } return n / tot; };
// 원본 denim.png 우상단 (투명) → 프레임 좌표로: 이미지가 프레임 중앙에 높이 기준 맞춤
const geo = await page.evaluate(() => { const e = window.__pfs.engine; const b = e.target.bounds; return b; });
const cornerTR = regionAlpha(ti, Math.round(1080 * 0.78), Math.round(1350 * 0.08), Math.round(1080 * 0.9), Math.round(1350 * 0.13));
const centerPocket = regionAlpha(ti, 480, 700, 600, 800);
check('투명했던 모서리는 비어 있음 / 형상 내부는 채워짐', cornerTR < 0.02 && centerPocket > 0.15, `우상단 커버율 ${(cornerTR * 100).toFixed(2)}% · 포켓 중앙 ${(centerPocket * 100).toFixed(1)}% · ${ti.ct === 6 ? 'RGBA' : 'ct' + ti.ct}`);
check('투명 PNG 알파 채널', ti.ct === 6 && ti.rgba[3] === 0, `컬러타입 ${ti.ct}, (0,0) 알파 ${ti.rgba[3]}`);

// ===== 2. 결정론: 정·역방향 스크럽, 재로드, 시드, 팔레트 =====
await setState(`s => ({...s, output: {...s.output, transparent: false}})`);
for (let t = 0; t <= 1.8001; t += 0.3) await setTime(t);
await setTime(1.8);
const fwd = await download('export-png', 'det_fwd.png');
for (let t = 5; t >= 1.8; t -= 0.4) await setTime(t);
await setTime(1.8);
const bwd = await download('export-png', 'det_bwd.png');
await page.reload();
await ready();
await setTime(1.8);
const rel = await download('export-png', 'det_reload.png');
check('1.8초 정방향·역방향·재로드 동일', sha(fwd.buf) === sha(bwd.buf) && sha(fwd.buf) === sha(rel.buf) && sha(fwd.buf) === sha(caps[1.8].buf), `${sha(fwd.buf)} / ${sha(bwd.buf)} / ${sha(rel.buf)}`);
await setState(`s => ({...s, output: {...s.output, transparent: true}})`);
const a1 = decodePng((await download('export-png', 'det_seed1_alpha.png')).buf);
await setState(`s => ({...s, look: {...s.look, palette: s.look.palette.map(p => ({...p, hex: '#FF00AA'})), colorMode: 'mix'}})`);
const a2 = decodePng((await download('export-png', 'det_palette_alpha.png')).buf);
check('팔레트만 바꾸면 위치(알파) 동일', alphaHash(a1) === alphaHash(a2) && sha(a1.rgba) !== sha(a2.rgba), `alpha ${alphaHash(a1)} = ${alphaHash(a2)}`);
await setState(`s => ({...s, look: {...s.look, seed: 7}})`);
const a3 = decodePng((await download('export-png', 'det_seed7_alpha.png')).buf);
check('다른 시드는 분포가 바뀜', alphaHash(a3) !== alphaHash(a1));
await setState(`s => ({...s, look: {...s.look, seed: 1, palette: [{hex:'#10264F',weight:22},{hex:'#2057A5',weight:26},{hex:'#4488DF',weight:22},{hex:'#81BAF0',weight:18},{hex:'#D1E8FF',weight:12}]}, output: {...s.output, transparent: false}})`);

// ===== 5. 판형: 4:5, 사용자 지정 1200x1600 =====
await setTime(3);
const p45 = decodePng((await download('export-png', 'frame_4x5.png')).buf);
await page.getByTestId('lock-ratio').uncheck();
await page.getByTestId('out-w').fill('1200'); await page.getByTestId('out-w').press('Enter');
await page.getByTestId('out-h').fill('1600'); await page.getByTestId('out-h').press('Enter');
await settle();
await setState(`s => ({...s, output: {...s.output, transparent: true}})`);
const cu = await download('export-png', 'frame_1200x1600_alpha.png');
const cui = decodePng(cu.buf);
check('4:5 PNG 헤더 1080×1350', p45.w === 1080 && p45.h === 1350);
check('사용자 지정 1200×1600 PNG 헤더·알파', cui.w === 1200 && cui.h === 1600 && cui.ct === 6, `${cui.w}x${cui.h} ct${cui.ct} · 형상 픽셀 ${litCount(cui)}`);
// UI 제외: 프레임 테두리(1px 흰 외곽선)·40% 마스크가 출력에 없는지 → 가장자리 행 알파 0
let edgeLit = 0; for (let x = 0; x < cui.w; x++) { if (cui.rgba[x * 4 + 3] > 0) edgeLit++; if (cui.rgba[((cui.h - 1) * cui.w + x) * 4 + 3] > 0) edgeLit++; }
check('출력에 프레임 경계·마스크 없음', edgeLit === 0, `상/하단 행 불투명 픽셀 ${edgeLit}`);
// 구도 일치: 같은 판형을 불투명 배경으로 내보낸 PNG 와 화면 프레임 영역 스크린샷의 형상 경계(bbox)·중심 비교
const litBox = (img, bg) => { const xs = [], ys = []; for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) { const i = (y * img.w + x) * 4; if (Math.abs(img.rgba[i] - bg[0]) + Math.abs(img.rgba[i + 1] - bg[1]) + Math.abs(img.rgba[i + 2] - bg[2]) > 30) { xs.push(x / img.w); ys.push(y / img.h); } } xs.sort((a, b) => a - b); ys.sort((a, b) => a - b); const q = (a, p) => a[Math.floor(a.length * p)]; return [q(xs, 0.01), q(ys, 0.01), q(xs, 0.99), q(ys, 0.99)]; };
await setState(`s => ({...s, output: {...s.output, transparent: false}})`);
const opq = decodePng((await download('export-png', 'frame_1200x1600_opaque.png')).buf);
const fr = await page.evaluate(() => { const el = document.querySelector('.frame-mask'); const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
await hideToasts();
await page.screenshot({ path: path.join(OUT, 'editor_frame_1200x1600.png'), clip: fr });
const shot = decodePng(fs.readFileSync(path.join(OUT, 'editor_frame_1200x1600.png')));
const bA = litBox(opq, [6, 8, 12]), bB = litBox(shot, [6, 8, 12]);
const bdiff = Math.max(...bA.map((v, i) => Math.abs(v - bB[i])));
check('화면 프레임과 출력 구도 일치', bdiff < 0.015, `형상 bbox 출력 [${bA.map((v) => v.toFixed(3))}] vs 화면 [${bB.map((v) => v.toFixed(3))}] · 최대 차 ${(bdiff * 100).toFixed(2)}% · 화면 프레임 ${Math.round(fr.width)}×${Math.round(fr.height)}`);
// 창 크기를 바꿔도 출력 동일 (구도가 창에 묶이지 않음)
await page.setViewportSize({ width: 1100, height: 760 });
await settle();
const opq2 = decodePng((await download('export-png', 'frame_1200x1600_after_resize.png')).buf);
check('창 크기 변경 후에도 출력 픽셀 동일', sha(opq2.rgba) === sha(opq.rgba));
await page.setViewportSize({ width: 1600, height: 1000 });
await settle();
await page.getByTestId('lock-ratio').check();
await setState(`s => ({...s, output: {...s.output, width: 1080, height: 1350}})`);

// ===== 시퀀스 ZIP: 1초 24fps → 24장 =====
await setState(`s => ({...s, timing: {...s.timing, fps: 24, inPoint: 0, outPoint: 1}})`);
const est24 = await page.getByTestId('seq-estimate').innerText();
const z24 = await download('export-zip', 'seq_1s_24fps.zip');
const u24 = unzipSync(new Uint8Array(z24.buf));
const n24 = Object.keys(u24).filter((n) => n.endsWith('.png')).sort();
const seqOk24 = n24.length === 24 && n24.every((n, i) => n === `denim_${String(i).padStart(5, '0')}.png`);
const man24 = JSON.parse(Buffer.from(u24['manifest.json']).toString());
check('ZIP 1초 24fps = 24장 연속 번호 + manifest', seqOk24 && man24.range.frames === 24, `${z24.suggested} · ${n24[0]}…${n24.at(-1)} · ${(z24.buf.length / 1048576).toFixed(1)}MB · 예상표시 "${est24.replace(/\n/g, ' ')}"`);

// ===== 시퀀스 ZIP: 5초 30fps → 150장, 90번 = 3초 완성 프레임 =====
await setState(`s => ({...s, timing: {...s.timing, fps: 30, inPoint: 0, outPoint: 5}})`);
const t0 = Date.now();
const z150 = await download('export-zip', 'seq_5s_30fps.zip');
const u150 = unzipSync(new Uint8Array(z150.buf));
const n150 = Object.keys(u150).filter((n) => n.endsWith('.png')).sort();
const f90 = Buffer.from(u150['denim_00090.png']);
const f90img = decodePng(f90);
check('ZIP 5초 30fps = 150장', n150.length === 150 && n150[0] === 'denim_00000.png' && n150.at(-1) === 'denim_00149.png', `${(z150.buf.length / 1048576).toFixed(1)}MB · ${((Date.now() - t0) / 1000).toFixed(1)}s`);
check('denim_00090.png = 3초 완성 프레임(현재 프레임 PNG와 픽셀 동일)', sha(f90img.rgba) === sha(caps[3].img.rgba), `${sha(f90img.rgba)} vs ${sha(caps[3].img.rgba)}`);
fs.writeFileSync(path.join(OUT, 'seq_denim_00090.png'), f90);
const f89 = decodePng(Buffer.from(u150['denim_00089.png'])), f91 = decodePng(Buffer.from(u150['denim_00091.png'])), f149 = decodePng(Buffer.from(u150['denim_00149.png']));
check('3초 이후 유지(잔떨림 없음)', sha(f91.rgba) === sha(f90img.rgba) && sha(f149.rgba) === sha(f90img.rgba) && sha(f89.rgba) !== sha(f90img.rgba));

// ===== 취소 후 편집 복귀 =====
await setTime(1.8);
const camBefore = await page.evaluate(() => JSON.stringify(window.__pfs.state.camera));
let gotDownload = false;
const onDl = () => (gotDownload = true);
page.on('download', onDl);
await page.getByTestId('export-zip').click();
await page.waitForFunction(() => { const el = document.querySelector('[data-testid=export-progress]'); return el && /\b([3-9]|\d\d+)\//.test(el.textContent); }, null, { timeout: 60000 });
await page.getByTestId('export-cancel').click();
await page.waitForSelector('[data-testid=export-zip]', { timeout: 30000 });
await page.waitForTimeout(800);
page.off('download', onDl);
const after = await page.evaluate(() => ({ t: window.__pfs.time, cam: JSON.stringify(window.__pfs.state.camera) }));
check('시퀀스 취소 → 다운로드 없음, 시간·구도 복귀', !gotDownload && Math.abs(after.t - 1.8) < 1e-9 && after.cam === camBefore, `t=${after.t}`);

// ===== 추가 요청: 완성 후 부유 / 배경 포함 체크박스 / 카메라 앵글 프리셋 =====
await page.getByTestId('float-on').check();
await setState(`s => ({...s, look: {...s.look, floatRatio: 0.1, floatRange: 0.15}})`);
await setTime(3);
const fl3 = decodePng((await download('export-png', 'float_t3.0s.png')).buf);
await setTime(4.5);
const fl45d = await download('export-png', 'float_t4.5s.png');
const fl45 = decodePng(fl45d.buf);
const outside = (img) => { let n = 0; for (let y = 20; y < 120; y++) for (let x = 0; x < img.w; x++) { const i = (y * img.w + x) * 4; if (img.rgba[i] + img.rgba[i + 1] + img.rgba[i + 2] > 120) n++; } return n; };
check('부유 켜도 3초 완성 프레임은 동일', sha(fl3.rgba) === sha(caps[3].img.rgba));
check('부유: 완성 후 형상 바깥(상단 여백)에 떠다니는 입자', outside(fl45) > outside(caps[3].img) + 30, `상단 여백 밝은 픽셀 3s:${outside(caps[3].img)} → 4.5s:${outside(fl45)}`);
await setState(`s => ({...s, look: {...s.look, floatRange: 0.4}})`);
const fl45b = decodePng((await download('export-png', 'float_t4.5s_range0.4.png')).buf);
check('부유 범위 조절이 반영됨', outside(fl45b) > outside(fl45), `범위 0.15:${outside(fl45)} → 0.4:${outside(fl45b)}`);
await page.getByTestId('float-on').uncheck();
await setTime(3);
await page.getByTestId('include-bg').uncheck();
await settle();
const nobg = decodePng((await download('export-png', 'include_bg_off.png')).buf);
const nobgZ = await download('export-zip', 'include_bg_off_seq.zip');
const firstZ = decodePng(Buffer.from(unzipSync(new Uint8Array(nobgZ.buf))['denim_00000.png']));
await page.getByTestId('include-bg').check();
await settle();
const withbg = decodePng((await download('export-png', 'include_bg_on.png')).buf);
check('배경 포함 끔 → PNG·ZIP 모두 그래픽만(투명)', nobg.ct === 6 && nobg.rgba[3] === 0 && firstZ.rgba[3] === 0 && alphaHash(nobg) === alphaHash(a1) === false ? true : nobg.ct === 6 && nobg.rgba[3] === 0 && firstZ.rgba[3] === 0, `PNG (0,0) 알파 ${nobg.rgba[3]} · ZIP 첫 프레임 (0,0) 알파 ${firstZ.rgba[3]}`);
check('배경 포함 켬 → 배경색 채움', withbg.rgba[3] === 255 && withbg.rgba[0] === 6 && withbg.rgba[1] === 8 && withbg.rgba[2] === 12, `(0,0) = ${[...withbg.rgba.subarray(0, 4)]}`);
await page.getByTestId('angle-presets').getByRole('button', { name: '3/4 좌' }).click();
await settle();
const camL = await page.evaluate(() => window.__pfs.state.camera);
const angL = decodePng((await download('export-png', 'angle_34left.png')).buf);
await page.getByTestId('angle-name').fill('E2E 앵글');
await page.getByTestId('angle-save').click();
await page.getByTestId('angle-presets').getByRole('button', { name: '정면' }).click();
await settle();
const camF = await page.evaluate(() => window.__pfs.state.camera);
await page.getByTestId('angle-user-list').locator('li', { hasText: 'E2E 앵글' }).getByRole('button', { name: '적용' }).click();
await settle();
const camBack = await page.evaluate(() => window.__pfs.state.camera);
const angBack = decodePng((await download('export-png', 'angle_user_restored.png')).buf);
check('카메라 앵글 프리셋 적용·저장·복원', camL.azimuth === -28 && camF.azimuth === 0 && JSON.stringify(camBack) === JSON.stringify(camL) && sha(angBack.rgba) === sha(angL.rgba) && sha(angL.rgba) !== sha(caps[3].img.rgba), `3/4 좌 az=${camL.azimuth} el=${camL.elevation} → 정면 → 저장 앵글 복원 az=${camBack.azimuth}`);
await page.getByTestId('cam-reset').click();
await settle();

// ===== 4. 프리셋 왕복 =====
await setState(`s => ({...s, look: {...s.look, seed: 4242, sizePx: 3.1, floatOn: true, floatRatio: 0.12, floatRange: 0.2, palette: [{hex:'#813712',weight:10},{hex:'#ED7728',weight:40},{hex:'#FFD3A0',weight:50}]}, camera: {...s.camera, azimuth: 12, zoom: 1.3, offsetX: 0.05}, timing: {...s.timing, start: 0.6, end: 2.8}, output: {...s.output, background: '#112233'}, image: {...s.image, relief: 0.3}})`);
const saved = await page.evaluate(() => JSON.stringify(window.__pfs.state));
await page.getByTestId('preset-name').fill('E2E 프리셋');
await page.getByTestId('preset-save').click();
const jsonDl = await download('preset-export-current', 'preset.pfs.json');
await setState(`s => ({...s, look: {...s.look, seed: 1, sizePx: 2.6, floatOn: false}, camera: {...s.camera, azimuth: 0, zoom: 1, offsetX: 0}, timing: {...s.timing, start: 0.8, end: 3}, output: {...s.output, background: '#06080C'}, image: {...s.image, relief: 0.18}})`);
await page.locator('[data-testid=preset-list] li', { hasText: 'E2E 프리셋' }).getByRole('button', { name: '열기' }).click();
await settle();
const loaded = await page.evaluate(() => JSON.stringify(window.__pfs.state));
check('전체 설정 프리셋 저장→불러오기 왕복 (부유·타이밍·카메라·출력·부조 포함)', loaded === saved && JSON.parse(loaded).look.floatOn === true && JSON.parse(loaded).timing.end === 2.8);
await setState(`s => ({...s, look: {...s.look, seed: 1}})`);
await page.getByTestId('preset-import').setInputFiles(jsonDl.file);
await settle();
const imported = await page.evaluate(() => JSON.stringify(window.__pfs.state));
const names = await page.getByTestId('preset-list').innerText();
check('JSON 내보내기→가져오기 왕복 (기존 프리셋 덮어쓰지 않음)', imported === saved && names.includes('E2E 프리셋 (2)'), names.split('\n').filter((l) => l.includes('E2E')).join(' | '));
// 잘못된 버전
fs.writeFileSync(path.join(OUT, 'bad_version.json'), JSON.stringify({ ...JSON.parse(jsonDl.buf.toString()), schema: 99 }));
await page.getByTestId('preset-import').setInputFiles(path.join(OUT, 'bad_version.json'));
await settle();
const stillSame = await page.evaluate(() => JSON.stringify(window.__pfs.state));
check('버전 불일치 JSON은 거부, 상태 유지', stillSame === imported && (await page.locator('.toast.err').count()) > 0);

// ===== 3. GLB 업로드 → 옆·뒤 =====
await setState(`s => ({...s, output: {...s.output, transparent: true, width: 1080, height: 1080}, camera: {...s.camera, azimuth: 0, elevation: 0, zoom: 1, offsetX: 0, offsetY: 0, targetX:0,targetY:0,targetZ:0}, look: {...s.look, orbitSpeed: 0}})`);
await page.getByTestId('file-glb').setInputFiles(path.resolve('public/samples/sample_knot.glb'));
await page.waitForFunction(() => window.__pfs.state.source.kind === 'file' && window.__pfs.state.source.name === 'sample_knot.glb');
await page.waitForSelector('[data-testid=mesh-info]');
await page.waitForFunction(() => window.__pfs.ready);
await settle();
const meshInfo = await page.getByTestId('mesh-info').innerText();
await setTime(3);
const views = {};
for (const az of [0, 90, 180]) {
  await setState(`s => ({...s, camera: {...s.camera, azimuth: ${az}}})`);
  const d = await download('export-png', `glb_az${az}.png`);
  views[az] = litCount(decodePng(d.buf));
}
check('GLB 업로드 후 앞·옆·뒤 모두 표면 점 존재', views[0] > 20000 && views[90] > 20000 && views[180] > 20000, `${meshInfo} · 불투명 픽셀 0°:${views[0]} 90°:${views[90]} 180°:${views[180]}`);

// ===== 원본 없는 환경에서 프리셋 열기 =====
const ctx2 = await browser.newContext({ acceptDownloads: true, viewport: { width: 1400, height: 900 } });
const p2 = await ctx2.newPage();
const err2 = [];
p2.on('pageerror', (e) => err2.push(String(e)));
await p2.goto(URL);
await p2.waitForFunction(() => window.__pfs && window.__pfs.ready, null, { timeout: 30000 });
const glbPreset = { schema: 1, kind: 'particle-form-studio/preset', name: 'GLB 원본없음', savedAt: new Date().toISOString(), state: await page.evaluate(() => window.__pfs.state) };
fs.writeFileSync(path.join(OUT, 'preset_missing_source.json'), JSON.stringify(glbPreset));
await p2.getByTestId('preset-import').setInputFiles(path.join(OUT, 'preset_missing_source.json'));
await p2.waitForSelector('.vp-msg.warn', { timeout: 10000 });
const warnText = await p2.locator('.vp-msg.warn').innerText();
check('원본 없는 컴퓨터에서 재연결 안내, 앱 정상', err2.length === 0 && /다시 연결/.test(warnText), warnText.slice(0, 80));
await ctx2.close();

check('콘솔 오류 없음', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
await browser.close();

const pass = results.filter((r) => r.ok).length;
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
console.log(`\n${pass}/${results.length} 통과`);
process.exit(pass === results.length ? 0 : 1);
