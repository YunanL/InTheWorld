import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {Vec3} from 'vec3';
import minecraftData from 'minecraft-data';
import {ResidentStore} from '../src/store.js';
import {Society} from '../src/social.js';
import {observe} from '../src/perception.js';
import {executeAction} from '../src/actions.js';
import {sidEnabled,communityContext} from '../src/sid-mode.js';
const data=minecraftData('1.21.6');
function setup(t){
 const dir=mkdtempSync(path.join(os.tmpdir(),'itw-sid-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const config={experimentMode:'sid',interactionRadius:4,perceptionRadius:8};const world=new Society(config,dir);
 const store=new ResidentStore(dir,'One',[]),ground={type:1,name:'stone',position:new Vec3(0,63,0)};
 let inventory=[{type:data.itemsByName.oak_log.id,name:'oak_log',count:1}];
 const bot={game:{dimension:'overworld'},health:20,food:20,entity:{position:new Vec3(3,64,4)},entities:{},inventory:{items:()=>inventory},findBlocks:()=>[ground.position],blockAt:()=>ground,canSeeBlock:()=>true,world:{raycast:()=>null}};
 return {config,world,store,bot,data,name:'One',setItems:items=>inventory=items};
}
test('Sid mode provides common survival knowledge and real names while preserving past memories',t=>{
 const actor=setup(t);actor.store.remember('interpretation','我记得过去的事情');
 actor.world.ensureCommunityBase(actor);const observation=observe(actor);
 assert.equal(observation.inventory[0].name,'oak_log');assert.match(observation.community.goal,/社区/);
 assert.equal(actor.store.state.memories[0].text,'我记得过去的事情');assert.equal(actor.store.state.knowledge.length,0);
 assert.equal(observation.community.landmarks[0].x,3);assert.equal(observation.community.landmarks.length,1);
 assert.equal(sidEnabled({experimentMode:'discovery'}),false);assert.equal(communityContext({experimentMode:'discovery'},actor.world),null);
});
test('community meeting point persists and is not replaced by later resident arrivals',t=>{
 const actor=setup(t);actor.world.ensureCommunityBase(actor);actor.bot.entity.position.x=90;actor.world.ensureCommunityBase(actor);
 assert.equal(actor.world.community.landmarks[0].x,3);
 const restored=new Society(actor.config,actor.world.file?path.dirname(actor.world.file):null);
 assert.equal(restored.community.landmarks[0].x,3);
});
test('named craft checks real recipes and confirms actual inventory before adding verified knowledge',async t=>{
 const actor=setup(t),output=data.itemsByName.oak_planks,log=data.itemsByName.oak_log;
 const recipe={ingredients:[{id:log.id}],result:{id:output.id,count:4},requiresTable:false,delta:[{id:log.id,count:-1},{id:output.id,count:4}]};
 actor.bot.recipesFor=()=>[recipe];actor.bot.craft=async()=>actor.setItems([{type:output.id,name:'oak_planks',count:4}]);
 const result=await executeAction(actor,{type:'craft',item:'oak_planks'});assert.match(result,/合成成功/);
 assert.equal(actor.store.state.knowledge[0].status,'verified');assert.equal(actor.store.state.knowledge[0].source.method,'applied-prior-survival-knowledge');
 const failed=setup(t);failed.bot.recipesFor=()=>[recipe];failed.bot.craft=async()=>{};
 await assert.rejects(executeAction(failed,{type:'craft',item:'oak_planks'}),/没有确认/);assert.equal(failed.store.state.knowledge.length,0);
});
test('missing materials return recipe guidance without granting crafted items or verified memories',async t=>{
 const actor=setup(t),item=data.itemsByName.crafting_table;
 actor.bot.recipesFor=()=>[];actor.bot.recipesAll=()=>[{inShape:[[data.itemsByName.oak_planks.id,data.itemsByName.oak_planks.id],[data.itemsByName.oak_planks.id,data.itemsByName.oak_planks.id]],result:{id:item.id,count:1},requiresTable:false}];
 const result=JSON.parse(await executeAction(actor,{type:'craft',item:'crafting_table'}));assert.equal(result.crafted,false);assert.equal(result.knownRecipes[0].grid[0][0],'oak_planks');
 assert.equal(actor.store.state.knowledge.length,0);assert.equal(actor.bot.inventory.items()[0].name,'oak_log');
 actor.config.experimentMode='discovery';await assert.rejects(executeAction(actor,{type:'craft',item:'crafting_table'}),/个人试验/);
});
