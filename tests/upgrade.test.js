import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,statSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {Vec3} from 'vec3';
import {Brain} from '../src/brain.js';
import {ResidentStore} from '../src/store.js';
import {Society} from '../src/social.js';
import {Operation} from '../src/operation.js';
import {normalizeConfig,publicSettings} from '../src/settings.js';
import {createLaboratory} from '../src/server.js';
import {executeAction} from '../src/actions.js';
import minecraftData from 'minecraft-data';
const template=JSON.parse(readFileSync(new URL('../config.json',import.meta.url)));
function temporary(){return mkdtempSync(path.join(os.tmpdir(),'itw-upgrade-'))}
function configuration(directory,count=10){return normalizeConfig({...template,residentCount:count,residentNames:[],credentialsFile:path.join(directory,'api-keys.json'),keyFile:path.join(directory,'absent-legacy.json'),residentApis:{},maxCallsPerResident:2})}
const recipe={grid:[[134]],result:{id:36,count:4},requiresTable:false};
const data=minecraftData('1.21.6');
function peer(name,world,directory){
 const p={name,ready:true,store:new ResidentStore(directory,name,[]),data,knownPeers:new Set(),wakes:[],wake(reason){this.wakes.push(reason)}};
 const bot=new EventEmitter();let inventory=[];
 Object.assign(bot,{entity:{id:name==='One'?1:2,position:new Vec3(name==='One'?0:1,64,0)},world:{raycast:()=>null},inventory:{items:()=>inventory},lookAt:async()=>{},chat:()=>{},pathfinder:{goto:async()=>{}},setItems:items=>{inventory=items}});
 p.bot=bot;world.residents.set(name,p);return p;
}

