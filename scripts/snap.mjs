// 빠른 룩 확인: node scripts/snap.mjs "<state 변환 JS>" 0,1.8,3 → test-output/snap_*.png + snap_sheet.png
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const [fnSrc = 's=>s', times = '0,1.8,3', url = 'http://localhost:5188/'] = process.argv.slice(2);
fs.mkdirSync('test-output', { recursive: true });
const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
await p.goto(url);
await p.waitForFunction(() => window.__pfs?.ready, null, { timeout: 30000 });
await p.evaluate((src) => window.__pfs.setState(eval(src)), fnSrc);
await p.waitForTimeout(400);
await p.waitForFunction(() => window.__pfs.ready);
const files = [];
for (const t of times.split(',').map(Number)) {
  const b64 = await p.evaluate(async (t) => {
    const img = window.__pfs.engine.renderOffscreen(window.__pfs.state, t);
    const c = new OffscreenCanvas(img.width, img.height); c.getContext('2d').putImageData(img, 0, 0);
    const blob = await c.convertToBlob({ type: 'image/png' });
    const buf = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode(...buf.subarray(i, i + 32768)); return btoa(s);
  }, t);
  const f = `test-output/snap_${t}.png`; fs.writeFileSync(f, Buffer.from(b64, 'base64')); files.push(f);
}
await b.close();
console.log(files.join('\n'));
