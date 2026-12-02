import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtempSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Vec3} from 'vec3';
import {normalizeVelocityPacket,installProtocolCompatibility} from '../src/protocol-compat.js';
import {chooseFrontier,shouldExplore,noteMovement} from '../src/exploration.js';
import {ResidentStore} from '../src/store.js';
import {observe,appearance} from '../src/perception.js';

test('nested velocity packets preserve real knockback for the older Mineflayer handler',()=>{
 const nested={entityId:5,velocity:{x:800,y:1600,z:-400}};
 assert.equal(normalizeVelocityPacket(nested),true);
 assert.deepEqual([nested.velocityX,nested.velocityY,nested.velocityZ],[800,1600,-400]);
 const old={velocityX:0,velocityY:0,velocityZ:0};assert.equal(normalizeVelocityPacket(old),true);
 assert.equal(normalizeVelocityPacket({velocity:{x:NaN,y:0,z:0}}),false);
});

test('motion compatibility normalizes before native handlers and prevents non-finite packets being sent',async()=>{
 const client=new EventEmitter(),sent=[],faults=[];client.write=(name,data)=>sent.push({name,data});
 const bot={_client:client,entity:{position:new Vec3(1,70,2),velocity:new Vec3(0,0,0),yaw:0,pitch:0},clearControlStates(){},look:async function(y,p){this.entity.yaw=y;this.entity.pitch=p}};
 installProtocolCompatibility(bot,(kind)=>faults.push(kind));
 client.on('entity_velocity',packet=>bot.entity.velocity.set(packet.velocityX/8000,packet.velocityY/8000,packet.velocityZ/8000));
 client.emit('entity_velocity',{entityId:1,velocity:{x:800,y:1600,z:-400}});
 assert.equal(bot.entity.velocity.y,.2);
 client.write('position',{x:1,y:70,z:2});
 bot.entity.position.x=NaN;bot.entity.yaw=NaN;
 client.write('position_look',{x:NaN,y:NaN,z:NaN,yaw:NaN,pitch:NaN});
 await Promise.resolve();
 assert.equal(sent.length,1);assert.deepEqual(bot.entity.position,new Vec3(1,70,2));assert.ok(Number.isFinite(bot.entity.yaw));
 assert.ok(faults.includes('invalid-motion'));
 client.write('position',{x:1,y:70,z:2});assert.equal(sent.length,2);
});

function resident(){
 const store=new ResidentStore(mkdtempSync(path.join(os.tmpdir(),'itw-walk-')),'Walker',[]);
 const blocks=new Map();
 const add=(x,y,z,name='stone',box='block')=>blocks.set(`${x},${y},${z}`,{position:new Vec3(x,y,z),name,type:name==='stone'?1:2,boundingBox:box,shapes:box==='block'?[[0,0,0,1,1,1]]:[]});
 for(const x of [3,-3]){add(x,63,0);add(x,64,0,'air','empty');add(x,65,0,'air','empty')}
 const bot={entity:{position:new Vec3(0,64,0)},health:20,food:20,blockAt:p=>blocks.get(`${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`)||null};
 const actor={store,bot,config:{exploration:{enabled:true,initialMoves:6,stationaryActions:3,idleMs:20000}},world:{offersFor:()=>[]},targets:new Map([['east',{kind:'block',position:new Vec3(3,63,0)}],['west',{kind:'block',position:new Vec3(-3,63,0)}]])};
 return {actor,blocks,add};
}

test('exploration prefers less visited visible ground and refuses blocked or unseen destinations',()=>{
 const {actor,add}=resident();actor.store.state.trail.push({x:3,y:64,z:0});
 assert.equal(chooseFrontier(actor).token,'west');
 add(-3,65,0,'stone');assert.equal(chooseFrontier(actor).token,'east');
 actor.targets.clear();assert.equal(chooseFrontier(actor),null);
});

test('exploration can be disabled and yields to urgent needs and ongoing agreements',()=>{
 const {actor}=resident();assert.equal(shouldExplore(actor),true);
 actor.config.exploration.enabled=false;assert.equal(shouldExplore(actor),false);actor.config.exploration.enabled=true;
 actor.bot.food=4;assert.equal(shouldExplore(actor),false);actor.bot.food=20;
 actor.world.offersFor=()=>[{status:'awaiting-voluntary-fulfillment'}];assert.equal(shouldExplore(actor),false);
 actor.world.offersFor=()=>[];
 noteMovement(actor,{x:0,y:64,z:0},{x:3,y:64,z:0},'explore');assert.equal(actor.store.state.exploration.bootstrapMoves,1);
});

