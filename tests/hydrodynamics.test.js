import test from 'node:test';
import assert from 'node:assert/strict';
import {immersionForce,signedDrag} from '../src/hydrodynamics.js';
test('dry points exert no force',()=>{for(const v of [-20,0,20])assert.equal(immersionForce(-1,1.4,v),0);});
test('equilibrium supports gravity',()=>assert.equal(immersionForce(1.4,1.4,0),9.81));
test('buoyancy and damping are bounded and nonnegative',()=>{for(let d=-5;d<10;d+=0.1)for(let v=-20;v<=20;v++){const f=immersionForce(d,1.4,v);assert.ok(Number.isFinite(f)&&f>=0&&f<=38);}});
test('drag opposes relative motion symmetrically',()=>{for(let v=0;v<20;v+=0.2){assert.equal(signedDrag(-v,0.55,0.08),-signedDrag(v,0.55,0.08));}});
test('heave settles with 120Hz integration',()=>{let y=2,v=0;const dt=1/120;for(let i=0;i<3600;i++){v+=(immersionForce(1.4+0.54-y,1.4,-v)-9.81)*dt;y+=v*dt;assert.ok(Number.isFinite(y)&&Math.abs(y)<10);}assert.ok(Math.abs(y-0.54)<0.01);});
