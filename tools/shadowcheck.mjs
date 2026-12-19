import http from 'http'; import fs from 'fs'; import path from 'path'; import puppeteer from 'puppeteer';
const ROOT=path.resolve('.');
const MIME={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.bin':'application/octet-stream','.gz':'application/gzip','.webp':'image/webp'};
const server=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p==='/')p='/index.html';const f=path.join(ROOT,p);
 if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){r.writeHead(404);return r.end('x');}
 r.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream','Content-Encoding':f.endsWith('.gz')?'gzip':'identity'});fs.createReadStream(f).pipe(r);});
await new Promise(r=>server.listen(8099,r));
const b=await puppeteer.launch({headless:'new',args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const p=await b.newPage(); await p.setViewport({width:900,height:620});
p.on('pageerror',e=>console.log('PAGEERROR',e.message));
await p.goto('http://127.0.0.1:8099/');
await p.waitForFunction('window.__suez && window.__suez.S && window.__suez.S.roadTest',{timeout:150000});
await new Promise(r=>setTimeout(r,1500));
const info=await p.evaluate(()=>{
  const z=window.__suez,S=z.S;
  document.querySelector('#intro').classList.add('hide');
  const go=document.querySelector('#go'); if(go) go.click();
  S.running=true;
  S.night=0;S.nightTarget=0;z.applyNight(0);
  for(const m of S.modules) if(m.setNight) m.setNight(0,true);
  // tallest building, and a camera spot ~40 m away on open ground
  let best=null;
  const sp=S.world.spawn;
  for(const bl of S.world.buildings){ if(!bl.pts||bl.pts.length<6) continue;
    let qx=0,qz=0; for(let i=0;i<bl.pts.length;i+=2){qx+=bl.pts[i];qz+=bl.pts[i+1];}
    const m=bl.pts.length/2; const d=Math.hypot(qx/m-sp.x, qz/m-sp.z);
    if(d>120) continue;
    if(!best||bl.h>best.h) best=bl; }
  let sx=0,sz=0; for(let i=0;i<best.pts.length;i+=2){sx+=best.pts[i];sz+=best.pts[i+1];}
  const n=best.pts.length/2; const bx=sx/n, bz=sz/n;
  let cx=bx+38, cz=bz+38;
  outer: for(let r=30;r>=16;r-=3){ for(let a=0;a<24;a++){ const t=a/24*Math.PI*2;
    const tx=bx+Math.cos(t)*r, tz=bz+Math.sin(t)*r;
    if(!S.blocked(tx,tz,1.0)){ cx=tx; cz=tz; break outer; } } }
  S.px=cx; S.pz=cz; S.py=1.7;
  S.yaw=Math.atan2(-(bx-cx), -(bz-cz));
  S.pitch=-0.16;
  z.renderer.render(z.scene,z.camera);
  return {bh:+best.h.toFixed(1), bx:+bx.toFixed(1), bz:+bz.toFixed(1), cx:+cx.toFixed(1), cz:+cz.toFixed(1),
          dist:+Math.hypot(bx-cx,bz-cz).toFixed(1),
          shadowMap: !!(z.renderer.shadowMap && z.renderer.shadowMap.enabled)};
});
console.log('shadow scene', JSON.stringify(info));
await new Promise(r=>setTimeout(r,4000));
await p.screenshot({path:'/tmp/shadow_day.png'});
await b.close(); server.close();
