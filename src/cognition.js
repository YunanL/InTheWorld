import {randomUUID} from 'node:crypto';

const SOCIAL=new Set(['activity','heard','said','encounter','delivery','received','promise','promise_assessed','trade_completed','trade_unconfirmed','learned_claim','shared_knowledge','offer_received','offer_made']);
export function cognitiveState(store){
 const state=store.state;
 state.cognition ||= {version:1,intention:null,peerModels:{},outcomes:[],reviews:[],handledMessages:[],lastReviewAt:0,lastReviewMemory:null,revision:0};
 const c=state.cognition;c.handledMessages ||= [];c.peerModels ||= {};c.outcomes ||= [];c.reviews ||= [];
 return c;
}
function involved(event,peer){return event.peer===peer||event.from===peer||event.to===peer||Array.isArray(event.to)&&event.to.includes(peer)}
function allPersonal(store){return [...new Map([...store.state.importantEvents,...store.state.memories].map(e=>[e.id,e])).values()]}
export function noteCognitiveEvent(store,event){
 const c=cognitiveState(store);
 if(!SOCIAL.has(event.kind))return;
 const peers=[event.peer,event.from,...(Array.isArray(event.to)?event.to:[event.to])].filter(p=>p&&p!==store.state.id);
 for(const peer of new Set(peers)){
  const model=c.peerModels[peer] ||= {peer,summary:'尚未形成判断',evidence:[],lastInteraction:null};
  if(!model.evidence.includes(event.id))model.evidence.push(event.id);
  model.evidence=model.evidence.slice(-30);model.lastInteraction=event.time;
 }
}
function terms(text){
 const tokens=String(text).toLowerCase().match(/[a-z0-9_]+|[\u4e00-\u9fff]{2,}/g)||[];
 return [...new Set(tokens.flatMap(t=>/^[\u4e00-\u9fff]+$/.test(t)?Array.from({length:Math.max(1,t.length-1)},(_,i)=>t.slice(i,i+2)):[t]))].slice(0,80);
}
export function retrieveContext(store,observation){
 const c=cognitiveState(store),peers=(observation?.visible_life_and_objects||[]).map(e=>e.peer).filter(Boolean);
 const query=terms([c.intention?.goal,...peers,...(store.state.memories.slice(-5).map(e=>e.text))].filter(Boolean).join(' '));
 const now=Date.now();
 return allPersonal(store).filter(e=>!['observation','exploration_policy'].includes(e.kind)).map(e=>{
  const text=JSON.stringify(e).toLowerCase(),relevance=query.reduce((n,t)=>n+(text.includes(t)?1:0),0)/Math.max(1,query.length);
  const importance=SOCIAL.has(e.kind)||['death','reflection','discovery','daily_reflection','god_broadcast'].includes(e.kind)?1:.2;
  return {e,score:relevance*3+importance+Math.exp(-Math.max(0,now-Date.parse(e.time))/600000)+peers.some(p=>involved(e,p))};
 }).sort((a,b)=>b.score-a.score).slice(0,12).map(x=>x.e);
}
export function inbox(store){
 const c=cognitiveState(store),done=new Set(c.handledMessages);
 return store.state.importantEvents.filter(e=>e.kind==='heard'&&e.conversationId&&!done.has(e.id)&&Date.now()-Date.parse(e.time)<120000).slice(-8);
}
export function markHandled(store,id){const c=cognitiveState(store);if(!c.handledMessages.includes(id))c.handledMessages.push(id);c.handledMessages=c.handledMessages.slice(-200);store.save()}
export function cognitiveContext(store,observation){
 const c=cognitiveState(store),personal=allPersonal(store);
 return {intention:c.intention,motor_skill:store.state.motorSkill||null,peer_models:Object.values(c.peerModels).slice(-30),retrieved_experiences:retrieveContext(store,observation),
  action_awareness:c.outcomes.slice(-6).map(o=>({...o,observed:{...o.observed,itemDelta:undefined,itemChanges:Object.entries(o.observed.itemDelta).map(([type,amount])=>({object:store.state.objects[type]?.token||'尚未识别的背包物件',amount}))}})),daily_reflections:c.reviews.slice(-4),inbox:inbox(store),
  recent_dialogue:personal.filter(e=>e.conversationId&&['heard','said'].includes(e.kind)).slice(-16),
  controller_revision:c.revision};
}
export function applyController(store,decision,observation){
 const c=cognitiveState(store),input=decision.intention;
 if(input&&typeof input.goal==='string'&&input.goal.trim()){
  const same=c.intention&&(input.id===c.intention.id||(!input.id&&input.goal.trim()===c.intention.goal));
  const status=['active','completed','abandoned'].includes(input.status)?input.status:'active';
  c.intention={id:same?c.intention.id:randomUUID(),goal:input.goal.slice(0,500),why:String(input.why||'').slice(0,400),steps:Array.isArray(input.steps)?input.steps.slice(0,6).map(s=>String(s).slice(0,180)):[],status,
   created:same?c.intention.created:new Date().toISOString(),updated:new Date().toISOString(),completion:'self-assessment-not-world-fact'};
  if(!same||status!=='active')store.remember('intention',c.intention.goal,{intentionId:c.intention.id,status});
 }
 const own=new Map(allPersonal(store).map(e=>[e.id,e]));
 for(const update of (Array.isArray(decision.social_updates)?decision.social_updates:[]).slice(0,4)){
  const peer=c.peerModels[update.peer];if(!peer||typeof update.summary!=='string')continue;
  const evidence=(Array.isArray(update.evidence)?update.evidence:[]).filter(id=>own.has(id)&&involved(own.get(id),update.peer));
  if(!evidence.length)continue;
  peer.summary=update.summary.slice(0,700);peer.basis=evidence.slice(-8);peer.updated=new Date().toISOString();
  store.state.relationships[update.peer]={stance:'个人推测',note:peer.summary,evidence:peer.basis,updated:peer.updated};
 }
 c.revision++;store.save();
}
export function recordAwareness(store,action,before,after,status,expected=null,error=null){
 const c=cognitiveState(store),itemDelta={};
 for(const type of new Set([...Object.keys(before?.items||{}),...Object.keys(after?.items||{})])){const amount=(after?.items?.[type]||0)-(before?.items?.[type]||0);if(amount)itemDelta[type]=amount}
 const movement=before?.position&&after?.position?Math.hypot(after.position.x-before.position.x,after.position.y-before.position.y,after.position.z-before.position.z):0;
 const same=JSON.stringify(action)===JSON.stringify(c.outcomes.at(-1)?.action);
 const entry={id:randomUUID(),time:new Date().toISOString(),intentionId:c.intention?.id,action:structuredClone(action),expected:typeof expected==='string'?expected.slice(0,350):null,status,
  observed:{itemDelta,moved:Number.isFinite(movement)?Math.round(movement*10)/10:0,lifeChange:(after?.life??0)-(before?.life??0),hungerChange:(after?.hunger??0)-(before?.hunger??0)},
  error,repeatedFailures:status==='failed'?(same?(c.outcomes.at(-1)?.repeatedFailures||0)+1:1):0};
 c.outcomes.push(entry);if(c.outcomes.length>30)c.outcomes.shift();store.save();return entry;
}
export function reviewDue(store,config,now=Date.now()){
 const c=cognitiveState(store),settings=config.cognition||{};
 if(settings.enabled===false||now-c.lastReviewAt<(settings.reviewIntervalMs??120000))return false;
 const memories=store.state.memories,index=memories.findIndex(e=>e.id===c.lastReviewMemory),fresh=index<0?memories:memories.slice(index+1);
 return fresh.filter(e=>!['observation','exploration_policy','decision'].includes(e.kind)).length>=(settings.reviewMinEvents??12);
}
export function applyReview(store,result,cutoff){
 const c=cognitiveState(store),evidence=new Map(allPersonal(store).map(e=>[e.id,e]));
 const ids=(Array.isArray(result.evidence)?result.evidence:[]).filter(id=>evidence.has(id));
 if(!ids.length)return false;
 const review={id:randomUUID(),time:new Date().toISOString(),text:String(result.reflection||'').slice(0,1600),evidence:ids.slice(-12),status:'personal-hypothesis'};
 if(!review.text)return false;
 c.reviews.push(review);c.reviews=c.reviews.slice(-30);c.lastReviewAt=Date.now();c.lastReviewMemory=cutoff;
 // A slow module may suggest social interpretations, but cannot replace the controller's intention.
 applyController(store,{social_updates:result.social_updates});
 store.remember('daily_reflection',review.text,{evidence:review.evidence,reviewId:review.id});store.save();return true;
}
