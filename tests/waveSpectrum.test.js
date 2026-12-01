import test from 'node:test';import assert from 'node:assert/strict';import {groupAmplitudes,periodToWavelength,mixedAmplitudes,localSeaAmplitudes,splitWindEnergy,surfaceStatistics,crestShape} from '../src/waveSpectrum.js';
test('period conversion',()=>assert.ok(Math.abs(periodToWavelength(10)-156.13)<0.1));
test('energy conserved when dominant period changes',()=>{const L=[5,10,20,40,80,160,320,640];for(const peak of [20,80,160,350]){const a=groupAmplitudes(L,peak,.58);assert.ok(Math.abs(a.reduce((s,x)=>s+x*x,0)-.125)<1e-12);}});
test('longer peak moves energy toward longer modes',()=>{const L=[5,10,20,40,80,160,320,640];const mean=peak=>groupAmplitudes(L,peak,.58).reduce((s,a,i)=>s+a*a*L[i]*8,0);assert.ok(mean(156)>mean(42)*2.5);});

test('mixed sea retains intermediate energy without inflating Hs',()=>{const L=[5,10,20,40,80,160,320,640];const a=mixedAmplitudes(L,160,.62,40,.65,.38);assert.ok(Math.abs(a.reduce((s,v)=>s+v*v,0)-.125)<1e-12);assert.ok(a[3]**2+a[4]**2>.025);});

test('local sea adds short geometric waves while conserving energy',()=>{const L=[5,7,10,14,19,25,33,43,55,70,90,115,145,180,225,280,350,440];const a=localSeaAmplitudes(L,126,.25),b=localSeaAmplitudes(L,126,0);const local=v=>v.slice(0,5).reduce((s,x)=>s+x*x,0);assert.ok(local(a)>local(b)*1.5);assert.ok(Math.abs(a.reduce((s,x)=>s+x*x,0)-.125)<1e-12);});

test('FFT short-wave cap preserves total wind energy',()=>{for(const hs of [.2,2,6,12]){const [mid,local]=splitWindEnergy(hs,.25,1.6);assert.ok(local<=1.6);assert.ok(Math.abs(mid*mid+local*local-hs*hs)<1e-10);}});

test('surface diagnostics recover sinusoidal variance and range',()=>{const v=Array.from({length:1024},(_,i)=>3*Math.sin(i*2*Math.PI/1024));const s=surfaceStatistics(v);assert.ok(Math.abs(s.hs-12/Math.sqrt(2))<1e-10);assert.equal(s.range,6);});

test('bounded crest shaping keeps troughs monotonic and increases positive crests',()=>{const k=.22/20;for(let h=-20;h<=20;h++)assert.ok(crestShape(h,k).derivative>=.56-1e-12);assert.ok(crestShape(10,k).height>10);assert.ok(crestShape(-10,k).height>-10);});
