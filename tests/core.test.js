import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import minecraftData from 'minecraft-data';
import { ResidentStore } from '../src/store.js';
import { matchesTrial, findTrial, validateGrid } from '../src/recipes.js';
import { Society } from '../src/social.js';
import { Brain } from '../src/brain.js';
import { createLaboratory, createRequestHandler } from '../src/server.js';
import { readFileSync } from 'node:fs';
import { Vec3 } from 'vec3';

const temporary=()=>mkdtempSync(path.join(os.tmpdir(),'intheworld-test-'));
const config={...JSON.parse(readFileSync(new URL('../config.json',import.meta.url))),keyFile:'/nonexistent/itw-test-key',credentialsFile:'/nonexistent/itw-test-credentials'};
const data=minecraftData('1.21.6');
const recipe={grid:[[134]],result:{id:36,count:4},requiresTable:false};

test('new residents have no episodic memories or recipes; private actor context excludes peers and registry',()=>{
 const dir=temporary(),a=new ResidentStore(dir,'One',config.initialManual),b=new ResidentStore(dir,'Two',config.initialManual);
 assert.equal(a.state.memories.length,0);assert.equal(a.state.knowledge.filter(k=>k.kind==='recipe').length,0);
 a.remember('interpretation','PRIVATE_SECRET_ONE');a.addRecipe(recipe,'verified',{method:'experiment'});
 assert.ok(!JSON.stringify(b.actorState()).includes('PRIVATE_SECRET_ONE'));
 assert.equal(b.state.knowledge.filter(k=>k.kind==='recipe').length,0);
 const object=a.object(134,'oak_log','木质事物');
 assert.ok(!JSON.stringify(a.actorState()).includes('oak_log'));
 assert.ok(!JSON.stringify(a.actorState()).includes('recipesAll'));
 assert.equal(new ResidentStore(dir,'One',[]).state.memories[0].text,'PRIVATE_SECRET_ONE');
 assert.equal(a.resolveObject(object.token).type,134);
});

test('real input trials discover transformations, never accept a target output or missing inventory',()=>{
 const log=data.itemsByName.oak_log.id,planks=data.itemsByName.oak_planks.id,bench=data.itemsByName.crafting_table.id;
 const transformation=findTrial(data.recipes,[[log,null],[null,null]]);
 assert.equal(transformation.result.id,planks);
 const table=findTrial(data.recipes,[[planks,planks],[planks,planks]]);
 assert.equal(table.result.id,bench);
 assert.equal(findTrial(data.recipes,[[log,null],[null,log]]),null);
 assert.equal(matchesTrial({inShape:[[1,2],[null,3]]},[[2,1],[3,null]]),true);
 assert.equal(matchesTrial({ingredients:[1,2]},[[1,2],[null,null]]),true);
 assert.equal(matchesTrial({ingredients:[1,2]},[[1,1],[null,null]]),false);
 const store=new ResidentStore(temporary(),'One',[]),o=store.object(log,'oak_log','木质事物');
 assert.throws(()=>validateGrid([[o.token,null],[null,null]],store,[],false),/不足/);
 assert.throws(()=>validateGrid([['oak_log',null],[null,null]],store,[{type:log,count:1}],false),/标记/);
 assert.throws(()=>validateGrid(Array.from({length:3},()=>Array(3).fill(null)),store,[],false),/组合表面/);
});

function makePeer(name,position,world,dir){
 const store=new ResidentStore(dir,name,[]);
 const peer={name,store,data,ready:true,knownPeers:new Set(),bot:{entity:{position:new Vec3(...position)},world:{raycast:()=>null},chat:()=>{}}};
 world.residents.set(name,peer);return peer;
}