test('grass-covered ground is not falsely described as a breakable plant',()=>{
 assert.equal(appearance('grass_block'),'覆盖绿色植被的土质地面');
 assert.equal(appearance('short_grass'),'植物状事物');
});

test('visible block handles are stable across observations but cannot reveal occluded surfaces',()=>{
 const store=new ResidentStore(mkdtempSync(path.join(os.tmpdir(),'itw-handles-')),'Seer',[]);
 const ground={position:new Vec3(0,63,0),type:1,name:'stone',boundingBox:'block'};
 const actor={store,config:{perceptionRadius:7,interactionRadius:4},world:{residents:new Map(),offersFor:()=>[]},bot:{entity:{position:new Vec3(0,64,0)},health:20,food:20,entities:{},inventory:{items:()=>[]},findBlocks:()=>[ground.position],blockAt:()=>ground,canSeeBlock:()=>true}};
 const a=observe(actor),b=observe(actor);assert.equal(a.visible_surfaces[0].target,b.visible_surfaces[0].target);
 actor.bot.canSeeBlock=()=>false;assert.equal(observe(actor).visible_surfaces.length,0);assert.equal(actor.targets.size,0);
});

test('48-block panoramic vision finds an exposed distant tree despite crowded nearby ground',()=>{
 const store=new ResidentStore(mkdtempSync(path.join(os.tmpdir(),'itw-far-')),'Seer',[]),origin=new Vec3(0,64,0);
 const near=[];for(let x=-7;x<=7;x++)for(let z=-7;z<=7;z++)if(Math.hypot(x,z)<8)near.push(new Vec3(x,63,z));
 const tree={position:new Vec3(32,64,0),name:'oak_log',type:2},ground=p=>({position:p,type:1,name:'grass_block'});
 let searchedRadius=0,rays=0;
 const bot={entity:{position:origin,eyeHeight:1.62},health:20,food:20,entities:{},inventory:{items:()=>[]},
  findBlocks:options=>{searchedRadius=options.maxDistance;return near},
  blockAt:p=>p.equals(tree.position)?tree:ground(p),canSeeBlock:()=>true,
  world:{raycast:(eye,direction,range)=>{rays++;assert.equal(range,48);return direction.x>.999&&Math.abs(direction.y)<.001?tree:null}}};
 const actor={store,bot,config:{perceptionRadius:48,interactionRadius:4},world:{residents:new Map(),offersFor:()=>[]}};
 const observation=observe(actor),far=observation.visible_surfaces.find(v=>v.appearance==='带树皮纹理的木质段');
 assert.ok(far);assert.equal(far.distance,32);assert.equal(far.detail,'distant');assert.equal(far.reachable,false);
 assert.equal(searchedRadius,8);assert.equal(rays,504);assert.ok(observation.visible_surfaces.length<=64);
 assert.equal(actor.targets.get(far.target).position.x,32);
 bot.world.raycast=()=>({position:new Vec3(2,64,0)});
 assert.equal(observe(actor).visible_surfaces.some(v=>v.distance>8),false,'a blocking first surface prevents knowledge of the tree behind it');
 assert.equal([...actor.targets.values()].some(t=>t.position?.x===32),false);
});

test('visible distant targets can be approached in short segments but cannot be mined remotely',async()=>{
 const {executeAction}=await import('../src/actions.js');
 const goals=[];const position=new Vec3(32,64,0);
 const actor={config:{perceptionRadius:48},targets:new Map([['tree',{kind:'block',position,type:2}]]),store:{},world:{},
  bot:{entity:{position:new Vec3(0,64,0)},entities:{},world:{raycast:()=>null},pathfinder:{goto:async goal=>goals.push(goal)},blockAt:()=>({type:2}),canDigBlock:()=>true}};
 const result=await executeAction(actor,{type:'approach',target:'tree'});
 assert.match(result,/重新观察/);assert.equal(goals.length,1);assert.equal(goals[0].x,10);assert.equal(goals[0].z,0);
 await assert.rejects(executeAction(actor,{type:'break',target:'tree'}),/够不到/);
});
