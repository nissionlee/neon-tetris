import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
const root=resolve(process.cwd());
await mkdir('test-artifacts', { recursive: true });
const MIME={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.woff2':'font/woff2'};
const server=createServer(async(req,res)=>{try{let p=new URL(req.url,'http://x').pathname;if(p==='/')p='/index.html';const f=normalize(join(root,decodeURIComponent(p)));const d=await readFile(f);res.writeHead(200,{'Content-Type':MIME[extname(f)]||'application/octet-stream'});res.end(d);}catch{res.writeHead(404);res.end()}});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const port = server.address().port;
const browser=await chromium.launch({headless:true,executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',args:['--no-sandbox','--ignore-gpu-blocklist','--enable-gpu-rasterization','--disable-dev-shm-usage']});
const results={};
const errors=[];
function rectsOverlap(a,b){if(!a||!b)return false;return !(a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top);}
async function check(viewport,mobile,tag){
 const context=await browser.newContext({viewport,deviceScaleFactor:1,isMobile:mobile,hasTouch:mobile});
 const page=await context.newPage();
 page.on('pageerror',e=>errors.push(tag+': '+e.message)); page.on('console',m=>{if(m.type()==='error')errors.push(tag+': '+m.text())});
 await page.goto(`http://127.0.0.1:${port}/`,{waitUntil:'domcontentloaded',timeout:60000});
 await page.waitForFunction(()=>window.__sceneReady===true,null,{timeout:60000});
 await page.waitForTimeout(500);
 const title=await page.evaluate(()=>{
  const r=(sel)=>{const e=document.querySelector(sel);if(!e)return null;const b=e.getBoundingClientRect();const cs=getComputedStyle(e);return {left:Math.round(b.left),top:Math.round(b.top),right:Math.round(b.right),bottom:Math.round(b.bottom),x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),display:cs.display,opacity:cs.opacity,visible:cs.visibility}};
  return {inner:[innerWidth,innerHeight],scroll:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],mode:document.body.dataset.mode,title:r('#screen-title'),innerBox:r('.title-inner'),logo:r('.title-logo'),actions:r('.title-actions'),brand:r('.brand'),topActions:r('.top-actions'),fonts:document.fonts.check('700 20px Orbitron')};
 });
 await page.screenshot({path:'test-artifacts/layout-'+tag+'-title.png'});
 await page.click('#btn-start');
 await page.waitForTimeout(700);
 const info=await page.evaluate(()=>{
  const s=window.__neonTetris.stage, cam=s.camera;
  const P=(x,y,z)=>{const v=s.scene.position.clone().set(x,y,z).project(cam);return [Math.round((v.x*.5+.5)*innerWidth),Math.round((-v.y*.5+.5)*innerHeight)]};
  const r=(sel)=>{const e=document.querySelector(sel);if(!e)return null;const b=e.getBoundingClientRect();const cs=getComputedStyle(e);return {left:Math.round(b.left),top:Math.round(b.top),right:Math.round(b.right),bottom:Math.round(b.bottom),x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),display:cs.display,opacity:cs.opacity,visible:cs.visibility}};
  const b=P(0,0,0), t=P(0,20,0), l=P(-5,10,0), rr=P(5,10,0);
  return {inner:[innerWidth,innerHeight],scrollW:document.documentElement.scrollWidth,mode:document.body.dataset.mode,board:{left:l[0],right:rr[0],top:t[1],bottom:b[1]},hud:r('.hud'),leftRail:r('.rail-left'),rightRail:r('.rail-right'),mobileHud:r('.mobile-hud'),touch:r('.touch-controls'),topbar:r('.topbar'),pauseBtn:r('#btn-pause'),score:r('#score'),previewNext:[document.querySelector('#next-canvas').width,document.querySelector('#next-canvas').height],previewMobile:[document.querySelector('#m-next-canvas').width,document.querySelector('#m-next-canvas').height]};
 });
 // interaction: left button tap on mobile, keyboard on desktop
 if(mobile){
  const before=await page.evaluate(()=>window.__neonTetris.game.piece?.x);
  await page.tap('[data-action="left"]');
  await page.waitForTimeout(120);
  const after=await page.evaluate(()=>window.__neonTetris.game.piece?.x);
  const rotBefore=await page.evaluate(()=>window.__neonTetris.game.piece?.rot);
  await page.tap('[data-action="rotate"]');
  await page.waitForTimeout(120);
  const rotAfter=await page.evaluate(()=>window.__neonTetris.game.piece?.rot);
  results[tag]={title,info,interaction:{before,after,rotBefore,rotAfter}};
 } else {
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  results[tag]={title,info,interaction:await page.evaluate(()=>({score:window.__neonTetris.game.score,state:window.__neonTetris.game.state}))};
 }
 const board=results[tag].info.board;
 results[tag].overlaps={
  boardLeftRail:rectsOverlap(board,results[tag].info.leftRail),
  boardRightRail:rectsOverlap(board,results[tag].info.rightRail),
  boardTouch:rectsOverlap(board,results[tag].info.touch),
  boardMobileHud:rectsOverlap(board,results[tag].info.mobileHud),
  boardInViewport:board.left>=0&&board.right<=results[tag].info.inner[0]&&board.top>=0&&board.bottom<=results[tag].info.inner[1],
 };
 await page.screenshot({path:'test-artifacts/layout-'+tag+'-game.png'});
 await context.close();
}
await check({width:1440,height:900},false,'desktop-1440');
await check({width:1024,height:768},false,'tablet-1024');
await check({width:390,height:844},true,'mobile-390');
await check({width:844,height:390},true,'landscape-844');
// file:// direct-open test
const fileContext=await browser.newContext({viewport:{width:1440,height:900}});
const filePage=await fileContext.newPage();
filePage.on('pageerror',e=>errors.push('file: '+e.message)); filePage.on('console',m=>{if(m.type()==='error')errors.push('file: '+m.text())});
const fileUrl=pathToFileURL(join(root,'index.html')).href;
await filePage.goto(fileUrl,{waitUntil:'domcontentloaded',timeout:60000});
await filePage.waitForFunction(()=>window.__sceneReady===true,null,{timeout:60000});
await filePage.click('#btn-start');
await filePage.waitForTimeout(800);
results.file={url:fileUrl,...await filePage.evaluate(()=>({mode:document.body.dataset.mode,state:window.__neonTetris.game.state,fonts:document.fonts.check('700 20px Orbitron'),score:window.__neonTetris.game.score}))};
await filePage.screenshot({path:'test-artifacts/layout-file.png'});
results.errors=errors;
console.log(JSON.stringify(results,null,2));
await browser.close();await new Promise(ok=>server.close(ok));
if(errors.length) process.exit(1);
