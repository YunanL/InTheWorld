import test from 'node:test';
import assert from 'node:assert/strict';
import {modelHttpError} from '../src/brain.js';
import {Resident} from '../src/resident.js';
test('HTTP 402 is a billing failure that stops model retry instead of being treated as transient',()=>{
 const error=modelHttpError(402);assert.equal(error.httpStatus,402);assert.equal(error.retryable,false);assert.match(error.message,/余额不足/);
 const r=Object.create(Resident.prototype),events=[];Object.assign(r,{name:'ITW01',ready:true,running:true,paused:false,moduleControllers:new Set(),stopPhysical(){},wake(){},world:{event(...args){events.push(args)}}});
 assert.equal(r.pauseForBilling(error),true);assert.equal(r.paused,true);assert.equal(r.apiBlock.status,402);
 r.pauseForBilling(error);assert.equal(events.length,1);r.setPaused(false);assert.equal(r.apiBlock,null);assert.equal(r.paused,false);
 assert.equal(r.pauseForBilling(modelHttpError(503)),false);
});
