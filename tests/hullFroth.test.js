import test from 'node:test';import assert from 'node:assert/strict';import {hullFroth} from '../src/hydrodynamics.js';
test('hull froth follows incoming relative flow and contact',()=>{assert.equal(hullFroth(-2,0,1),0);assert.equal(hullFroth(3,2,0),0);assert.ok(hullFroth(2,0,1)>hullFroth(.5,0,1));assert.ok(hullFroth(0,2,1)>0);assert.ok(hullFroth(100,100,1)<=1);});
