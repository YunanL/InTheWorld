import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ResidentStore} from '../src/store.js';
import {receiveBroadcast,receiveRecipeBook} from '../src/world-information.js';
import {shouldExplore} from '../src/exploration.js';

function setup(t){
 const dir=mkdtempSync(path.join(os.tmpdir(),'itw-information-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const events=[];const registry={items:{1:{name:'oak_log'},2:{name:'oak_planks'},3:{name:'crafting_table'}}};
 return {name:'ITW01',config:{exploration:{enabled:true}},store:new ResidentStore(dir,'ITW01',[]),world:{event(type,people,details){events.push({type,people,details});return {id:'e'+events.length}}},bot:{registry,inventory:{items:()=>[{type:1,count:1}]}},wake(){this.woken=true},events};
}
const item=id=>({type:'item',data:id});
const stack=(id,count)=>({type:'item_stack',data:{itemId:id,itemCount:count}});
function packet(display){return {entries:[{recipe:{displayId:21,display},flags:{notification:true}}],replace:false}}

test('trusted observer broadcasts are private external claims and preempt forced exploration',t=>{
 const r=setup(t);assert.equal(receiveBroadcast(r,'stranger','采集木头'),false);
 assert.equal(receiveBroadcast(r,'newphillip','四块木板可以组合成工作台'),true);
 assert.equal(r.store.state.knowledge[0].status,'heard');assert.equal(r.store.actorState().knowledge[0].source.speaker,'newphillip');
 assert.equal(r.store.state.knowledge.some(k=>k.kind==='recipe'),false);
 assert.equal(r.pendingInformation,true);assert.equal(shouldExplore(r),false);assert.equal(r.woken,true);
 const other=new ResidentStore(path.dirname(r.store.directory),'ITW02',[]);assert.equal(other.state.knowledge.length,0);
});
test('real recipe-book displays expose only unlocked inputs and preserve unverified status',t=>{
 const r=setup(t),p=packet({type:'crafting_shapeless',data:{ingredients:[item(1)],result:stack(2,4),craftingStation:item(3)}});
 receiveRecipeBook(r,p);
 const k=r.store.state.knowledge[0];assert.equal(k.status,'unlocked');assert.deepEqual(k.recipe,{grid:[[1]],result:{id:2,count:4},requiresTable:false});
 assert.deepEqual(Object.keys(r.store.state.objects).sort(),['1','2']);assert.equal(r.store.state.knowledge.length,1);
 receiveRecipeBook(r,p);assert.equal(r.store.state.knowledge.length,1);assert.equal(r.events.length,1);
 assert.equal(r.store.actorState().knowledge[0].ingredient_choices[0][0],r.store.state.objects[1].token);
 r.store.addRecipe(k.recipe,'verified',{method:'personal-experiment'});receiveRecipeBook(r,p);assert.equal(k.status,'verified');
});
test('shaped recipe alternatives and unresolved special displays stay evidence based',t=>{
 const r=setup(t);receiveRecipeBook(r,packet({type:'crafting_shaped',data:{width:2,height:2,ingredients:Array(4).fill({type:'composite',data:[item(2),item(1)]}),result:stack(3,1)}}));
 const k=r.store.state.knowledge[0];assert.equal(k.worldChoices.length,4);assert.deepEqual(k.worldChoices[0],[2,1]);assert.equal(k.recipe.requiresTable,false);
 receiveRecipeBook(r,packet({type:'furnace',data:{ingredient:{type:'tag',data:'minecraft:logs'},result:item(2)}}));
 assert.equal(r.store.state.knowledge[1].kind,'world_recipe_hint');assert.equal(r.store.state.knowledge[1].status,'unlocked');
 assert.equal(r.store.state.knowledge.filter(k=>k.status==='verified').length,0);
});

test('unlocked recipe becomes verified only after actual craft inventory confirmation, with world provenance',async t=>{
 const {default:minecraftData}=await import('minecraft-data');
 const {executeAction}=await import('../src/actions.js');
 const r=setup(t),data=minecraftData('1.21.6');r.data=data;r.bot.registry=data;
 const log=data.itemsByName.oak_log.id,planks=data.itemsByName.oak_planks.id;
 let inventory=[{type:log,count:1,name:'oak_log'}],crafted=0;
 r.bot.inventory.items=()=>inventory;
 receiveRecipeBook(r,packet({type:'crafting_shapeless',data:{ingredients:[item(log)],result:stack(planks,4)}}));
 const k=r.store.state.knowledge[0],source=k.source.eventId;
 r.bot.recipesAll=id=>data.recipes[id];r.bot.craft=async()=>{crafted++;inventory=[{type:planks,count:4,name:'oak_planks'}]};
 await executeAction(r,{type:'craft_known',knowledge:k.id});
 assert.equal(crafted,1);assert.equal(k.status,'verified');
 const application=r.events.find(e=>e.type==='world_recipe_applied');assert.ok(application);assert.deepEqual(application.details.sourceEvents,[source]);
 assert.equal(r.events.some(e=>e.type==='knowledge_applied'),false);
});
