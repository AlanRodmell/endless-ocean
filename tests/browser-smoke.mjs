import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
const root=process.cwd();
const server=createServer(async(req,res)=>{try{const pathname=new URL(req.url,'http://localhost').pathname;const path=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));if(!path.startsWith(root+'/')){res.writeHead(403);res.end();return;}const data=await readFile(path);res.setHeader('Content-Type',extname(path)==='.js'?'text/javascript':extname(path)==='.html'?'text/html':'application/octet-stream');res.end(data);}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;try{
 browser=await chromium.launch({headless:true,args:['--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox']});
 const page=await browser.newPage({viewport:{width:800,height:600}});const errors=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('console',msg=>{if(msg.type()==='error'&&/shader|webgl|program|error:|invalid/i.test(msg.text()))errors.push(msg.text());});
 await page.route('https://unpkg.com/three@0.170.0/build/three.module.js',route=>route.fulfill({path:resolve(root,'node_modules/three/build/three.module.js'),contentType:'text/javascript'}));
 await page.goto('http://127.0.0.1:'+server.address().port,{waitUntil:'load'});
 await page.waitForFunction(()=>document.querySelector('#fps').textContent.includes('fps'),{},{timeout:90000});
 if(await page.locator('#seaPreset').inputValue()!=='moderate')throw Error('Moderate must be the initial sea preset');if(await page.locator('#presetDamaged').count())throw Error('Obsolete vessel controls present');
 await page.selectOption('#quality','medium');await page.selectOption('#seaPreset','storm');
 await page.waitForTimeout(1800);await page.screenshot({path:'water-storm.png'});
 await page.click('#openWorkshop');await page.selectOption('#labMode','single');await page.waitForTimeout(1500);await page.screenshot({path:'water-workshop.png'});
 await page.click('#closeWorkshop');await page.selectOption('#quality','low');await page.waitForTimeout(800);
 const shown=await page.locator('#err').textContent();if(shown.trim())errors.push(shown);
 if(errors.length)throw Error(errors.join('\n'));
}finally{await browser?.close();server.close();}
