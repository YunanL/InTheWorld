import test from 'node:test';
import assert from 'node:assert/strict';
import {approvedActions,executeApprovedActions,decisionDelay} from '../src/execution.js';
function actor(){
 const calls=[],resident={ready:true,running:true,paused:false,informationRevision:0,bot:{health:20,food:20},store:{state:{pendingDeaths:[]}},async perform(action){calls.push(action.type);this.lastOutcome={status:'completed'}}};return {resident,calls};
}
test('approved continuations execute in order without another model call and reobserve between steps',async()=>{
 const {resident,calls}=actor();let refreshes=0;
 const n=await executeApprovedActions(resident,{action:{type:'approach'},continuation:[{type:'break'},{type:'pickup'}]},()=>refreshes++);
 assert.deepEqual(calls,['approach','break','pickup']);assert.equal(n,3);assert.equal(refreshes,2);
});
test('failed actions and unconfirmed gather results stop the remaining approved sequence',async()=>{
 const {resident,calls}=actor();resident.perform=async action=>{calls.push(action.type);resident.lastOutcome={status:'failed'}};
 await executeApprovedActions(resident,{action:{type:'approach'},continuation:[{type:'break'}]},()=>{});assert.deepEqual(calls,['approach']);
 const next=actor();next.resident.store.state.motorSkill={phase:'broken-no-inventory-gain'};
 await executeApprovedActions(next.resident,{action:{type:'gather'},continuation:[{type:'craft_known'}]},()=>{});assert.deepEqual(next.calls,['gather']);
});
test('new messages, pause, or a health emergency stop queued actions before the next physical step',async()=>{
 for(const change of [r=>r.informationRevision++,r=>r.paused=true,r=>r.bot.health=5]){
  const {resident,calls}=actor(),perform=resident.perform.bind(resident);resident.perform=async action=>{await perform(action);change(resident)};
  await executeApprovedActions(resident,{action:{type:'move'},continuation:[{type:'break'}]},()=>{});assert.deepEqual(calls,['move']);
 }
});
test('continuations are bounded and cannot queue social commitments or trades',()=>{
 assert.equal(approvedActions({action:{type:'move'},continuation:Array(10).fill({type:'move'})}).length,4);
 assert.deepEqual(approvedActions({action:{type:'move'},continuation:[{type:'promise'},{type:'move'}]}),[{type:'move'}]);
 assert.equal(decisionDelay({decisionIntervalMs:500},()=>0),500);assert.equal(decisionDelay({decisionIntervalMs:500},()=>1),700);
});
