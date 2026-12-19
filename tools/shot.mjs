import http from 'http';
import fs from 'fs';
import path from 'path';
import puppeteer from 'puppeteer';

const ROOT = path.resolve('.');
const MIME = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json',
  '.bin':'application/octet-stream', '.gz':'application/gzip', '.png':'image/png' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('nope'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream',
    'Content-Encoding': f.endsWith('.gz') ? 'gzip' : 'identity' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(8099, r));

const browser = await puppeteer.launch({
  headless: 'new',
  args: ['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader',
         '--enable-webgl','--ignore-gpu-blocklist','--window-size=1280,800']
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
const errs = [];
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type()+': '+m.text()); });
page.on('pageerror', e => errs.push('PAGEERROR: ' + e.message));
const t0 = Date.now();
await page.goto('http://127.0.0.1:8099/', { waitUntil: 'domcontentloaded' });
try {
  await page.waitForFunction('window.__suez !== undefined', { timeout: 90000 });
} catch (e) {
  console.log('BOOT TIMEOUT'); console.log(errs.join('\n'));
  await page.screenshot({ path: '/tmp/fail.png' });
  await browser.close(); server.close(); process.exit(1);
}
const loadMs = Date.now() - t0;
const stats = await page.evaluate(() => window.__suez.stats);
console.log('LOAD_MS', loadMs, 'STATS', JSON.stringify(stats));
await page.screenshot({ path: '/tmp/s0_intro.png' });
await page.evaluate(() => document.querySelector('#go').click());
await new Promise(r => setTimeout(r, 900));
await page.screenshot({ path: '/tmp/s1_start.png' });

await page.keyboard.down('KeyW');
await new Promise(r => setTimeout(r, 2600));
await page.keyboard.up('KeyW');
await page.screenshot({ path: '/tmp/s2_walk.png' });

const pos1 = await page.evaluate(() => ({ x: window.__suez.S.px, z: window.__suez.S.pz }));

await page.evaluate(() => { window.__suez.S.yaw += 1.6; });
await new Promise(r => setTimeout(r, 400));
await page.screenshot({ path: '/tmp/s3_turn.png' });

const fps = await page.evaluate(() => new Promise(res => {
  let n = 0; const t = performance.now();
  function f(){ n++; if (performance.now() - t < 2000) requestAnimationFrame(f); else res(n / ((performance.now() - t) / 1000)); }
  requestAnimationFrame(f);
}));

await page.evaluate(() => {
  const S = window.__suez.S;
  S.nightTarget = 1; S.night = 1;
  if (window.__suez.applyNight) window.__suez.applyNight(1);
  for (const m of (S.modules || [])) if (typeof m.setNight === 'function') m.setNight(1);
});
await new Promise(r => setTimeout(r, 2500));
await page.screenshot({ path: '/tmp/s4_night.png' });

console.log('POS', JSON.stringify(pos1), 'FPS', fps.toFixed(1));
console.log('ERRORS', errs.length ? errs.slice(0, 12).join('\n') : 'none');
await browser.close(); server.close();