test('teaching is deliberate, per recipient, and remains unverified until a personal experiment',()=>{
 const society=new Society(config),dir=temporary();
 const a=makePeer('One',[0,64,0],society,dir),b=makePeer('Two',[1,64,0],society,dir),c=makePeer('Three',[2,64,0],society,dir);
 a.store.remember('interpretation','PRIVATE_SECRET_ONE');
 const k=a.store.addRecipe(recipe,'verified',{method:'experiment'});
 assert.equal(b.store.state.knowledge.length,0);
 society.teach(a,'Two',k.id);
 assert.equal(b.store.state.knowledge[0].status,'communicated');
 assert.equal(c.store.state.knowledge.length,0);
 assert.ok(!JSON.stringify(b.store.actorState()).includes('PRIVATE_SECRET_ONE'));
 assert.throws(()=>society.teach(b,'Three',b.store.state.knowledge[0].id),/验证/);
 b.store.addRecipe(recipe,'verified',{method:'personal-experiment'});
 assert.equal(b.store.state.knowledge.length,1);assert.equal(b.store.state.knowledge[0].status,'verified');
});

test('conditional sharing releases nothing before confirmed payment; unconfirmed transfers grant no knowledge',async()=>{
 const society=new Society({...config,exchangePolicy:'protected'}),dir=temporary();
 const a=makePeer('One',[0,64,0],society,dir),b=makePeer('Two',[1,64,0],society,dir);
 const k=a.store.addRecipe(recipe,'verified',{}),object=a.store.object(134,'oak_log','木质事物');
 society.offer(a,'Two',k.id,object.token,1);
 const offer=society.offersFor(b)[0];assert.equal(b.store.state.knowledge.length,0);
 society.deliver=async()=>{throw new Error('未确认交付')};
 await assert.rejects(society.accept(b,offer.id));
 assert.equal(b.store.state.knowledge.length,0);
 society.offer(a,'Two',k.id,object.token,1);
 society.deliver=async()=>{};
 await society.accept(b,society.offersFor(b).find(o=>o.status==='open').id);
 assert.equal(b.store.state.knowledge[0].status,'communicated');
});

test('distant communication is rejected and a private utterance is not broadcast to other peers',()=>{
 const society=new Society(config),dir=temporary();
 const a=makePeer('One',[0,64,0],society,dir),b=makePeer('Two',[1,64,0],society,dir),c=makePeer('Three',[2,64,0],society,dir);
 society.speak(a,'PRIVATE_SPEECH','Two');
 assert.ok(JSON.stringify(b.store.actorState()).includes('PRIVATE_SPEECH'));
 assert.ok(!JSON.stringify(c.store.actorState()).includes('PRIVATE_SPEECH'));
 c.bot.entity.position=new Vec3(100,64,0);
 assert.throws(()=>society.speak(a,'hello','Three'),/范围/);
});

test('model-call budget prevents further paid requests without reading credentials',async()=>{
 const brain=new Brain({...config,maxCallsPerResident:1},{used:1});
 await assert.rejects(brain.ask(new ResidentStore(temporary(),'One',[]),{}),/调用上限/);
});

test('observer starts with configured disconnected residents, no model calls, and exposes no credentials',()=>{
 const lab=createLaboratory(config,temporary());const state=lab.summary();
 assert.equal(state.residents.length,config.residentNames.length);assert.equal(state.budget.used,0);
 assert.ok(state.residents.every(r=>!r.ready&&r.paused&&r.state.memories.length===0));
 assert.ok(!JSON.stringify(state).includes('DEEPSEEK_API_KEY'));
});

test('observer rejects cross-origin controls and never serves private files',async()=>{
 const lab=createLaboratory(config,temporary()),handler=createRequestHandler(lab,config);
 const invoke=async(url,method='GET',headers={})=>{
  let status,body;await handler({url,method,headers:{host:'127.0.0.1:4317',...headers}}, {writeHead:s=>{status=s},end:b=>{body=b}});return {status,body};
 };
 assert.equal((await invoke('/api/control','POST',{'content-type':'application/json',origin:'https://other.example'})).status,403);
 assert.equal((await invoke('/../config.json')).status,404);
 assert.equal((await invoke('/api/world')).status,200);
 assert.equal((await invoke('/')).status,200);
});