test('ten independent API keys, endpoints and memory contexts run concurrently; no global serialization',async()=>{
 const directory=temporary(),config=configuration(directory,10),keys={};
 for(const id of config.residentNames){keys[id]='fake-'+id;config.residentApis[id]={apiUrl:`https://${id.toLowerCase()}.invalid/chat/completions`,model:'test-'+id,keyRef:id,inheritKey:false}}
 writeFileSync(config.credentialsFile,JSON.stringify(keys));
 const original=globalThis.fetch;let active=0,peak=0,started=0,release;
 const gate=new Promise(resolve=>{release=resolve});
 globalThis.fetch=async(url,request)=>{
  active++;started++;peak=Math.max(peak,active);
  const id=new URL(url).hostname.split('.')[0].toUpperCase(),body=JSON.parse(request.body);
  const context=JSON.parse(body.messages[1].content);
  assert.equal(request.headers.Authorization,'Bearer fake-'+id);
  assert.equal(body.model,'test-'+id);
  assert.equal(context.personal.memories[0].text,'private-'+id);
  assert.ok(!JSON.stringify(body).includes('private-'+(id==='ITW01'?'ITW02':'ITW01')));
  await gate;active--;
  return {ok:true,status:200,json:async()=>({choices:[{message:{content:'{"thought":"observe","action":{"type":"observe"}}'}}],usage:{total_tokens:1}})};
 };
 try{
  const agents=config.residentNames.map(id=>{const store=new ResidentStore(directory,id,[]);store.remember('interpretation','private-'+id);return {store,brain:new Brain(config,{used:0,limit:2},id)}});
  const pending=agents.map(({brain,store})=>brain.ask(store,{}));
  const deadline=Date.now()+1000;while(started<10&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(started,10);assert.equal(peak,10);assert.equal(agents.filter(a=>a.brain.inFlight).length,10);
  release();await Promise.all(pending);
  assert.ok(agents.every(a=>a.brain.budget.used===1&&!a.brain.inFlight));
  for(const id of config.residentNames)assert.ok(!readFileSync(path.join(directory,id,'model-calls.jsonl'),'utf8').includes('fake-'),'authentication keys are never included in model metadata');
 }finally{release();globalThis.fetch=original}
});

test('a failed or exhausted resident does not block another resident API',async()=>{
 const dir=temporary(),config=configuration(dir,2);writeFileSync(config.credentialsFile,JSON.stringify({ITW01:'a',ITW02:'b'}));
 const first=new Brain(config,{used:0,limit:1},'ITW01'),second=new Brain(config,{used:0,limit:2},'ITW02');
 const original=globalThis.fetch;
 globalThis.fetch=async(_url,request)=>request.headers.Authorization==='Bearer a'?{ok:false,status:429}:{ok:true,status:200,json:async()=>({choices:[{message:{content:'{"action":{"type":"rest"}}'}}]})};
 try{
  const a=new ResidentStore(dir,'ITW01',[]),b=new ResidentStore(dir,'ITW02',[]);
  const results=await Promise.allSettled([first.ask(a,{}),second.ask(b,{})]);
  assert.equal(results[0].status,'rejected');assert.equal(results[1].status,'fulfilled');
  await assert.rejects(first.ask(a,{}),/本居民/);
  await second.ask(b,{});assert.equal(second.budget.used,2);
 }finally{globalThis.fetch=original}
});

test('population can change beyond ten without erasing existing residents; API secrets stay private',()=>{
 const dir=temporary(),config=configuration(dir,2),configPath=path.join(dir,'config.json');
 const lab=createLaboratory(config,path.join(dir,'data'),{configPath});
 lab.world.residents.get('ITW01').store.remember('interpretation','retained-experience');
 const settings=lab.reconfigure({residentCount:12,residents:[{id:'ITW01',apiUrl:config.apiUrl,model:'model-one',apiKey:'FAKE_PRIVATE_SECRET',inheritKey:false}]});
 assert.equal(lab.world.residents.size,12);
 assert.equal(lab.world.residents.get('ITW01').store.state.memories[0].text,'retained-experience');
 assert.ok(!JSON.stringify(settings).includes('FAKE_PRIVATE_SECRET'));
 assert.ok(!readFileSync(configPath,'utf8').includes('FAKE_PRIVATE_SECRET'));
 assert.ok(!JSON.stringify(lab.summary()).includes('FAKE_PRIVATE_SECRET'));
 assert.equal(publicSettings(lab.config).residents[0].dedicated,true);
 assert.equal(statSync(config.credentialsFile).mode&0o777,0o600);
 lab.reconfigure({residentCount:1});
 const restored=createLaboratory({...lab.config,residentCount:12,residentNames:[]},path.join(dir,'data'));
 assert.equal(restored.world.residents.get('ITW01').store.state.memories[0].text,'retained-experience');
 lab.world.residents.get('ITW01').ready=true;lab.world.residents.get('ITW01').bot={};
 assert.throws(()=>lab.reconfigure({residentCount:3}),/先让所有居民离线/);
});

test('late completion after timeout cannot grant knowledge or complete an exchange',async()=>{
 const dir=temporary(),world=new Society({...template,exchangePolicy:'protected'}),seller=peer('One',world,dir),buyer=peer('Two',world,dir);
 const k=seller.store.addRecipe(recipe,'verified',{}),object=seller.store.object(134,'oak_log','木质事物');
 world.offer(seller,'Two',k.id,object.token,1,'一种木质材料的组合方法');
 world.deliver=async()=>{await new Promise(resolve=>setTimeout(resolve,50));return {id:'late-payment'}};
 const operation=new Operation(5);
 try{
  await assert.rejects(world.accept(buyer,world.offersFor(buyer)[0].id,operation));
  await new Promise(resolve=>setTimeout(resolve,70));
  assert.equal(buyer.store.state.knowledge.length,0);
  assert.equal(world.ledger.events.filter(e=>e.type==='exchange_completed').length,0);
 }finally{operation.close()}
});

test('cancelling a wait clears its timer and does not leave a stuck physical operation',async()=>{
 const operation=new Operation(1000);
 const pending=operation.sleep(10000);operation.cancel('test cancellation');
 await assert.rejects(pending);await new Promise(resolve=>setImmediate(resolve));
 assert.equal(await operation.drain(10),true);operation.close();
});

test('real pickup evidence is required; unrelated inventory gain cannot confirm payment',async()=>{
 const dir=temporary(),world=new Society({...template,deliveryTimeoutMs:5}),a=peer('One',world,dir),b=peer('Two',world,dir);
 a.bot.setItems([{type:134,count:1}]);
 a.bot.toss=async()=>{a.bot.setItems([]);b.bot.setItems([{type:134,count:1}])};
 const operation=new Operation(1000);
 try{
  await assert.rejects(world.deliver(a,b,134,1,operation),/未同时确认/);
  assert.equal(world.ledger.events.filter(e=>e.type==='delivery_confirmed').length,0);
 }finally{operation.close()}
});

test('matched drop and pickup plus inventory deltas create a traceable physical delivery',async()=>{
 const dir=temporary(),world=new Society(template),a=peer('One',world,dir),b=peer('Two',world,dir);
 a.bot.setItems([{type:134,count:1}]);
 a.bot.toss=async()=>{
  const drop={id:42,position:a.bot.entity.position,getDroppedItem:()=>({type:134,count:1})};
  a.bot.emit('itemDrop',drop);a.bot.setItems([]);b.bot.setItems([{type:134,count:1}]);b.bot.emit('playerCollect',b.bot.entity,drop);
 };
 const result=await world.deliver(a,b,134,1);
 assert.equal(result.type,'delivery_confirmed');assert.deepEqual(result.pickedEntityIds,[42]);
 assert.equal(result.delta.One.items[134],-1);assert.equal(result.delta.Two.items[134],1);
 assert.equal(b.store.state.resourceSources[0].eventId,result.id);
});

test('voluntary fulfillment permits refusing after payment, while protected mode remains configurable',async()=>{
 const dir=temporary(),world=new Society({...template,exchangePolicy:'voluntary'}),seller=peer('One',world,dir),buyer=peer('Two',world,dir);
 const k=seller.store.addRecipe(recipe,'verified',{}),object=seller.store.object(134,'oak_log','木质事物');
 world.offer(seller,'Two',k.id,object.token,1,'能得到一种可继续试验的木质物件');
 const view=world.offersFor(buyer)[0];assert.equal(view.productAppearance,'平整的木质片');assert.match(view.sellerClaim,/木质/);
 world.deliver=async()=>({id:'confirmed-payment'});
 await world.accept(buyer,view.id);
 assert.equal(buyer.store.state.knowledge.length,0);
 assert.equal(world.offers.get(view.id).status,'awaiting-voluntary-fulfillment');
 world.reject(seller,view.id,'我改变主意了');
 assert.equal(world.offers.get(view.id).status,'refused-after-payment');assert.equal(buyer.store.state.knowledge.length,0);
 assert.ok(buyer.store.state.importantEvents.some(m=>m.kind==='trade_unconfirmed'));
});

test('counteroffers require seller approval; item-for-item exchanges complete both legs',async()=>{
 const dir=temporary(),world=new Society({...template,exchangePolicy:'protected'}),seller=peer('One',world,dir),buyer=peer('Two',world,dir);
 const give=seller.store.object(36,'oak_planks','木质事物'),want=seller.store.object(134,'oak_log','木质事物');
 world.offerItems(seller,'Two',give.token,4,want.token,3,'四份材料');
 const original=world.offersFor(buyer)[0];world.counter(buyer,original.id,2,'少要一份');
 const counter=world.offersFor(seller).find(o=>o.status==='countered');
 await world.accept(seller,counter.id);assert.equal(world.offers.get(counter.id).status,'open');
 const legs=[];world.deliver=async(actor,to,type,count)=>{legs.push({from:actor.name,to:to.name,type,count});return {id:'leg-'+legs.length}};
 await world.accept(buyer,counter.id);
 assert.deepEqual(legs,[{from:'Two',to:'One',type:134,count:2},{from:'One',to:'Two',type:36,count:4}]);
 assert.equal(world.offers.get(counter.id).status,'completed');
});

test('offers and pending obligations persist; an interrupted payment is not silently retried',()=>{
 const dir=temporary(),world=new Society(template,dir),seller=peer('One',world,dir),buyer=peer('Two',world,dir);
 const k=seller.store.addRecipe(recipe,'verified',{}),want=seller.store.object(134,'oak_log','木质事物');
 world.offer(seller,'Two',k.id,want.token,1,'test');const offer=[...world.offers.values()][0];offer.status='paying';world.save();
 const restored=new Society(template,dir);assert.equal(restored.offers.get(offer.id).status,'uncertain-after-restart');
});

test('important social memories remain retrievable after the short memory window rolls over',()=>{
 const dir=temporary(),store=new ResidentStore(dir,'One',[]);
 const remembered=store.remember('heard','unique-rescue-from-Two',{from:'Two'});
 for(let i=0;i<605;i++)store.remember('observation','unrelated-'+i);
 assert.equal(store.state.memories.length,600);
 assert.ok(store.actorState().important_social_experiences.some(m=>m.id===remembered.id));
 assert.equal(store.recall('unique-rescue')[0].id,remembered.id);
 const other=new ResidentStore(dir,'Two',[]);assert.equal(other.recall('unique-rescue').length,0);
});

test('promises preserve different individual assessments instead of forcing shared trust',()=>{
 const dir=temporary(),world=new Society(template),a=peer('One',world,dir),b=peer('Two',world,dir);
 world.promise(a,'Two','我稍后给你食物',30);const promise=world.promisesFor(a)[0];
 world.assessPromise(a,promise.id,'fulfilled','我认为已经完成');world.assessPromise(b,promise.id,'disputed','我没有收到');
 const recorded=world.promises.get(promise.id);assert.equal(recorded.assessments.One.outcome,'fulfilled');assert.equal(recorded.assessments.Two.outcome,'disputed');
 assert.equal(world.promisesFor(a)[0].assessments.Two,undefined,'private judgements are not shared without speech');
 assert.equal(a.store.state.relationships.Two,undefined);
});

test('self-generated plans and personally visited places persist without granting a global map',async()=>{
 const dir=temporary(),world=new Society(template),a=peer('One',world,dir);a.world=world;a.config=template;a.bot.game={dimension:'overworld'};
 await executeAction(a,{type:'plan',text:'我想先观察附近的同类',status:'active'});
 await executeAction(a,{type:'remember_place',label:'第一次相遇的地方'});
 const actor=a.store.actorState();assert.equal(actor.personal_projects.length,1);assert.equal(actor.known_places.length,1);
 assert.equal(actor.known_places[0].position,undefined);
 const restored=new ResidentStore(dir,'One',[]);assert.equal(restored.state.projects[0].text,'我想先观察附近的同类');assert.equal(Object.keys(restored.state.places).length,1);
});

test('a shared method is linked to its later inventory-confirmed use, not just to a conversation',async()=>{
 const dir=temporary(),world=new Society(template),a=peer('One',world,dir),b=peer('Two',world,dir);
 const k=a.store.addRecipe(recipe,'verified',{});world.teach(a,'Two',k.id);
 const transmission=world.ledger.events.find(e=>e.type==='knowledge_transferred');
 b.world=world;b.config=template;b.bot.setItems([{type:134,name:'oak_log',count:1}]);
 b.bot.recipesAll=id=>data.recipes[id];b.bot.craft=async()=>b.bot.setItems([{type:36,name:'oak_planks',count:4}]);
 await executeAction(b,{type:'craft_known',knowledge:b.store.state.knowledge[0].id});
 const application=world.ledger.events.find(e=>e.type==='knowledge_applied');
 assert.ok(application);assert.deepEqual(application.sourceEvents,[transmission.id]);
 assert.equal(b.store.state.knowledge[0].status,'verified');assert.equal(application.resultType,36);
 assert.equal(world.ledger.metrics('Two').knowledgeApplied,1);
});

test('being taught an already independently known method is not counted as a new socially acquired ability',async()=>{
 const dir=temporary(),world=new Society(template),a=peer('One',world,dir),b=peer('Two',world,dir);
 const k=a.store.addRecipe(recipe,'verified',{});b.store.addRecipe(recipe,'verified',{method:'personal-experiment'});world.teach(a,'Two',k.id);
 b.world=world;b.config=template;b.bot.setItems([{type:134,name:'oak_log',count:1}]);
 b.bot.recipesAll=id=>data.recipes[id];b.bot.craft=async()=>b.bot.setItems([{type:36,name:'oak_planks',count:4}]);
 await executeAction(b,{type:'craft_known',knowledge:b.store.state.knowledge[0].id});
 assert.equal(world.ledger.events.filter(e=>e.type==='knowledge_applied').length,0);
 assert.equal(world.ledger.events.at(-1).type,'known_method_used');
});

test('an already cancelled operation never starts a newly supplied physical function',async()=>{
 const operation=new Operation(1000);operation.cancel('stopped');let executed=false;
 await assert.rejects(operation.wait(()=>{executed=true;return Promise.resolve()}));
 assert.equal(executed,false);operation.close();
});

test('same-origin settings HTTP flow saves separate API credentials without returning them',async()=>{
 const {Readable}=await import('node:stream');const {createRequestHandler}=await import('../src/server.js');
 const dir=temporary(),config=configuration(dir,2),lab=createLaboratory(config,path.join(dir,'data'));
 const handler=createRequestHandler(lab);
 const invoke=async(method,url,body)=>{
  const request=Readable.from(body?[JSON.stringify(body)]:[]);Object.assign(request,{method,url,headers:{host:'127.0.0.1:4317',origin:'http://127.0.0.1:4317','content-type':'application/json'}});
  let status,result;await handler(request,{writeHead:s=>{status=s},end:b=>{result=String(b)}});return {status,body:result};
 };
 const response=await invoke('POST','/api/settings',{residentCount:10,residents:[{id:'ITW01',model:'custom',apiUrl:config.apiUrl,apiKey:'FAKE_HTTP_SECRET',inheritKey:false}]});
 assert.equal(response.status,200);assert.ok(!response.body.includes('FAKE_HTTP_SECRET'));
 assert.equal(lab.world.residents.size,10);
 assert.ok(!(await invoke('GET','/api/settings')).body.includes('FAKE_HTTP_SECRET'));
 assert.equal((await invoke('GET','/api-keys.json')).status,404);
});
