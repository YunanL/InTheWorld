import { existsSync, mkdirSync, readFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export function physicalSnapshot(resident) {
  const bot=resident.bot;
  const items={};
  for (const item of bot?.inventory?.items() || []) items[item.type]=(items[item.type]||0)+item.count;
  const p=bot?.entity?.position;
  return {time:new Date().toISOString(),life:bot?.health,hunger:bot?.food,items,
    position:p?{x:p.x,y:p.y,z:p.z}:null,dimension:bot?.game?.dimension};
}
export function snapshotDelta(before,after) {
  const items={};
  for(const type of new Set([...Object.keys(before?.items||{}),...Object.keys(after?.items||{})])) {
    const change=(after?.items?.[type]||0)-(before?.items?.[type]||0);
    if(change)items[type]=change;
  }
  return {items,life:Number.isFinite(before?.life)&&Number.isFinite(after?.life)?after.life-before.life:null,
    hunger:Number.isFinite(before?.hunger)&&Number.isFinite(after?.hunger)?after.hunger-before.hunger:null};
}
export class Ledger {
  constructor(directory) {
    this.events=[];this.file=null;
    if(directory) {
      mkdirSync(directory,{recursive:true});this.file=path.join(directory,'ledger.jsonl');
      if(existsSync(this.file))this.events=readFileSync(this.file,'utf8').split('\n').filter(Boolean).flatMap(line=>{try{return [JSON.parse(line)]}catch{return []}});
    }
  }
  record(type,participants,details={}) {
    const event={id:randomUUID(),time:new Date().toISOString(),type,participants:[...new Set(participants)],...details};
    this.events.push(event);
    if(this.file)appendFileSync(this.file,JSON.stringify(event)+'\n',{mode:0o600});
    return event;
  }
  view() {return this.events.slice(-500)}
  totals(){return {deliveries:this.events.filter(e=>e.type==='delivery_confirmed').length,exchanges:this.events.filter(e=>e.type==='exchange_completed').length,knowledgeTransfers:this.events.filter(e=>e.type==='knowledge_transferred').length,knowledgeApplications:this.events.filter(e=>e.type==='knowledge_applied').length,uncertain:this.events.filter(e=>['delivery_uncertain','fulfillment_uncertain'].includes(e.type)).length}}
  metrics(id) {
    const events=this.events.filter(e=>e.participants.includes(id));
    const result={completedExchanges:0,received:{},given:{},knowledgeReceived:0,knowledgeApplied:0,learningEvents:[],confirmedFoodChanges:0};
    for(const event of events) {
      if(event.type==='exchange_completed')result.completedExchanges++;
      if(event.type==='delivery_confirmed')for(const [type,amount] of [[event.itemType,event.count]]) {
        const target=event.to===id?result.received:result.given;target[type]=(target[type]||0)+amount;
      }
      if(event.type==='knowledge_transferred'&&event.to===id)result.knowledgeReceived++;
      if(event.type==='knowledge_applied'&&event.by===id){result.knowledgeApplied++;result.learningEvents.push(event)}
      if(event.type==='food_observation'&&event.by===id)result.confirmedFoodChanges+=event.hungerChange||0;
    }
    return result;
  }
}
