import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,mkdirSync,rmSync,existsSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {createLaboratory,createRequestHandler} from '../src/server.js';
import {ResidentStore} from '../src/store.js';
const template=JSON.parse(readFileSync(new URL('../config.json',import.meta.url)));
function setup(t){
 const root=mkdtempSync(path.join(os.tmpdir(),'itw-reset-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const directory=path.join(root,'data'),keys=path.join(directory,'_private','keys.json');mkdirSync(path.dirname(keys),{recursive:true});writeFileSync(keys,'{"ITW01":"FAKE_SECRET"}');
 const config={...template,residentCount:2,residentNames:['ITW01','ITW02'],initialManual:['基础运动能力说明'],residentApis:{},credentialsFile:keys,keyFile:path.join(root,'absent')};
 return {root,directory,keys,lab:createLaboratory(config,directory)};
}
test('current project refuses reset even offline and preserves personal and social records',t=>{
 const {directory,keys,lab}=setup(t),a=lab.world.residents.get('ITW01');
 a.store.remember('heard','OLD_PRIVATE',{from:'ITW02',conversationId:'pair'});a.budget.used=7;
 lab.world.promises.set('old',{id:'old'});lab.world.save();
 assert.throws(()=>lab.resetMemories(),/历史数据库/);
 assert.match(readFileSync(path.join(directory,'ITW01/events.jsonl'),'utf8'),/OLD_PRIVATE/);
 assert.equal(a.store.state.memories[0].text,'OLD_PRIVATE');assert.equal(a.budget.used,7);assert.equal(lab.world.promises.size,1);
 assert.equal(readFileSync(keys,'utf8'),'{"ITW01":"FAKE_SECRET"}');
});
test('reset remains disabled with live residents or pending calls',t=>{
 const {lab}=setup(t),a=lab.world.residents.get('ITW01');a.store.remember('interpretation','keep');a.bot={};
 assert.throws(()=>lab.resetMemories(),/归零已停用/);a.bot=null;a.reviewBrain.inFlight=true;
 assert.throws(()=>lab.resetMemories(),/归零已停用/);assert.equal(a.store.state.memories[0].text,'keep');
});
test('even same-origin reset requests cannot clear the database or expose keys',async t=>{
 const {lab}=setup(t),handler=createRequestHandler(lab);
 async function invoke(origin){
  const request=Readable.from(['{}']);Object.assign(request,{method:'POST',url:'/api/memory-reset',headers:{host:'127.0.0.1:4317',origin,'content-type':'application/json'}});
  let status,body;await handler(request,{writeHead:s=>status=s,end:b=>body=String(b)});return {status,body};
 }
 assert.equal((await invoke('https://elsewhere.invalid')).status,403);
 const result=await invoke('http://127.0.0.1:4317');assert.equal(result.status,403);assert.ok(!result.body.includes('FAKE_SECRET'));assert.match(result.body,/归零已停用/);
});
