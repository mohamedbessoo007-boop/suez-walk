import http from 'http'; import fs from 'fs'; import path from 'path'; import puppeteer from 'puppeteer';
const ROOT = path.resolve('.');
const MIME={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.bin':'application/octet-stream','.gz':'application/gzip','.webp':'image/webp'};
const server=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p==='/')p='/index.html';const f=path.join(ROOT,p);
 if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){r.writeHead(404);return r.end('x');}
 r.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream','Content-Encoding':f.endsWith('.gz')?'gzip':'identity'});fs.createReadStream(f).pipe(r);});
await new Promise(r=>server.listen(8095,r));
const b=await puppeteer.launch({headless:'new',args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const p=await b.newPage(); await p.setViewport({width:640,height:1136});
p.on('pageerror',e=>console.log('PAGEERROR',e.message));
await p.goto('http://127.0.0.1:8095/');
await p.waitForFunction('window.__suez!==undefined',{timeout:120000});
await new Promise(r=>setTimeout(r,1800));
await p.evaluate(()=>document.querySelector('#go').click());
await p.evaluate(()=>document.getElementById('intro').classList.add('hide'));
await new Promise(r=>setTimeout(r,300));
// drive a real distance by stepping physics directly, then render once
const res = await p.evaluate(()=>{
  const {S, driveTick, renderer, scene, camera} = window.__suez;
  S.mode='drive'; S.py=1.22; if(S.carRig) S.carRig.rig.visible=true;
  camera.fov=80; camera.updateProjectionMatrix();
  const x0=S.px, z0=S.pz;
  for(let i=0;i<420;i++) driveTick(1/30, 0, 1);
  camera.position.set(S.px,S.py,S.pz); camera.rotation.set(0,0,0); camera.rotateY(S.yaw);
  for(const m of S.modules) if(m.update) m.update(1/30, camera);
  renderer.render(scene, camera);
  return {moved: Math.hypot(S.px-x0,S.pz-z0).toFixed(1), speed:(S.driveSpeed*3.6).toFixed(0), onRoad:S.roadTest(S.px,S.pz,0.6)};
});
console.log('drive', JSON.stringify(res));
await p.evaluate(()=>document.getElementById('intro').classList.add('hide'));
await p.screenshot({path:'/tmp/cabin_day.png'});
// night
await p.evaluate(()=>{
  const {S, renderer, scene, camera} = window.__suez;
  S.night=1; S.nightTarget=1; window.__suez.applyNight(1);
  for(const m of S.modules) { if(m.setNight) m.setNight(1,true); if(m.update) m.update(1/30,camera); }
  window.__suez.driveTick(1/30,0,1);
  renderer.render(scene,camera);
});
await new Promise(r=>setTimeout(r,800));
await p.evaluate(()=>document.getElementById('intro').classList.add('hide'));
await p.screenshot({path:'/tmp/cabin_night.png'});
await b.close(); server.close();
