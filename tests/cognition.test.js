import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {Vec3} from 'vec3';
import {ResidentStore} from '../src/store.js';
import {Resident} from '../src/resident.js';
import {Society} from '../src/social.js';
import {Operation,immediateOperation} from '../src/operation.js';
import {applyController,applyReview,cognitiveContext,inbox,markHandled,recordAwareness,reviewDue} from '../src/cognition.js';
import {shouldExplore} from '../src/exploration.js';
import {executeAction} from '../src/actions.js';
import {observe} from '../src/perception.js';

function temporary(t){const dir=mkdtempSync(path.join(os.tmpdir(),'itw-cognition-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir}
function setup(t){const dir=temporary(t),store=new ResidentStore(dir,'One',[]);return {dir,store}}
function actors(t){
 const dir=temporary(t),config={initialManual:[],maxCallsPerResident:20,interactionRadius:4,cognition:{enabled:true},apiUrl:'https://local-test.invalid/chat/completions',model:'fake',credentialsFile:path.join(dir,'keys.json')};
 writeFileSync(config.credentialsFile,JSON.stringify({One:'FAKE_KEY'}));
 const world=new Society(config),a=new Resident('One',config,dir,world,{used:0}),b=new Resident('Two',config,dir,world,{used:0});
 for(const [index,r] of [a,b].entries()){
  r.ready=true;r.running=true;r.paused=false;r.generation=1;
  r.bot={health:20,food:20,entity:{position:new Vec3(index,64,0)},world:{raycast:()=>null},inventory:{items:()=>[]},chat(){},quit(){}};
  r.lastObservation={life:20,hunger:20,inventory:[],visible_life_and_objects:[{peer:index?'One':'Two',canConverse:true}]};world.residents.set(r.name,r);
 }
 return {a,b,world};
}

test('personal social evidence is automatic, private, and requires relevant evidence before inferring another mind',t=>{
 const {dir,store}=setup(t),other=new ResidentStore(dir,'Two',[]);
 const memory=store.remember('heard','我这里有食物',{from:'Two',conversationId:'One:Two'});
 const unrelated=store.remember('heard','我想睡觉',{from:'Three',conversationId:'One:Three'});
 applyController(store,{social_updates:[{peer:'Two',summary:'会帮助我',evidence:[unrelated.id,'fabricated']} ]});
 assert.equal(store.state.relationships.Two,undefined);
 applyController(store,{social_updates:[{peer:'Two',summary:'他说有食物，尚未验证',evidence:[memory.id]}]});
 assert.match(store.state.relationships.Two.note,/尚未验证/);assert.deepEqual(store.state.relationships.Two.evidence,[memory.id]);
 assert.equal(Object.keys(other.state.cognition.peerModels).length,0);assert.equal(other.state.memories.length,0);
 assert.equal(inbox(store).length,2);markHandled(store,memory.id);assert.equal(inbox(store).some(m=>m.id===memory.id),false);
});

test('persistent intentions survive reload and suppress forced wandering until deliberately completed or abandoned',t=>{
 const {dir,store}=setup(t);
 applyController(store,{intention:{goal:'找刚刚看见的木头',steps:['走近','采集'],status:'active'}});
 const id=store.state.cognition.intention.id;
 const restored=new ResidentStore(dir,'One',[]);assert.equal(restored.state.cognition.intention.id,id);
 const actor={store:restored,config:{exploration:{enabled:true},cognition:{enabled:true}},bot:{entity:{},health:20,food:20},world:{offersFor:()=>[]}};
 assert.equal(shouldExplore(actor),false);
 applyController(restored,{intention:{id,goal:'找刚刚看见的木头',status:'abandoned'}});
 assert.equal(restored.state.cognition.intention.status,'abandoned');assert.equal(shouldExplore(actor),true);
});

test('automatic retrieval recalls older encounters and reviews remain hypotheses, not verified recipes',t=>{
 const {store}=setup(t),memory=store.remember('heard','我可以用木头交换食物',{from:'Two',conversationId:'One:Two'});
 for(let i=0;i<80;i++)store.remember('observation','看到附近地面');
 const context=cognitiveContext(store,{visible_life_and_objects:[{peer:'Two'}]});assert.ok(context.retrieved_experiences.some(e=>e.id===memory.id));
 assert.equal(applyReview(store,{reflection:'也许可以找他交换',evidence:['not-my-memory']},'missing'),false);
 assert.equal(applyReview(store,{reflection:'也许可以找他交换',evidence:[memory.id]},store.state.memories.at(-1).id),true);
 assert.equal(store.state.cognition.reviews[0].status,'personal-hypothesis');assert.equal(store.state.knowledge.length,0);
 assert.equal(reviewDue(store,{cognition:{reviewIntervalMs:120000,reviewMinEvents:1}}),false);
});

test('action awareness exposes actual inventory and motion, repeated failures do not become achievements',t=>{
 const {store}=setup(t),before={items:{1:2},position:{x:0,y:64,z:0},life:20,hunger:10},after={items:{1:3},position:{x:3,y:64,z:0},life:20,hunger:9};
 recordAwareness(store,{type:'gather',target:'x'},before,after,'failed','拿到四个物件','目标消失');
 const outcome=recordAwareness(store,{type:'gather',target:'x'},after,after,'failed','拿到四个物件','目标消失');
 assert.equal(outcome.repeatedFailures,2);assert.equal(store.state.cognition.outcomes[0].observed.itemDelta[1],1);
 assert.equal(store.state.cognition.outcomes[0].observed.moved,3);assert.equal(store.state.knowledge.length,0);
});

test('parallel controller, reflection and dialogue use one resident budget; pausing blocks all late commits',async t=>{
 const {a,b,world}=actors(t);world.speak(b,'你愿意交换材料吗？','One');
 const original=globalThis.fetch;let started=0,release;const gate=new Promise(resolve=>{release=resolve});
 globalThis.fetch=async(url,options)=>{
  started++;assert.equal(options.headers.Authorization,'Bearer FAKE_KEY');const request=JSON.parse(options.body),system=request.messages[0].content;
  assert.ok(!JSON.stringify(request).includes('PRIVATE_TWO'));
  await gate;
  const message=inbox(a.store)[0];
  const result=system.includes('后台个人反思模块')?{reflection:'可以考虑交换',evidence:[message.id]}:system.includes('即时对话模块')?{text:'我先看看材料',to:'Two',replyTo:message.id}:{thought:'观察',action:{type:'observe'}};
  return {ok:true,status:200,json:async()=>({choices:[{message:{content:JSON.stringify(result)}}]})};
 };
 try{
  b.store.remember('interpretation','PRIVATE_TWO');
  const operation=new Operation(10000);a.activeOperation=operation;
  const pending=[a.ask(a.lastObservation),a.runReview(),a.runDialogue(inbox(a.store)[0])];
  const deadline=Date.now()+1000;while(started<3&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,2));
  assert.equal(started,3);assert.equal(a.moduleInFlight(),3);assert.equal(a.budget.used,3);assert.equal(a.activeOperation,operation);
  a.setPaused(true);assert.equal(operation.signal.aborted,true);release();await Promise.allSettled(pending);operation.close();
  assert.equal(a.moduleInFlight(),0);assert.equal(a.store.state.cognition.reviews.length,0);
  assert.equal(world.ledger.events.filter(e=>e.type==='speech'&&e.from==='One').length,0);
 }finally{release();globalThis.fetch=original}
});

test('dialogue preserves parent message and cannot deliver to a different peer or fabricate a reply source',async t=>{
 const {a,b,world}=actors(t);world.speak(b,'我发现了东西','One');const message=inbox(a.store)[0];
 a.dialogueBrain.ask=async()=>({text:'你发现的是什么？',to:'Two',replyTo:message.id});
 await a.runDialogue(message);
 assert.equal(inbox(a.store).length,0);
 const reply=world.ledger.events.at(-1);assert.equal(reply.replyTo,message.id);assert.equal(reply.conversationId,message.conversationId);assert.equal(reply.module,'dialogue');
 assert.throws(()=>world.speak(a,'假回复','Two',{replyTo:'made-up'}),/实际收到/);
});

test('dialogue generated for an old intention is discarded if the controller changes course',async t=>{
 const {a,b,world}=actors(t);world.speak(b,'你要去哪里？','One');const message=inbox(a.store)[0];let release;
 a.dialogueBrain.ask=()=>new Promise(resolve=>{release=()=>resolve({text:'我去采集','to':'Two',replyTo:message.id})});
 const pending=a.runDialogue(message);applyController(a.store,{intention:{goal:'先找食物'}});release();await pending;
 assert.equal(world.ledger.events.filter(e=>e.type==='speech'&&e.from==='One').length,0);assert.equal(inbox(a.store).length,1);
});

test('gather skill uses only a currently seen block and confirms real inventory gain without granting recipes',async t=>{
 const {store}=setup(t),position=new Vec3(1,64,0);let items=[],broken=false;
 const block={position,type:5,name:'oak_log'},bot={health:20,food:20,entity:{position:new Vec3(0,64,0)},entities:{},inventory:{items:()=>items},
  findBlocks:()=>broken?[]:[position],blockAt:()=>broken?{position,type:0,name:'air'}:block,canSeeBlock:()=>true,canDigBlock:()=>true,
  dig:async()=>{broken=true;items=[{type:10,name:'oak_log',count:1}]},world:{raycast:()=>null}};
 const actor={name:'One',store,bot,config:{perceptionRadius:8,interactionRadius:4},world:{residents:new Map(),offersFor:()=>[]}};
 const visible=observe(actor),token=visible.visible_surfaces[0].target;
 const fast={...immediateOperation,sleep:async()=>{}};
 const result=await executeAction(actor,{type:'gather',target:token},fast);
 assert.match(result,/背包实际增加/);assert.equal(store.state.motorSkill.phase,'confirmed');assert.equal(broken,true);
 assert.equal(store.state.knowledge.filter(k=>k.kind==='recipe').length,0);
 await assert.rejects(executeAction(actor,{type:'gather',target:'unseen'},fast),/不在这次观察/);
});

test('shared activities require voluntary joining and distant invitees do not receive invisible membership updates',t=>{
 const {a,b,world}=actors(t),dir=temporary(t),third=new Resident('Three',a.config,dir,world,{used:0});
 third.ready=true;third.bot={entity:{position:new Vec3(2,64,0)},world:{raycast:()=>null}};world.residents.set('Three',third);
 world.proposeActivity(a,'一起在附近寻找食物',['Two','Three']);const activity=[...world.activities.values()][0];
 assert.deepEqual(activity.members,['One']);assert.equal(b.store.state.activities[activity.id].status,'invited');
 third.bot.entity.position=new Vec3(30,64,0);
 world.respondActivity(b,activity.id,'join','One');
 assert.deepEqual(activity.members,['One','Two']);assert.equal(b.store.state.activities[activity.id].status,'joined');
 assert.deepEqual(third.store.state.activities[activity.id].members,['One']);
 assert.equal(third.store.state.activities[activity.id].responses.Two,undefined);
 assert.equal(a.store.state.cognition.intention,null,'an invitation does not assign anyone a goal or profession');
 world.respondActivity(b,activity.id,'complete','One');
 assert.equal(b.store.state.activities[activity.id].status,'self-reported-complete');assert.equal(b.store.state.knowledge.length,0);
});

test('a resident cannot join an unknown activity; shared activity records survive a laboratory restart',t=>{
 const {a,b,world}=actors(t);assert.throws(()=>world.respondActivity(b,'unknown','join','One'),/没有收到/);
 const directory=temporary(t),persistent=new Society(a.config,directory);persistent.residents=world.residents;
 persistent.proposeActivity(a,'研究一种新的组合',['Two']);const id=[...persistent.activities.keys()][0];
 const restored=new Society(a.config,directory);assert.equal(restored.activities.get(id).goal,'研究一种新的组合');
 assert.deepEqual(restored.activities.get(id).members,['One']);
});

test('gather cancellation stops before dig or pickup and never commits a confirmed skill',async t=>{
 const {store}=setup(t),target=new Vec3(20,64,0),controller=new AbortController();let dug=false;
 const actor={name:'One',store,config:{perceptionRadius:48},world:{},targets:new Map([['visible',{kind:'block',type:1,position:target}]]),
  bot:{entity:{position:new Vec3(0,64,0)},inventory:{items:()=>[]},world:{raycast:()=>null},pathfinder:{goto:async()=>{controller.abort(new Error('暂停'))}},dig:async()=>{dug=true}}};
 const operation={signal:controller.signal,check(){controller.signal.throwIfAborted()},async wait(work){this.check();await work();this.check()},sleep:async()=>{}};
 await assert.rejects(executeAction(actor,{type:'gather',target:'visible'},operation),/暂停/);
 assert.equal(dug,false);assert.equal(store.state.motorSkill.phase,'cancelled');
});
