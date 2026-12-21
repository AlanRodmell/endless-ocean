import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
const root=process.cwd();
const server=createServer(async(req,res)=>{try{const pathname=new URL(req.url,'http://localhost').pathname;const path=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));if(!path.startsWith(root+'/')){res.writeHead(403);res.end();return;}const data=await readFile(path);res.setHeader('Content-Type',extname(path)==='.js'?'text/javascript':extname(path)==='.html'?'text/html':'application/octet-stream');res.end(data);}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
// Fixed-seed, fixed-time baselines compared visually across ocean phases.
const BASELINES=['calm','moderate','storm','dusk','night'];
let browser;try{
 browser=await chromium.launch({headless:true,args:['--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox']});
 const errors=[];
 async function openPage(path){
  const page=await browser.newPage({viewport:{width:800,height:600}});
  page.on('pageerror',e=>errors.push(path+': '+e.message));page.on('console',msg=>{if(msg.type()==='error'&&/shader|webgl|program|error:|invalid/i.test(msg.text()))errors.push(path+': '+msg.text());});
  await page.route('https://unpkg.com/three@0.170.0/build/three.module.js',route=>route.fulfill({path:resolve(root,'node_modules/three/build/three.module.js'),contentType:'text/javascript'}));
  await page.goto(base+path,{waitUntil:'load'});
  return page;
 }
 async function collectShownErrors(page,path){const shown=await page.locator('#err').textContent();if(shown.trim())errors.push(path+': '+shown);}

 const page=await openPage('/');
 await page.waitForFunction(()=>document.querySelector('#fps').textContent.includes('fps'),{},{timeout:90000});
 if(await page.locator('#seaPreset').inputValue()!=='moderate')throw Error('Moderate must be the initial sea preset');if(await page.locator('#presetDamaged').count())throw Error('Obsolete vessel controls present');
 const status=await page.evaluate(()=>({mode:window.__ocean?.mode,caps:window.__ocean?.caps}));
 if(!status.mode||!status.caps)throw Error('Ocean status not exposed');
 console.log('ocean mode',JSON.stringify(status.mode),'caps',JSON.stringify(status.caps));
 if(status.caps.fftCapable&&status.mode.mode!=='fft')throw Error('FFT ocean should be the default on capable GPUs');
 if(status.mode.mode==='fft'){
  if(await page.locator('#waveModel').inputValue()!=='fft')throw Error('Wave model selector should show the FFT ocean');
  const agree=await page.evaluate(()=>window.__ocean.agreement());
  console.log('GPU/CPU agreement',JSON.stringify(agree));
  if(!agree)throw Error('GPU/CPU agreement unavailable');
  // Cascades 0-2 are fully inside the CPU band: the rendered and physics heights must match.
  for(const c of agree.cascades.slice(0,3))if(!c||!(c.maxErr<0.01))throw Error('GPU and CPU ocean disagree: '+JSON.stringify(c));
  // Freak wave: start just before focus and confirm the physics surface rises.
  await page.selectOption('#seaPreset','rough');await page.waitForTimeout(1500);
  const started=await page.evaluate(()=>window.__ocean.triggerFreakWave(-2));
  if(!started)throw Error('Freak wave did not start');
  await page.waitForTimeout(1500);
  const rogue=await page.evaluate(()=>window.__ocean.rogue());
  console.log('freak wave',JSON.stringify(rogue));
  if(!rogue.active||!(rogue.peakCrest>0.5))throw Error('Freak wave not active: '+JSON.stringify(rogue));
  await page.screenshot({path:'water-freak.png'});
 }
 await page.selectOption('#quality','medium');await page.selectOption('#seaPreset','storm');
 await page.waitForTimeout(1800);await page.screenshot({path:'water-storm.png'});
 await page.click('#openWorkshop');await page.selectOption('#labMode','single');await page.waitForTimeout(1500);await page.screenshot({path:'water-workshop.png'});
 await page.click('#closeWorkshop');await page.selectOption('#quality','low');await page.waitForTimeout(800);
 await collectShownErrors(page,'/');await page.close();

 const legacy=await openPage('/?ocean=legacy');
 await legacy.waitForFunction(()=>window.__ocean?.mode,{},{timeout:90000});
 if((await legacy.evaluate(()=>window.__ocean.mode.mode))!=='legacy')throw Error('?ocean=legacy must force the legacy ocean');
 await legacy.close();

 for(const name of BASELINES){
  const path=`/?seed=7&scenario=${name}&frames=24`;
  const p=await openPage(path);
  await p.waitForFunction(()=>window.__ocean?.captureDone,{},{timeout:120000});
  await p.evaluate(()=>document.body.classList.add('immersive'));
  await p.screenshot({path:`water-baseline-${name}.png`});
  await collectShownErrors(p,path);await p.close();
 }
 if(errors.length)throw Error(errors.join('\n'));
}finally{await browser?.close();server.close();}
