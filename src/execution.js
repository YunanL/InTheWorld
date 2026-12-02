// Continuations are approved by the same decision-maker, not invented by a motor policy.
const CONTINUOUS=new Set(['craft','go_landmark','approach','gather','break','pickup','equip','eat','craft_known','experiment','place','move','observe']);
export function approvedActions(decision,limit=4){
 const actions=[decision.action];
 for(const action of Array.isArray(decision.continuation)?decision.continuation:[]){
  if(actions.length>=limit||!action||!CONTINUOUS.has(action.type))break;
  actions.push(action);
 }
 return actions;
}
export async function executeApprovedActions(resident,decision,refresh){
 const revision=resident.informationRevision||0,actions=approvedActions(decision);
 let executed=0;
 for(const action of actions){
  if(resident.paused||!resident.running||!resident.ready||resident.bot.health<=0||resident.store.state.pendingDeaths.length)break;
  if(executed){
   if((resident.informationRevision||0)!==revision||resident.bot.health<10||resident.bot.food<8)break;
   refresh();
  }
  resident.lastAction=action;resident.status='行动：'+action.type;
  await resident.perform(action,executed===0?decision.expected:null);executed++;
  if(resident.lastOutcome?.status!=='completed')break;
  if(action.type==='gather'&&resident.store.state.motorSkill?.phase!=='confirmed')break;
 }
 return executed;
}
export function decisionDelay(config,random=Math.random){return Math.max(0,config.decisionIntervalMs??500)+random()*200}
