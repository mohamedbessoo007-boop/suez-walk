import http from 'http'; import fs from 'fs'; import path from 'path'; import puppeteer from 'puppeteer';
const ROOT = path.resolve('.');
const MIME={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.bin':'application/octet-stream','.gz':'application/gzip','.webp':'image/webp'};
const server=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p==='/')p='/index.html';const f=path.join(ROOT,p);
 if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){r.writeHead(404);return r.end('x');}
 r.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream','Content-Encoding':f.endsWith('.gz')?'gzip':'identity'});fs.createReadStream(f).pipe(r);});
await new Promise(r=>server.listen(8097,r));
const b=await puppeteer.launch({headless:'new',args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const p=await b.newPage(); await p.setViewport({width:720,height:1280,deviceScaleFactor:1});
p.on('pageerror',e=>console.log('PAGEERROR',e.message));
await p.goto('http://127.0.0.1:8097/?cine=1');
await p.waitForFunction('window.__suez && typeof window.__suez.cine==="function"',{timeout:180000});

// put the car on the lit cine street, pointing down the road, moving
const info=await p.evaluate(()=>{
  const z=window.__suez, S=z.S;
  document.querySelector('#intro').classList.add('hide');
  S.running=true;
  z.cine(6);
  const cam=z.camera;
  S.px=cam.position.x; S.pz=cam.position.z; S.py=1.22;
  const e=new (Object.getPrototypeOf(cam.rotation).constructor)();
  const yaw=Math.atan2(-cam.matrixWorld.elements[8], -cam.matrixWorld.elements[10]);
  S.yaw=yaw; S.pitch=-0.02;
  S.mode='drive'; S.driveSpeed=13.5;
  S.night=0;S.nightTarget=0;z.applyNight(0);
  for(const m of S.modules) if(m.setNight) m.setNight(0,true);
  S.carRig.rig.visible=true; S.carRig.beamMat.opacity=0;
  cam.fov=80; cam.updateProjectionMatrix();
  for(let i=0;i<3;i++) z.driveTick(1/60, 0.55, 1);
  z.renderer.render(z.scene, cam);
  return {x:S.px,z:S.pz,yaw:+yaw.toFixed(3),speed:S.driveSpeed,road:(z.cineInfo&&z.cineInfo.road)||''};
});
console.log('pose',JSON.stringify(info));
await new Promise(r=>setTimeout(r,1500));
await p.screenshot({path:'/tmp/cabin_day2.png'});

await p.evaluate(()=>{
  const z=window.__suez,S=z.S;
  S.night=1;S.nightTarget=1;z.applyNight(1);
  for(const m of S.modules) if(m.setNight) m.setNight(1,true);
  S.driveSpeed=13.5; S.carRig.beamMat.opacity=0.85;
  for(let i=0;i<3;i++) z.driveTick(1/60, 0.55, 1);
  z.renderer.render(z.scene,z.camera);
});
await new Promise(r=>setTimeout(r,1500));
await p.screenshot({path:'/tmp/cabin_night2.png'});
await b.close(); server.close();
