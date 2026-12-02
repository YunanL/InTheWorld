import {createBot} from 'mineflayer';
import pathfinderPackage from 'mineflayer-pathfinder';
import minecraftData from 'minecraft-data';
import {randomUUID} from 'node:crypto';
import {receiveBroadcast,receiveRecipeBook} from './world-information.js';
import {ResidentStore} from './store.js';
import {Brain} from './brain.js';
import {sidEnabled} from './sid-mode.js';
import {applyController,cognitiveState,inbox,markHandled,recordAwareness,reviewDue,applyReview} from './cognition.js';
import {observe,seesPoint} from './perception.js';
import {executeAction} from './actions.js';
import {Operation} from './operation.js';
import {stopPhysicalNow,fatalDisconnect,reconnectDelay} from './connection.js';
import {executeApprovedActions,decisionDelay} from './execution.js';
import {installProtocolCompatibility} from './protocol-compat.js';
import {shouldExplore,noteMovement,explorationState} from './exploration.js';
import {physicalSnapshot,snapshotDelta} from './ledger.js';
const {pathfinder,Movements}=pathfinderPackage;

export class Resident {
  constructor(name,config,directory,world,budget) {
    this.name=name;this.config=config;this.world=world;
    this.store=new ResidentStore(directory,name,config.initialManual);
    this.budget=budget;this.budget.limit=config.maxCallsPerResident??config.maxSessionModelCalls;
    this.brain=new Brain(config,budget,name);
    this.reviewBrain=new Brain(config,budget,name);this.dialogueBrain=new Brain(config,budget,name);this.moduleControllers=new Set();this.claimedMessages=new Set();this.nextReviewAt=0;this.nextDialogueAt=0;
    this.targets=new Map();this.knownPeers=new Set([...Object.keys(this.store.state.relationships),...this.store.state.importantEvents.filter(m=>m.peer).map(m=>m.peer)]);
    this.desiredOnline=false;this.reconnectAttempts=0;this.reconnectTimer=null;this.resumeAfterReconnect=false;this.connectionReason=null;
    this.generation=0;this.ready=false;this.status='未连接';this.running=false;this.paused=true;
    this.lastObservation=null;this.lastThought='';this.lastAction=null;this.error=null;
    this.activeOperation=null;this.requestController=null;this.waitResolver=null;this.urgent=false;this.lastRequestAt=0;this.nextAllowedAt=0;this.failureCount=0;
  }
  applyConfig(config){this.config=config;this.budget.limit=config.maxCallsPerResident;this.brain=new Brain(config,this.budget,this.name);this.reviewBrain=new Brain(config,this.budget,this.name);this.dialogueBrain=new Brain(config,this.budget,this.name)}
  wake(reason) {
    this.urgent=true;this.wakeReason=reason;
    if(this.waitResolver){const resolve=this.waitResolver;this.waitResolver=null;resolve()}
  }
  async wait(ms) {
    if(this.urgent){this.urgent=false;return}
    let timer;
    await new Promise(resolve=>{
      const done=()=>{clearTimeout(timer);if(this.waitResolver===done)this.waitResolver=null;resolve()};
      this.waitResolver=done;timer=setTimeout(done,ms);
    });
    this.urgent=false;
  }
  stopPhysical() {stopPhysicalNow(this.bot)}
  interrupt(reason) {
    for(const controller of this.moduleControllers)controller.abort(new Error(reason));
    this.activeOperation?.cancel(reason);this.requestController?.abort(new Error(reason));this.stopPhysical();this.wake(reason);
  }
  connect({retry=false}={}) {
    if(this.bot)return;
    if(!retry)this.reconnectAttempts=0;
    this.desiredOnline=true;clearTimeout(this.reconnectTimer);this.reconnectTimer=null;this.connectionReason=null;this.kickReason=null;
    const generation=++this.generation;this.status='正在进入世界';
    const bot=createBot({username:this.name,host:this.config.host,port:this.config.port,version:this.config.minecraftVersion,auth:'offline',checkTimeoutInterval:60000});
    this.bot=bot;
    installProtocolCompatibility(bot,(kind,details)=>{
      this.world.event?.('motor_fault',[this.name],{by:this.name,kind,details});
      this.error='移动兼容层已拦截异常数据，请观察后续是否恢复移动。';
    });
    const recipeQueue=[];
    bot._client.on('recipe_book_add',packet=>{if(generation!==this.generation)return;if(!this.ready)recipeQueue.push(packet);else receiveRecipeBook(this,packet)});
    bot.loadPlugin(pathfinder);
    bot.once('spawn',()=>{
      if(generation!==this.generation)return;
      this.data=minecraftData(bot.version);
      this.world.ensureCommunityBase?.(this);
      const movement=new Movements(bot);movement.canDig=false;movement.allow1by1towers=false;movement.allowParkour=false;movement.allowSprinting=false;movement.maxDropDown=2;
      bot.pathfinder.setMovements(movement);
      this.connectedAt=Date.now();this.resumeAfterReconnect=false;
      this.ready=true;this.status='观察中';this.running=true;this.store.remember('born_or_returned','你在世界中醒来。');
      for(const packet of recipeQueue.splice(0))receiveRecipeBook(this,packet);
      this.recordTrail();
      this.heartbeat=setInterval(()=>{try{this.recordTrail();this.backgroundTick()}catch{}},2000);
      this.loop(generation).catch(error=>{this.error=error.message;this.status='循环停止'});
    });
    bot.on('death',()=>{
      if(generation!==this.generation)return;
      this.interrupt('居民死亡，撤销旧行动并等待复活。');
      this.store.state.deaths++;
      const evidence={time:new Date().toISOString(),observation:this.lastObservation,recent:this.store.state.memories.slice(-15)};
      this.store.state.pendingDeaths.push(evidence);
      const event=this.world.event?.('death',[this.name],{by:this.name,number:this.store.state.deaths,snapshot:physicalSnapshot(this)});
      this.store.remember('death','你死亡了。需要从自己的经历判断原因，不能凭空断定。',{number:this.store.state.deaths,eventId:event?.id});
    });
    bot.on('health',()=>{
      if(generation!==this.generation)return;
      const previous=this.previousHealth;
      if(previous!==undefined&&bot.health<previous){this.store.remember('hurt',`生命从${previous}降至${bot.health}。`);this.wake('感到受伤');if(bot.health<=5)this.interrupt('生命危急，先重新判断处境。')}
      this.previousHealth=bot.health;
    });
    bot.on('wake',()=>this.wake('醒来'));
    bot.on('chat',(username,message)=>{
      if(generation!==this.generation||username===this.name||this.world.residents.has(username))return;
      if(receiveBroadcast(this,username,message))return;
      if(!bot.entity)return;
      const entity=Object.values(bot.entities).find(e=>e.username===username);
      if(entity?.position.distanceTo(bot.entity.position)<=(this.config.hearingRadius??7)&&seesPoint(bot,entity.position)){
        this.store.remember('heard',String(message).slice(0,400),{from:username});this.wake('听到附近话语');
      }
    });
    bot.on('kicked',reason=>{if(generation!==this.generation)return;this.kickReason=typeof reason==='string'?reason:JSON.stringify(reason);this.connectionReason='服务器踢出：'+String(this.kickReason).slice(0,500);this.error=this.connectionReason;});
    bot.on('error',error=>{if(generation!==this.generation)return;this.connectionReason='连接错误：'+String(error.code||error.message||'未知').slice(0,500);this.error=this.connectionReason;this.status='连接错误'});
    bot.on('end',reason=>{
      if(generation!==this.generation)return;
      const resume=this.resumeAfterReconnect||!this.paused;
      this.interrupt('游戏连接已断开。');clearInterval(this.heartbeat);this.ready=false;this.running=false;this.status='已断开';this.bot=null;
      const details=this.connectionReason||String(reason||'连接结束');
      this.store.remember('connection','离开服务器：'+details,{reason:details,retry:this.desiredOnline});
      this.world.event?.('connection',[this.name],{by:this.name,reason:details});
      if(fatalDisconnect(this.kickReason||details)){this.desiredOnline=false;this.error='连接被拒绝，已停止自动重试：'+details}
      else if(this.desiredOnline)this.scheduleReconnect(resume);
    });
  }
  scheduleReconnect(resume){
    const settings=this.config.reconnection||{};
    if(!this.desiredOnline||settings.enabled===false)return;
    if(this.reconnectAttempts>=(settings.maxAttempts??6)){this.status='重连次数已达上限';this.error='多次连接失败，已停止自动重试；可查看断线记录后手动进入。';return}
    this.resumeAfterReconnect=resume;const attempt=++this.reconnectAttempts,delay=reconnectDelay(attempt,settings);
    this.status=`等待重连（第${attempt}次，约${Math.ceil(delay/1000)}秒）`;
    this.reconnectTimer=setTimeout(()=>{
      this.reconnectTimer=null;if(!this.desiredOnline||this.bot)return;
      const shouldResume=this.resumeAfterReconnect;this.connect({retry:true});this.setPaused(!shouldResume);
    },delay);this.reconnectTimer.unref?.();
  }
  pauseForBilling(error){
    if(error.httpStatus!==402)return false;
    if(this.apiBlock)return true;
    this.setPaused(true);this.apiBlock={status:402,time:new Date().toISOString()};this.error=error.message;this.status='API余额不足，模型调用已暂停';
    this.world.event?.('api_account_error',[this.name],{by:this.name,httpStatus:402,action:'paused-until-manually-resumed'});return true;
  }
  moduleInFlight(){return [this.brain,this.reviewBrain,this.dialogueBrain].filter(brain=>brain.inFlight).length}
  backgroundTick(){
    if(this.ready&&Date.now()-(this.connectedAt||Date.now())>60000)this.reconnectAttempts=0;
    if(this.config.cognition?.enabled===false||this.paused||!this.ready||!this.running||this.bot?.health<=0||this.store.state.pendingDeaths.length||this.budget.used>=this.budget.limit)return;
    if(!this.reviewBrain.inFlight&&Date.now()>=this.nextReviewAt&&reviewDue(this.store,this.config))void this.runReview();
    if(!this.dialogueBrain.inFlight&&Date.now()>=this.nextDialogueAt){
      const message=inbox(this.store).find(m=>!this.claimedMessages.has(m.id));
      if(message)void this.runDialogue(message);
    }
  }
  moduleObservation(){
    return {...this.lastObservation,life:this.bot.health,hunger:this.bot.food,inventory:this.bot.inventory.items().map(item=>{
      const object=this.store.state.objects[item.type];return {object:object?.token||null,count:item.count,...(sidEnabled(this.config)?{name:item.name,displayName:item.displayName||item.name}:{})};
    })};
  }
  async runReview(){
    const controller=new AbortController(),generation=this.generation;
    this.moduleControllers.add(controller);this.nextReviewAt=Date.now()+Math.max(30000,this.config.cognition?.reviewIntervalMs??120000);
    const cutoff=this.store.state.memories.at(-1)?.id;
    try{
      const result=await this.reviewBrain.ask(this.store,this.moduleObservation(),null,{signal:controller.signal,mode:'review'});
      if(!controller.signal.aborted&&generation===this.generation&&!this.paused&&this.ready)applyReview(this.store,result,cutoff);
    }catch(error){if(!this.pauseForBilling(error)&&!controller.signal.aborted)this.store.remember('module_error','后台反思暂未完成，不影响当前行动。',{module:'review'})}
    finally{this.moduleControllers.delete(controller)}
  }
  async runDialogue(message){
    const controller=new AbortController(),generation=this.generation,approvedIntention=JSON.stringify(cognitiveState(this.store).intention);
    this.moduleControllers.add(controller);this.claimedMessages.add(message.id);this.nextDialogueAt=Date.now()+10000;
    try{
      this.world.nearby(this,message.from);
      const turns=this.store.state.memories.filter(m=>m.conversationId===message.conversationId&&['heard','said'].includes(m.kind)&&Date.now()-Date.parse(m.time)<60000);
      if(turns.length>(this.config.cognition?.maxDialogueTurns??8)){markHandled(this.store,message.id);return}
      const result=await this.dialogueBrain.ask(this.store,this.moduleObservation(),null,{signal:controller.signal,mode:'dialogue',moduleContext:{message,approved_intention:cognitiveState(this.store).intention,executing_action:this.activeOperation?this.lastAction:null,role:'speech-only-no-new-commitments'}});
      if(controller.signal.aborted||generation!==this.generation||this.paused||!this.ready)return;
      if(approvedIntention!==JSON.stringify(cognitiveState(this.store).intention))return;
      if(result.silent){markHandled(this.store,message.id);return}
      if(result.to!==message.from||result.replyTo!==message.id)throw new Error('对话回复对象不匹配。');
      this.world.speak(this,result.text,result.to,{replyTo:message.id,module:'dialogue'});markHandled(this.store,message.id);
      this.informationRevision=(this.informationRevision||0)+1;this.wake('对话已回应，重新协调意图');
    }catch(error){if(!this.pauseForBilling(error)&&!controller.signal.aborted){this.nextDialogueAt=Date.now()+20000;this.store.remember('dialogue_deferred','这次回应没有送达；需要重新确认同类是否还在附近。',{from:message.from,replyTo:message.id})}}
    finally{this.moduleControllers.delete(controller);this.claimedMessages.delete(message.id)}
  }
  recordTrail() {
    if(!this.ready||!this.bot?.entity)return;
    const p=this.bot.entity.position,dimension=this.bot.game.dimension,last=this.store.state.trail.at(-1);
    if(!last||last.dimension!==dimension||Math.hypot(last.x-p.x,last.y-p.y,last.z-p.z)>=2){
      this.store.state.trail.push({id:randomUUID(),x:p.x,y:p.y,z:p.z,dimension,time:Date.now()});
      if(this.store.state.trail.length>15000)this.store.state.trail.shift();
      this.store.save();
    }
  }
  async ask(observation,reflection=null) {
    this.requestController=new AbortController();this.lastRequestAt=Date.now();
    try{return await this.brain.ask(this.store,observation,reflection,{signal:this.requestController.signal})}
    finally{this.requestController=null}
  }
  async reflect() {
    const evidence=this.store.state.pendingDeaths[0];if(!evidence)return;
    this.status='死亡反思';const result=await this.ask(null,evidence);
    const reflection={time:new Date().toISOString(),text:result.reflection.slice(0,1600),evidenceTime:evidence.time};
    this.store.state.reflections.push(reflection);this.store.state.pendingDeaths.shift();this.store.remember('reflection',reflection.text);
  }
  async perform(action,expected=null) {
    const operation=new Operation(action.type==='gather'?Math.max(30000,this.config.actionTimeoutMs||20000):(this.config.actionTimeoutMs||20000));
    this.activeOperation=operation;
    const onAbort=()=>this.stopPhysical();operation.signal.addEventListener('abort',onAbort,{once:true});
    const before=physicalSnapshot(this),started=Date.now();
    try {
      const result=await executeAction(this,action,operation);operation.check();
      const after=physicalSnapshot(this);
      noteMovement(this,before.position,after.position,action.type);
      const event=this.world.event?.('action_outcome',[this.name],{by:this.name,operationId:operation.id,action:action.type,status:'completed',durationMs:Date.now()-started,before,after,delta:snapshotDelta(before,after)});
      const awareness=recordAwareness(this.store,action,before,after,'completed',expected);
      this.lastOutcome=awareness;
      this.store.remember('action_result',String(result).slice(0,1800),{eventId:event?.id,operationId:operation.id});
      return result;
    }catch(error){
      const message=/^[\u4e00-\u9fff]/.test(error.message)?error.message:'这次动作未成功，原因尚未确认。';
      const event=this.world.event?.('action_outcome',[this.name],{by:this.name,operationId:operation.id,action:action.type,status:operation.signal.aborted?'cancelled-physical-result-uncertain':'failed',durationMs:Date.now()-started,before,after:physicalSnapshot(this)});
      this.lastOutcome=recordAwareness(this.store,action,before,physicalSnapshot(this),'failed',expected,message);
      this.store.remember('action_failed',message,{eventId:event?.id,operationId:operation.id});this.error=message;
      noteMovement(this,before.position,physicalSnapshot(this).position,action.type);
      if(action.type==='explore'){explorationState(this).nextAttemptAt=Date.now()+12000;this.store.save()}
    }finally{
      operation.close();operation.signal.removeEventListener('abort',onAbort);
      if(operation.signal.aborted&&!await operation.drain(3000)){
        this.error='底层动作取消后仍未结束，将重建连接以隔离旧操作。';this.disconnect('底层动作取消后未结束（'+action.type+'）',{reconnect:true});
      }
      this.activeOperation=null;
    }
  }
  async loop(generation) {
    while(this.running&&generation===this.generation){
      if(this.paused||!this.ready||!this.bot?.entity||this.bot.health<=0||this.bot.isSleeping){await this.wait(500);continue}
      const earliest=Math.max(this.nextAllowedAt,this.lastRequestAt+(this.config.minDecisionGapMs??1500));
      if(Date.now()<earliest){await this.wait(earliest-Date.now());continue}
      try {
        if(this.store.state.pendingDeaths.length)await this.reflect();
        if(this.paused||!this.running||generation!==this.generation)continue;
        this.lastObservation=observe(this);
        for(const entity of this.lastObservation.visible_life_and_objects||[])if(entity.peer&&!this.knownPeers.has(entity.peer)){
          this.knownPeers.add(entity.peer);this.store.remember('encounter',`你看见了同类${entity.peer}。`,{peer:entity.peer});
        }
        this.store.remember('observation',`生命${this.lastObservation.life}，饥饿值${this.lastObservation.hunger}。`,{inventory:this.lastObservation.inventory,nearby:this.lastObservation.visible_life_and_objects.map(e=>e.peer||e.appearance)});
        if(shouldExplore(this)){
          this.lastThought='探索优先设置正在引导一段局部移动；不是模型提出的职业或任务。';
          this.lastAction={type:'explore'};this.status='探索附近环境';
          this.store.remember('exploration_policy','按探索优先设置，尝试走向自己可见且较少到过的地面。',{source:'observer-exploration-setting'});
          await this.perform(this.lastAction);
          await this.wait(300);continue;
        }
        const informationRevision=this.informationRevision||0;
        this.status='思考';const decision=await this.ask(this.lastObservation);
        if(informationRevision!==(this.informationRevision||0))continue;
        this.pendingInformation=false;
        if(this.paused||!this.running||generation!==this.generation||!this.bot||this.bot.health<=0||this.store.state.pendingDeaths.length)continue;
        this.error=null;this.failureCount=0;this.lastThought=String(decision.thought||'').slice(0,700);this.lastAction=decision.action;
        if(this.config.cognition?.enabled!==false)applyController(this.store,decision,this.lastObservation);
        this.store.remember('decision',this.lastThought,{action:decision.action,continuation:decision.continuation});this.status='行动：'+decision.action.type;
        if(decision.speech&&decision.action.type!=='speak'){
          try{this.world.speak(this,decision.speech.text,decision.speech.to,{module:'controller'})}catch{this.store.remember('dialogue_deferred','拟说的话未送达，尚未发生交流。')}
        }
        await executeApprovedActions(this,decision,()=>{this.lastObservation=observe(this)});if(!this.paused)this.status='观察中';
      }catch(error){
        if(this.pauseForBilling(error))continue;
        if(!this.paused&&this.running){
          this.error=/^[\u4e00-\u9fff]/.test(error.message)?error.message:'本居民模型请求暂未完成，将独立重试。';
          this.status='等待本居民重试';this.failureCount++;
          this.nextAllowedAt=Date.now()+Math.min(120000,3000*2**Math.min(this.failureCount,5));
          if(this.budget.used>=this.budget.limit)this.setPaused(true);
        }
      }
      await this.wait(decisionDelay(this.config));
    }
  }
  setPaused(paused){if(!paused&&this.apiBlock){this.apiBlock=null;this.error=null;}if(!this.ready)this.resumeAfterReconnect=!paused;this.paused=paused;if(paused){this.interrupt('决策已暂停。');this.status=this.ready?'已暂停决策':'未连接'}else this.wake('继续独立决策')}
  disconnect(reason='手动离线',{reconnect=false}={}){
    this.resumeAfterReconnect=reconnect&&!this.paused;this.desiredOnline=reconnect;clearTimeout(this.reconnectTimer);this.reconnectTimer=null;
    this.connectionReason=reason;this.paused=true;this.running=false;this.interrupt('居民离线，撤销待执行操作。');clearInterval(this.heartbeat);
    this.bot?.quit('InTheWorld: '+reason);
  }
  observerView(){return {name:this.name,ready:this.ready,paused:this.paused,status:this.status,error:this.error,
    thought:this.lastThought,action:this.lastAction,observation:this.lastObservation,vitals:this.ready?{life:this.bot?.health,hunger:this.bot?.food}:null,
    connection:{desiredOnline:this.desiredOnline,reconnectAttempts:this.reconnectAttempts,reason:this.connectionReason},
    modules:{controller:this.brain.inFlight,reflection:this.reviewBrain.inFlight,dialogue:this.dialogueBrain.inFlight,motor:!!this.activeOperation},
    api:{inFlight:this.moduleInFlight()>0,inFlightCount:this.moduleInFlight(),lastLatencyMs:this.brain.lastLatencyMs,lastHttpStatus:this.brain.lastHttpStatus,servedModel:this.brain.lastServedModel||null,calls:this.budget.used,limit:this.budget.limit},
    metrics:this.world.ledger?.metrics(this.name),state:this.store.state}}
}
