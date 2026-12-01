import test from 'node:test';import assert from 'node:assert/strict';import {floorHeight,discovery,zone} from '../src/deepWorld.js';
test('terrain is deterministic and submerged',()=>{for(let x=-2000;x<2000;x+=97){const y=floorHeight(x,x/2);assert.equal(y,floorHeight(x,x/2));assert.ok(y<=-45&&Number.isFinite(y));}});
test('seed changes terrain',()=>assert.notEqual(floorHeight(1200,800,1),floorHeight(1200,800,2)));
test('terrain continuous across chunk boundary',()=>assert.ok(Math.abs(floorHeight(256-.001,100)-floorHeight(256+.001,100))<.1));
test('discoveries stable and inside cell',()=>{for(let x=-10;x<10;x++){const d=discovery(x,2);assert.deepEqual(d,discovery(x,2));if(d){assert.ok(d.x>=x*256&&d.x<(x+1)*256);assert.equal(d.y,floorHeight(d.x,d.z)+3);}}});
test('depth zones',()=>{assert.equal(zone(200),'Twilight');assert.equal(zone(1000),'Midnight');assert.equal(zone(6000),'Hadal');});