import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {stopPhysicalNow,fatalDisconnect,reconnectDelay} from '../src/connection.js';
import {Resident} from '../src/resident.js';
import {Operation} from '../src/operation.js';
const require=createRequire(import.meta.url),goto=require('mineflayer-pathfinder/lib/goto');

test('immediate cancellation settles an actual pathfinder goto promise rather than waiting for a waypoint',async()=>{
 const bot=new EventEmitter();let stopped=false,cleared=false;
 bot.pathfinder={stop(){stopped=true},setGoal(goal){bot.emit('goal_updated',goal)}};bot.clearControlStates=()=>cleared=true;
 const goal={},pending=goto(bot,goal),operation=new Operation(1000);
 const running=operation.wait(()=>pending);running.catch(()=>{});
 operation.cancel('cancelled');stopPhysicalNow(bot);
 await assert.rejects(running);assert.equal(await operation.drain(100),true);assert.equal(stopped,true);assert.equal(cleared,true);operation.close();
 assert.equal(bot.listenerCount('goal_updated'),0);
});
test('an exception in one cleanup step does not prevent the other native controls from stopping',()=>{
 const calls=[];stopPhysicalNow({pathfinder:{stop(){throw new Error('fail')},setGoal(g){calls.push(g)}},stopDigging(){calls.push('dig')},clearControlStates(){calls.push('clear')}});
 assert.deepEqual(calls,[null,'dig','clear']);
});
test('retry delays grow with a cap and permanent authentication kicks stop retries',()=>{
 assert.equal(reconnectDelay(1,{},()=>0),2000);assert.equal(reconnectDelay(6,{},()=>0),30000);
 assert.equal(fatalDisconnect('multiplayer.disconnect.duplicate_login'),true);assert.equal(fatalDisconnect('You are not whitelisted'),true);
 assert.equal(fatalDisconnect('client timed out after 60000 milliseconds'),false);
});
test('manual offline cancels pending reconnection and never schedules an unsolicited return',()=>{
 const r=Object.create(Resident.prototype);Object.assign(r,{config:{},desiredOnline:true,reconnectAttempts:0,paused:false,moduleControllers:new Set(),stopPhysical(){},wake(){},bot:null});
 r.scheduleReconnect(true);assert.ok(r.reconnectTimer);r.disconnect();assert.equal(r.reconnectTimer,null);assert.equal(r.desiredOnline,false);assert.equal(r.paused,true);
});
test('reconnection has a finite maximum and pausing preserves the choice not to resume decisions',()=>{
 const r=Object.create(Resident.prototype);Object.assign(r,{config:{reconnection:{maxAttempts:2}},desiredOnline:true,reconnectAttempts:2,moduleControllers:new Set(),stopPhysical(){},wake(){}});
 r.scheduleReconnect(true);assert.equal(r.reconnectTimer,undefined);assert.match(r.status,/上限/);
 r.ready=false;r.setPaused(true);assert.equal(r.resumeAfterReconnect,false);
});
