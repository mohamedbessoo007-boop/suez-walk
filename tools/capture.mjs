import http from 'http';
import fs from 'fs';
import path from 'path';
import puppeteer from 'puppeteer';

const ROOT = path.resolve('.');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.bin': 'application/octet-stream', '.gz': 'application/gzip', '.webp': 'image/webp', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('x'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream',
    'Content-Encoding': f.endsWith('.gz') ? 'gzip' : 'identity' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(8097, r));

const W = +(process.env.CW || 720), H = +(process.env.CH || 1280);
const FPS = +(process.env.FPS || 15), SECS = +(process.env.SECS || 34);
const OUT = process.env.OUT || '/tmp/frames';
const START = +(process.env.START || 0);
if (START === 0) fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  headless: 'new',
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
         '--enable-webgl', '--ignore-gpu-blocklist', `--window-size=${W},${H}`]
});
const page = await browser.newPage();
await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto('http://127.0.0.1:8097/?cine=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__suez && window.__suez.cine', { timeout: 120000 });
const info = await page.evaluate(() => window.__suez.cineInfo);
console.log('cine path', JSON.stringify(info));

const CABIN = process.env.CABIN === '1';
if (CABIN) {
  const ok = await page.evaluate(() => {
    const z = window.__suez, S = z.S;
    document.querySelector('#intro').classList.add('hide');
    S.running = true;
    S.mode = 'drive';
    S.night = 1; S.nightTarget = 1;
    z.applyNight(1);
    for (const m of S.modules) if (m.setNight) m.setNight(1, true);
    z.camera.fov = 80; z.camera.updateProjectionMatrix();
    S.carRig.rig.visible = true;
    S.carRig.beamMat.opacity = 0.9;
    z.renderer.shadowMap.enabled = false;
    window.__driveFrame = (t) => {
      const realRender = z.renderer.render.bind(z.renderer);
      z.renderer.render = () => {};
      z.cine(t);
      z.renderer.render = realRender;
      const c = z.camera, m = c.matrixWorld.elements;
      S.px = c.position.x; S.pz = c.position.z; S.py = 1.22;
      S.yaw = Math.atan2(-m[8], -m[10]);
      S.pitch = -0.015;
      S.driveSpeed = 8.5;
      z.driveTick(1 / 60, 0.30, 1);
      z.renderer.render(z.scene, c);
      return true;
    };
    return !!S.carRig;
  });
  console.log('cabin rig', ok);
}

const N = Math.round(FPS * SECS);
const COUNT = +(process.env.COUNT || N);
const END = Math.min(N, START + COUNT);
const t0 = Date.now();
for (let i = START; i < END; i++) {
  const t = i / FPS;
  await page.evaluate((tt) => (window.__driveFrame ? window.__driveFrame(tt) : window.__suez.cine(tt)), t);
  await page.screenshot({ path: path.join(OUT, 'f' + String(i).padStart(4, '0') + '.jpg'), type: 'jpeg', quality: 92 });
  if ((i - START) % 20 === 0) {
    const el = (Date.now() - t0) / 1000;
    console.log(`frame ${i}/${END}  ${(el / (i - START + 1)).toFixed(2)} s/frame`);
  }
}
console.log('done', END - START, 'frames in', ((Date.now() - t0) / 1000).toFixed(0), 's');
await browser.close();
server.close();
