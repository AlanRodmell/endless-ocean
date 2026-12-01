import test from 'node:test';
import assert from 'node:assert/strict';
import {fft1,createSpectralBand} from '../src/spectral.js';
test('inverse FFT of DC is constant',()=>{const r=new Float64Array([8,0,0,0]),i=new Float64Array(4);fft1(r,i);for(const x of r)assert.ok(Math.abs(x-2)<1e-10);});
test('FFT round trip',()=>{const r=new Float64Array([1,2,3,4,5,6,7,8]),i=new Float64Array(8);fft1(r,i,false);fft1(r,i,true);for(let k=0;k<8;k++)assert.ok(Math.abs(r[k]-k-1)<1e-9);});
test('spectral energy and periodic sampling',()=>{const b=createSpectralBand({n:64,length:240});b.update(12,4);let v=0;for(let i=0;i<b.data.length;i+=4)v+=b.data[i]**2;assert.ok(Math.abs(4*Math.sqrt(v/(64*64))-4)<0.0001);const a=b.sample(8,13,new Float64Array(4)),c=b.sample(248,-227,new Float64Array(4));for(let i=0;i<4;i++)assert.ok(Math.abs(a[i]-c[i])<1e-6);});
test('vertical velocity matches time derivative',()=>{const b=createSpectralBand();b.update(5,2);const a=b.sample(10,20,new Float64Array(4));b.update(5.001,2);const c=b.sample(10,20,new Float64Array(4));assert.ok(Math.abs((c[0]-a[0])/0.001-a[1])<0.02);});
