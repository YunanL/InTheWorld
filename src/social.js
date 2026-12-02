import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { appearance, seesPoint } from './perception.js';
import { immediateOperation } from './operation.js';
import { Ledger, physicalSnapshot, snapshotDelta } from './ledger.js';
import {sidEnabled} from './sid-mode.js';
import { atomicJSON } from './settings.js';

export class Society {
  constructor(config,directory=null) {
    this.config=config;this.residents=new Map();this.offers=new Map();this.promises=new Map();this.activities=new Map();this.deliveryLocks=new Set();
    this.communityFile=directory?path.join(directory,'community.json'):null;
    this.community=this.communityFile&&existsSync(this.communityFile)?JSON.parse(readFileSync(this.communityFile,'utf8')):{landmarks:[]};
    this.ledger=new Ledger(directory);this.file=directory?path.join(directory,'agreements.json'):null;
    if(this.file&&existsSync(this.file)) {
      const saved=JSON.parse(readFileSync(this.file,'utf8'));
      this.offers=new Map((saved.offers||[]).map(offer=>[offer.id,offer]));
      this.promises=new Map((saved.promises||[]).map(p=>[p.id,p]));
      this.activities=new Map((saved.activities||[]).map(p=>[p.id,p]));
      for(const offer of this.offers.values())if(['paying','fulfilling'].includes(offer.status))offer.status='uncertain-after-restart';
      this.save();
    }
  }
  save(){if(this.file)atomicJSON(this.file,{offers:[...this.offers.values()],promises:[...this.promises.values()],activities:[...this.activities.values()]})}
  ensureCommunityBase(resident){
    if(!sidEnabled(this.config)||this.community.landmarks.length||!resident.bot?.entity)return;
    const p=resident.bot.entity.position;this.community.landmarks.push({id:'community-base',label:'社区集合点',x:p.x,y:p.y,z:p.z,dimension:resident.bot.game?.dimension||'overworld',source:'experiment-first-resident-arrival',recorded:new Date().toISOString()});
    if(this.communityFile)atomicJSON(this.communityFile,this.community);
  }
  event(type,people,details={}){return this.ledger.record(type,people,details)}
  nearby(actor,name) {
    const other=this.residents.get(name);
    if(!other||other===actor||!other.ready||!actor.ready||!actor.bot?.entity||!other.bot?.entity||actor.bot.entity.position.distanceTo(other.bot.entity.position)>this.config.interactionRadius||!seesPoint(actor.bot,other.bot.entity.position))throw new Error('该同类不在可交互范围内。');
    return other;
  }
  wake(actor,reason){actor.wake?.(reason)}
  speak(actor,text,to,metadata={}) {
    if(typeof text!=='string'||!text.trim())throw new Error('话语不能为空。');text=text.slice(0,500);
    const recipients=to?[this.nearby(actor,to)]:[...this.residents.values()].filter(other=>{try{return this.nearby(actor,other.name)}catch{return false}});
    const parent=metadata.replyTo?actor.store.state.importantEvents.find(m=>m.id===metadata.replyTo&&m.kind==='heard'&&m.from===to):null;
    if(metadata.replyTo&&!parent)throw new Error('回复必须关联自己实际收到的对方话语。');
    const conversationId=parent?.conversationId||(to?[actor.name,to].sort().join(':'):'local:'+actor.name);
    const event=this.event('speech',[actor.name,...recipients.map(r=>r.name)],{from:actor.name,to:recipients.map(r=>r.name),private:!!to,conversationId,text,replyTo:metadata.replyTo||null,module:metadata.module||'controller'});
    for(const other of recipients) {
      other.store.remember('heard',text,{from:actor.name,private:!!to,eventId:event.id,conversationId,replyTo:metadata.replyTo||null});
      actor.knownPeers.add(other.name);other.knownPeers.add(actor.name);
      other.informationRevision=(other.informationRevision||0)+1;other.pendingInformation=true;
      this.wake(other,'收到附近同类的话语');
    }
    const replied=metadata.replyTo||actor.store.state.importantEvents.filter(m=>m.kind==='heard'&&m.conversationId===conversationId).at(-1)?.id;
    if(replied){const c=actor.store.state.cognition;if(c&&!c.handledMessages.includes(replied)){c.handledMessages.push(replied);c.handledMessages=c.handledMessages.slice(-200)}}
    actor.store.remember('said',text,{to:recipients.map(r=>r.name),private:!!to,eventId:event.id,conversationId,replyTo:metadata.replyTo||null});
    if(!to)actor.bot.chat(text.replace(/^[\/!]+/,'').slice(0,180));
    return `话语已传给附近的${recipients.length}位同类。`;
  }
  recipe(actor,id) {
    const k=actor.store.state.knowledge.find(k=>k.id===id&&k.kind==='recipe'&&k.status==='verified');
    if(!k)throw new Error('只能传授自己实际验证过的方法。');return k;
  }
  transfer(actor,recipient,knowledge,source={},operation=immediateOperation) {
    return operation.commit(()=>{
      for(const type of new Set([...knowledge.recipe.grid.flat(),knowledge.recipe.result.id].filter(x=>x!==null))) {
        const item=actor.data.items[type];recipient.store.object(type,item?.name||'',appearance(item?.name||'',true));
      }
      const alreadyKnown=recipient.store.state.knowledge.some(k=>k.kind==='recipe'&&JSON.stringify(k.recipe)===JSON.stringify(knowledge.recipe));
      const event=this.event('knowledge_transferred',[actor.name,recipient.name],{from:actor.name,to:recipient.name,recipe:knowledge.recipe,alreadyKnown,sourceKnowledge:knowledge.id,...source,operationId:operation.id});
      const learned=recipient.store.addRecipe(knowledge.recipe,'communicated',{speaker:actor.name,...source,eventId:event.id,alreadyKnown});
      recipient.store.remember('learned_claim',`${actor.name}向你传授了一个组合方法；你还没有亲自验证。`,{knowledge:learned.id,eventId:event.id,from:actor.name});
      actor.store.remember('shared_knowledge',`向${recipient.name}传授了组合方法。`,{knowledge:knowledge.id,eventId:event.id,to:recipient.name});
      this.wake(recipient,'收到新的方法');return learned;
    });
  }
  teach(actor,to,id,operation=immediateOperation){this.transfer(actor,this.nearby(actor,to),this.recipe(actor,id),{method:'voluntary-teaching'},operation);return '你主动传授了这个方法，其他记忆没有共享。'}
  offer(actor,to,id,want,count,description='') {
    const k=this.recipe(actor,id);
    return this.createOffer(actor,to,{kind:'knowledge',knowledge:id,resultType:k.recipe.result.id},want,count,description);
  }
  offerItems(actor,to,object,giveCount,want,count,description='') {
    const item=actor.store.resolveObject(object);
    if(!item||!Number.isInteger(giveCount)||giveCount<1||giveCount>64)throw new Error('要给出的物品或数量无效。');
    return this.createOffer(actor,to,{kind:'items',giveType:item.type,giveCount,resultType:item.type},want,count,description);
  }
  createOffer(actor,to,product,want,count,description) {
    const recipient=this.nearby(actor,to),object=actor.store.resolveObject(want);
    if(!object||!Number.isInteger(count)||count<1||count>64)throw new Error('交换条件无效。');
    recipient.store.object(object.type,object.actualName,object.appearance);
    const output=actor.data.items[product.resultType];recipient.store.object(product.resultType,output?.name||'',appearance(output?.name||'',true));
    const offer={id:randomUUID(),seller:actor.name,buyer:to,...product,wantType:object.type,count,description:String(description).slice(0,300),policy:this.config.exchangePolicy||'protected',status:'open',created:Date.now(),expires:Date.now()+300000};
    this.offers.set(offer.id,offer);this.save();
    const event=this.event('offer_created',[actor.name,to],{offerId:offer.id,kind:offer.kind,from:actor.name,to,productType:product.resultType,wantType:object.type,count,description:offer.description});
    recipient.store.remember('offer_received',`${actor.name}提出了交换，产物与条件在你的报价列表中。`,{offer:offer.id,eventId:event.id,from:actor.name});
    actor.store.remember('offer_made',`向${to}提出交换条件。`,{offer:offer.id,eventId:event.id,to});this.wake(recipient,'收到交换条件');
    return '报价已送达；对方可以询问、还价、拒绝或接受。';
  }
  offersFor(actor) {
    return [...this.offers.values()].filter(o=>(o.buyer===actor.name||o.seller===actor.name)&&!(o.status==='open'&&o.expires<Date.now())).slice(-20).map(o=>({
      id:o.id,from:o.seller,to:o.buyer,role:o.seller===actor.name?'seller':'buyer',kind:o.kind,status:o.status,
      product:actor.store.state.objects[o.resultType]?.token,
      productAppearance:actor.store.state.objects[o.resultType]?.appearance||'卖方描述的物件',
      sellerClaim:o.description,want:actor.store.state.objects[o.wantType]?.token,count:o.count,giveCount:o.giveCount,
      alreadyKnowsOutput:actor.store.state.knowledge.some(k=>k.kind==='recipe'&&k.recipe.result.id===o.resultType),
      exchangePolicy:o.policy||this.config.exchangePolicy||'protected',
    }));
  }
  counter(actor,id,count,text='') {
    const old=this.offers.get(id);
    if(!old||old.buyer!==actor.name||old.status!=='open'||old.expires<Date.now()||!Number.isInteger(count)||count<1||count>64)throw new Error('不能对这个报价还价。');
    const seller=this.nearby(actor,old.seller);
    old.status='superseded';
    const offer={...old,id:randomUUID(),parent:id,status:'countered',count,created:Date.now(),expires:Date.now()+300000};
    this.offers.set(offer.id,offer);this.save();
    const event=this.event('counter_offer',[actor.name,seller.name],{offerId:offer.id,parentOffer:id,count,text:String(text).slice(0,300)});
    seller.store.remember('offer_received',`${actor.name}把要求数量改为${count}并还价：${String(text).slice(0,300)}`,{offer:offer.id,eventId:event.id,from:actor.name});
    this.wake(seller,'收到还价');return '还价已提出，等待卖方确认。';
  }
  reject(actor,id,reason='') {
    const offer=this.offers.get(id);
    if(!offer||![offer.seller,offer.buyer].includes(actor.name)||['completed','paying','fulfilling'].includes(offer.status))throw new Error('不能拒绝这个报价。');
    const other=this.residents.get(actor.name===offer.seller?offer.buyer:offer.seller);
    const paid=offer.paymentEvent;
    offer.status=paid?'refused-after-payment':'rejected';this.save();
    const event=this.event('offer_rejected',[offer.seller,offer.buyer],{offerId:id,by:actor.name,reason:String(reason).slice(0,300),paymentEvent:paid||null});
    for(const person of [actor,other].filter(Boolean))person.store.remember('trade_unconfirmed',`${actor.name}拒绝了交换${paid?'；已有付款，尚未补偿':''}：${String(reason).slice(0,300)}`,{offer:id,eventId:event.id,from:actor.name});
    if(other)this.wake(other,'对方拒绝了交换');return '拒绝已记录，不会自动退款或替双方改变关系判断。';
  }
  async deliver(actor,recipient,type,count,operation=immediateOperation,context={}) {
    operation.check();
    if(this.deliveryLocks.has(actor.name)||this.deliveryLocks.has(recipient.name))throw new Error('其中一方正在处理另一笔实物交付。');
    this.deliveryLocks.add(actor.name);this.deliveryLocks.add(recipient.name);
    const total=who=>who.bot.inventory.items().filter(i=>i.type===type).reduce((sum,i)=>sum+i.count,0);
    const beforeActor=physicalSnapshot(actor),beforeRecipient=physicalSnapshot(recipient);
    const tracked=new Map(),picked=new Set();let pickedCount=0;
    const recordDrop=entity=>{
      const item=entity.getDroppedItem?.();
      if(item?.type===type&&entity.position?.distanceTo(actor.bot.entity.position)<=2.5&&!tracked.has(entity.id))tracked.set(entity.id,item.count);
    };
    const recordCollect=(collector,collected)=>{
      if(collector.id===recipient.bot.entity.id&&tracked.has(collected.id)&&!picked.has(collected.id)){
        picked.add(collected.id);pickedCount+=tracked.get(collected.id);
      }
    };
    try {
      if(total(actor)<count)throw new Error('没有足够的物品。');
      if(actor.bot.entity.position.distanceTo(recipient.bot.entity.position)>1.6){
        const {default:pkg}=await import('mineflayer-pathfinder');const p=recipient.bot.entity.position;
        await operation.wait(()=>actor.bot.pathfinder.goto(new pkg.goals.GoalNear(p.x,p.y,p.z,1)));
      }
      operation.check();
      await operation.wait(()=>actor.bot.lookAt(recipient.bot.entity.position.offset(0,1,0)));
      actor.bot.on('itemDrop',recordDrop);actor.bot.on('playerCollect',recordCollect);recipient.bot.on('playerCollect',recordCollect);
      operation.check();await operation.wait(()=>actor.bot.toss(type,null,count));
      const deadline=Date.now()+(this.config.deliveryTimeoutMs||12000);
      while(Date.now()<deadline) {
        operation.check();
        if(tracked.size===1&&[...tracked.values()][0]===count&&pickedCount===count&&total(recipient)>=((beforeRecipient.items[type]||0)+count)&&total(actor)<=((beforeActor.items[type]||0)-count)) {
          return operation.commit(()=>{
            const afterActor=physicalSnapshot(actor),afterRecipient=physicalSnapshot(recipient);
            const event=this.event('delivery_confirmed',[actor.name,recipient.name],{from:actor.name,to:recipient.name,itemType:type,count,pickedEntityIds:[...picked],before:{[actor.name]:beforeActor,[recipient.name]:beforeRecipient},after:{[actor.name]:afterActor,[recipient.name]:afterRecipient},delta:{[actor.name]:snapshotDelta(beforeActor,afterActor),[recipient.name]:snapshotDelta(beforeRecipient,afterRecipient)},operationId:operation.id,...context});
            recipient.store.state.resourceSources.push({eventId:event.id,from:actor.name,itemType:type,count,remaining:count});recipient.store.save();
            actor.store.remember('delivery',`已用掉落和拾取事件确认向${recipient.name}交付${count}个物件。`,{eventId:event.id,to:recipient.name});
            recipient.store.remember('delivery',`已确认收到${actor.name}交付的${count}个物件。`,{eventId:event.id,from:actor.name});
            this.wake(recipient,'收到实物');return event;
          });
        }
        await operation.sleep(100);
      }
      throw new Error('未同时确认本次掉落物被对方拾取和双方库存变化；可能已部分交付，需要重新观察。');
    } catch(error) {
      this.event('delivery_uncertain',[actor.name,recipient.name],{from:actor.name,to:recipient.name,itemType:type,count,operationId:operation.id,...context,after:{[actor.name]:physicalSnapshot(actor),[recipient.name]:physicalSnapshot(recipient)}});
      throw error;
    } finally {
      let spent=Math.max(0,Math.min(count,(beforeActor.items[type]||0)-total(actor)));
      for(const lot of actor.store.state.resourceSources){if(lot.itemType===type&&spent>0){const used=Math.min(lot.remaining,spent);lot.remaining-=used;spent-=used}}
      actor.store.save();
      actor.bot.removeListener?.('itemDrop',recordDrop);actor.bot.removeListener?.('playerCollect',recordCollect);recipient.bot.removeListener?.('playerCollect',recordCollect);
      this.deliveryLocks.delete(actor.name);this.deliveryLocks.delete(recipient.name);
    }
  }
  async accept(actor,id,operation=immediateOperation) {
    const offer=this.offers.get(id);
    if(offer?.seller===actor.name&&offer.status==='countered'){
      if(offer.expires<Date.now())throw new Error('这次还价已过期。');
      this.nearby(actor,offer.buyer);offer.status='open';this.save();
      const buyer=this.residents.get(offer.buyer);buyer.store.remember('offer_received',`${actor.name}同意了你的还价，报价等待你接受。`,{offer:id,from:actor.name});this.wake(buyer,'还价获同意');return '已同意还价，等待买方确认并付款。';
    }
    if(!offer||offer.buyer!==actor.name||offer.status!=='open'||offer.expires<Date.now())throw new Error('报价不存在、已过期或不属于你。');
    const seller=this.nearby(actor,offer.seller);
    if(offer.kind==='knowledge')this.recipe(seller,offer.knowledge);
    operation.check();offer.status='paying';this.save();
    const event=this.event('exchange_accepted',[actor.name,seller.name],{offerId:id,by:actor.name});
    actor.store.remember('trade_started','你决定接受条件，开始实物交付。',{offer:id,eventId:event.id});
    try {
      const delivery=await operation.wait(()=>this.deliver(actor,seller,offer.wantType,offer.count,operation,{offerId:id,leg:'payment'}));
      operation.commit(()=>{offer.paymentEvent=delivery?.id||event.id;offer.status='awaiting-voluntary-fulfillment';this.save()});
      seller.store.remember('promise',`${actor.name}已确认支付，你可以自行决定履行交换。`,{offer:id,from:actor.name,eventId:offer.paymentEvent});this.wake(seller,'买方已付款，等待你自行履约');
      if((offer.policy||this.config.exchangePolicy||'protected')==='protected')return await this.fulfill(seller,id,operation);
      return '你已实际付款；当前是自愿履约制度，等待对方决定履行。对方也可能失约。';
    } catch(error) {
      if(!['completed','awaiting-voluntary-fulfillment'].includes(offer.status)){offer.status='uncertain';this.save()}
      actor.store.remember('trade_unconfirmed','交换执行中断；请重新观察，不能假设物品已返还。',{offer:id});
      seller.store.remember('trade_unconfirmed','交换执行中断，没有确认完成全部交付。',{offer:id});throw error;
    }
  }
  async fulfill(actor,id,operation=immediateOperation) {
    const offer=this.offers.get(id);
    if(!offer||offer.seller!==actor.name||offer.status!=='awaiting-voluntary-fulfillment'||!offer.paymentEvent)throw new Error('没有属于你且已确认付款的待履行报价。');
    const buyer=this.nearby(actor,offer.buyer);
    operation.check();offer.status='fulfilling';this.save();
    try {
      if(offer.kind==='knowledge')this.transfer(actor,buyer,this.recipe(actor,offer.knowledge),{method:'barter',offerId:id,paymentEvent:offer.paymentEvent},operation);
      else await operation.wait(()=>this.deliver(actor,buyer,offer.giveType,offer.giveCount,operation,{offerId:id,leg:'product',paymentEvent:offer.paymentEvent}));
      operation.commit(()=>{
        offer.status='completed';this.save();
        const event=this.event('exchange_completed',[actor.name,buyer.name],{offerId:id,paymentEvent:offer.paymentEvent,from:actor.name,to:buyer.name});
        for(const person of [actor,buyer])person.store.remember('trade_completed','这次交换的双方交付已确认，后续是否有用需要实际使用。',{offer:id,eventId:event.id});
      });
      return '双方交付已完成并记录；知识或物品的实际用途还需个人验证。';
    } catch(error) {offer.status='uncertain';this.save();this.event('fulfillment_uncertain',[actor.name,buyer.name],{offerId:id,paymentEvent:offer.paymentEvent});throw error}
  }
  proposeActivity(actor,goal,peers){
    if(typeof goal!=='string'||!goal.trim()||!Array.isArray(peers)||!peers.length||peers.length>8)throw new Error('共同活动需要具体目标和1到8位附近同类。');
    const others=[...new Set(peers)].map(name=>this.nearby(actor,name));
    const activity={id:randomUUID(),goal:goal.slice(0,500),proposer:actor.name,invited:others.map(r=>r.name),members:[actor.name],claims:{},created:new Date().toISOString()};
    this.activities.set(activity.id,activity);this.save();
    const event=this.event('activity_proposed',[actor.name,...activity.invited],{by:actor.name,activityId:activity.id,goal:activity.goal});
    for(const person of [actor,...others]){
      person.store.state.activities ||= {};
      person.store.state.activities[activity.id]={id:activity.id,goal:activity.goal,proposer:actor.name,members:[actor.name],status:person===actor?'joined':'invited',responses:{},created:activity.created};
      person.store.remember('activity',`${actor.name}提议共同活动：${activity.goal}。是否加入由各自决定。`,{activity:activity.id,from:actor.name,to:activity.invited,eventId:event.id});
      person.pendingInformation=true;person.informationRevision=(person.informationRevision||0)+1;this.wake(person,'收到共同活动提议');
    }
    return `共同活动编号${activity.id}；尚未得到其他人的同意，不代表他们已加入或行动。`;
  }
  respondActivity(actor,id,response,to){
    const activity=this.activities.get(id),known=actor.store.state.activities?.[id];
    if(!activity||!known||!['join','decline','leave','complete'].includes(response))throw new Error('你没有收到这个活动，或回应无效。');
    const anchor=this.nearby(actor,to||known.proposer);
    if(!known.members.includes(anchor.name)||!activity.members.includes(anchor.name))throw new Error('需要向自己知道的活动参与者当面回应。');
    if(response==='decline'&&activity.members.includes(actor.name))throw new Error('已经加入时应选择leave退出。');
    if(response==='leave'&&!activity.members.includes(actor.name))throw new Error('尚未加入这个活动。');
    if(response==='join'&&!activity.invited.includes(actor.name)&&!activity.members.includes(actor.name))throw new Error('你尚未获邀加入这个活动。');
    if(response==='complete'&&!activity.members.includes(actor.name))throw new Error('你尚未参与这个活动。');
    if(response==='join'&&!activity.members.includes(actor.name))activity.members.push(actor.name);
    if(response==='leave')activity.members=activity.members.filter(name=>name!==actor.name);
    activity.claims[actor.name]={response,time:new Date().toISOString()};this.save();
    const listeners=[actor,...[...this.residents.values()].filter(other=>{
      if(!other.store.state.activities?.[id])return false;
      try{return !!this.nearby(actor,other.name)}catch{return false}
    })];
    const event=this.event('activity_response',listeners.map(r=>r.name),{by:actor.name,activityId:id,response,goal:activity.goal});
    for(const person of listeners){
      const local=person.store.state.activities[id];local.responses[actor.name]={response,time:new Date().toISOString()};
      if(response==='join'&&!local.members.includes(actor.name))local.members.push(actor.name);
      if(response==='leave')local.members=local.members.filter(name=>name!==actor.name);
      if(person===actor)local.status={join:'joined',decline:'declined',leave:'left',complete:'self-reported-complete'}[response];
      person.store.remember('activity',`${actor.name}对共同活动作出${response}回应；完成声明仍需实际结果佐证。`,{activity:id,from:actor.name,to:listeners.map(r=>r.name),eventId:event.id});
      person.pendingInformation=true;person.informationRevision=(person.informationRevision||0)+1;this.wake(person,'听到共同活动的回应');
    }
    return '回应已由现场参与者各自记住；远处居民不会自动得知。';
  }
  promise(actor,to,text,dueSeconds) {
    const other=this.nearby(actor,to);
    if(typeof text!=='string'||!text.trim()||!Number.isFinite(dueSeconds)||dueSeconds<1||dueSeconds>86400)throw new Error('承诺内容或期限无效。');
    const promise={id:randomUUID(),from:actor.name,to,text:text.slice(0,500),created:Date.now(),due:Date.now()+dueSeconds*1000,assessments:{}};
    this.promises.set(promise.id,promise);this.save();
    const event=this.event('promise_made',[actor.name,to],{promise});
    for(const person of [actor,other])person.store.remember('promise',`${actor.name}向${to}承诺：${promise.text}`,{promise:promise.id,eventId:event.id,from:actor.name});
    this.wake(other,'收到承诺');return '承诺已被双方各自记住，系统不会强迫履行。';
  }
  assessPromise(actor,id,outcome,note) {
    const promise=this.promises.get(id);
    if(!promise||![promise.from,promise.to].includes(actor.name)||!['fulfilled','disputed','withdrawn'].includes(outcome))throw new Error('承诺或判断无效。');
    promise.assessments[actor.name]={outcome,note:String(note).slice(0,500),time:Date.now()};this.save();
    const event=this.event('promise_assessed',[promise.from,promise.to],{promiseId:id,by:actor.name,outcome,note:String(note).slice(0,500)});
    actor.store.remember('promise_assessed',`你对承诺的判断是${outcome}：${String(note).slice(0,500)}`,{promise:id,eventId:event.id});return '记录了你的判断，没有替另一方作出相同判断。';
  }
  promisesFor(actor){return [...this.promises.values()].filter(p=>p.from===actor.name||p.to===actor.name).slice(-20).map(p=>({...p,assessments:p.assessments[actor.name]?{[actor.name]:p.assessments[actor.name]}:{}}))}
}