test('only an inventory-confirmed successful experiment unlocks a recipe; model declarations do not',async()=>{
 const {executeAction}=await import('../src/actions.js');
 const store=new ResidentStore(temporary(),'Discoverer',[]);
 const log=data.itemsByName.oak_log,planks=data.itemsByName.oak_planks;
 const object=store.object(log.id,log.name,'木质事物');
 let inventory=[{type:log.id,name:log.name,count:1}];
 const bot={inventory:{items:()=>inventory},recipesAll:id=>data.recipes[id],craft:async()=>{inventory=[{type:planks.id,name:planks.name,count:4}]}};
 const resident={bot,store,data};
 await assert.rejects(executeAction(resident,{type:'craft',item:'stone_pickaxe'}));
 assert.equal(store.state.knowledge.length,0);
 await executeAction(resident,{type:'experiment',grid:[[object.token,null],[null,null]]});
 assert.equal(store.state.knowledge.length,1);assert.equal(store.state.knowledge[0].status,'verified');
 assert.equal(store.state.knowledge[0].recipe.result.id,planks.id);
 const failedStore=new ResidentStore(temporary(),'Unconfirmed',[]);
 const failedObject=failedStore.object(log.id,log.name,'木质事物');
 const noOutput={...bot,inventory:{items:()=>[{type:log.id,count:1}]},craft:async()=>{}};
 await assert.rejects(executeAction({bot:noOutput,store:failedStore,data},{type:'experiment',grid:[[failedObject.token,null],[null,null]]}),/没有确认/);
 assert.equal(failedStore.state.knowledge.length,0);
});

test('death reflection survives a resident restart and is kept separate from verified knowledge',async()=>{
 const {Resident}=await import('../src/resident.js');
 const dir=temporary(),world=new Society(config),resident=new Resident('Mortal',config,dir,world,{used:0});
 resident.store.state.pendingDeaths.push({time:'2026-10-30T00:00:00Z',observation:{life:2},recent:[]});
 resident.brain.ask=async()=>({reflection:'受伤原因没有足够证据，我决定先观察。'});
 await resident.reflect();
 const restored=new Resident('Mortal',config,dir,world,{used:0});
 assert.equal(restored.store.state.pendingDeaths.length,0);
 assert.equal(restored.store.state.reflections.length,1);
 assert.match(restored.store.state.reflections[0].text,/没有足够证据/);
 assert.equal(restored.store.state.knowledge.filter(k=>k.status==='verified').length,0);
 restored.store.state.pendingDeaths.push({time:'2026-10-30T00:00:01Z'});
 restored.store.save();restored.brain.ask=async()=>{throw new Error('temporarily offline')};
 await assert.rejects(restored.reflect());
 assert.equal(new ResidentStore(dir,'Mortal',[]).state.pendingDeaths.length,1,'unsuccessful reflections remain queued for retry');
});

test('perception excludes occluded ores and exact registry names; old target handles cannot act',async()=>{
 const {observe}=await import('../src/perception.js');
 const {executeAction}=await import('../src/actions.js');
 const store=new ResidentStore(temporary(),'Seer',[]);
 const ground={position:new Vec3(0,63,0),type:1,name:'stone',boundingBox:'block'};
 const tree={position:new Vec3(2,64,0),type:2,name:'oak_log',boundingBox:'block'};
 const hidden={position:new Vec3(3,63,0),type:3,name:'diamond_ore',boundingBox:'block'};
 const blocks=[ground,tree,hidden];
 const bot={entity:{position:new Vec3(0,64,0)},health:20,food:20,entities:{},inventory:{items:()=>[]},findBlocks:()=>blocks.map(b=>b.position),blockAt:p=>blocks.find(b=>b.position.equals(p)),canSeeBlock:b=>b!==hidden,world:{raycast:()=>null}};
 const resident={bot,store,config:{...config,experimentMode:'discovery'},world:{offersFor:()=>[]},targets:new Map()};
 const view=observe(resident);
 assert.equal(view.visible_surfaces.length,2);
 assert.ok(!JSON.stringify(view).includes('diamond'));
 assert.ok(!JSON.stringify(view).includes('oak_log'));
 assert.ok(![...resident.targets.values()].some(t=>t.type===3));
 await assert.rejects(executeAction(resident,{type:'break',target:'invented-hidden-target'}),/不在这次观察/);
});
