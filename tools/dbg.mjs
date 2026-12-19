import http from 'http'; import fs from 'fs'; import path from 'path'; import puppeteer from 'puppeteer';
const ROOT = path.resolve('public');
const MIME={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.bin':'application/octet-stream','.gz':'application/gzip'};
const server=http.createServer((req,res)=>{let p=decodeURIComponent(req.url.split('?')[0]);if(p==='/')p='/index.html';const f=path.join(ROOT,p);
 if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){res.writeHead(404);return res.end('x');}
 res.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream','Content-Encoding':f.endsWith('.gz')?'gzip':'identity'});fs.createReadStream(f).pipe(res);});
await new Promise(r=>server.listen(8098,r));
const b=await puppeteer.launch({headless:'new',args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const p=await b.newPage();
await p.setViewport({width:900,height:600});
p.on('pageerror',e=>console.log('PAGEERROR',e.message));
p.on('requestfailed',r=>console.log('REQFAIL',r.url()));
p.on('response',r=>{if(r.status()>=400)console.log('HTTP',r.status(),r.url())});
await p.goto('http://127.0.0.1:8098/');
await p.waitForFunction('window.__suez!==undefined',{timeout:60000});
const info=await p.evaluate(()=>{
  const {S}=window.__suez;
  const out={spawn:{x:S.px,z:S.pz}, running:S.running};
  out.blockedHere=S.blocked(S.px,S.pz,0.42);
  out.blockedFwd=[];
  for(let d=0.5;d<=6;d+=0.5){
    out.blockedFwd.push([d, S.blocked(S.px-Math.sin(S.yaw)*d, S.pz-Math.cos(S.yaw)*d, 0.42)]);
  }
  return out;
});
console.log(JSON.stringify(info));
await p.evaluate(()=>document.querySelector('#go').click());
await new Promise(r=>setTimeout(r,300));
const st=await p.evaluate(()=>({running:window.__suez.S.running, keys:window.__suez.S.keys}));
console.log('after go', JSON.stringify(st));
await p.keyboard.down('KeyW');
await new Promise(r=>setTimeout(r,1200));
const st2=await p.evaluate(()=>({keys:window.__suez.S.keys, vx:window.__suez.S.vx, vz:window.__suez.S.vz, x:window.__suez.S.px, z:window.__suez.S.pz}));
console.log('while W', JSON.stringify(st2));
await p.keyboard.up('KeyW');
await b.close(); server.close();
