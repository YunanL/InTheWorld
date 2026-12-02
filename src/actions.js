import pathfinderPackage from 'mineflayer-pathfinder';
import { Vec3 } from 'vec3';
import { randomUUID } from 'node:crypto';
import { validateGrid, findTrial, matchesTrial, trimGrid } from './recipes.js';
import { appearance, seesPoint, observe } from './perception.js';
import { immediateOperation } from './operation.js';
import {sidEnabled} from './sid-mode.js';
import { chooseFrontier,explorationState } from './exploration.js';
const {goals}=pathfinderPackage;

function visibleTarget(resident,token,kind) {
  const target=resident.targets.get(token);
  if(!target||(kind&&target.kind!==kind))throw new Error('该目标不在这次观察中。');
  const position=target.kind==='block'?target.position:resident.bot.entities[target.id]?.position;
  if(!position||position.distanceTo(resident.bot.entity.position)>resident.config.perceptionRadius||!seesPoint(resident.bot,position))throw new Error('目标已经离开可见范围。');
  return {...target,position};
}
function carried(resident,token) {
  const object=resident.store.resolveObject(token);
  const item=object&&resident.bot.inventory.items().find(item=>item.type===object.type);
  if(!item)throw new Error('背包里没有这个物件。');return item;
}
function count(value){if(!Number.isInteger(value)||value<1||value>64)throw new Error('数量必须在1到64之间。');return value}
function event(resident,type,details){return resident.world?.event?.(type,[resident.name],{by:resident.name,...details})}
function objectFor(resident,item){return resident.store.object(item.type??item.id,item.name||resident.data.items[item.type??item.id]?.name||'',appearance(item.name||resident.data.items[item.type??item.id]?.name||'',true))}
function closeWindow(bot,window){try{if(window?.close)window.close();else if(bot.currentWindow)bot.closeWindow(bot.currentWindow)}catch{}}
async function experiment(resident,tokenGrid,operation,knownMethod=null) {
  const {bot,store}=resident;
  const table=resident.visibleTable&&bot.blockAt(resident.visibleTable);
  const tableAvailable=table?.name==='crafting_table'&&table.position.distanceTo(bot.entity.position)<=4&&bot.canSeeBlock(table);
  const grid=validateGrid(tokenGrid,store,bot.inventory.items(),tableAvailable);
  const rule=findTrial(resident.data.recipes,grid);
  if(!rule)return '这次排列没有产生可制作的物件，材料没有消耗。';
  const recipe=bot.recipesAll(rule.result.id,null,tableAvailable?table:null).find(candidate=>matchesTrial(candidate,grid));
  if(!recipe)return '这次组合目前没有成功，尚不能确认其原因。';
  const before=bot.inventory.items().filter(i=>i.type===rule.result.id).reduce((n,i)=>n+i.count,0);
  await operation.wait(()=>bot.craft(recipe,1,tableAvailable?table:null));
  operation.check();
  const after=bot.inventory.items().filter(i=>i.type===rule.result.id).reduce((n,i)=>n+i.count,0);
  if(after<before-grid.flat().filter(type=>type===rule.result.id).length+rule.result.count)throw new Error('没有确认实际产物，暂不记录为成功知识。');
  return operation.commit(()=>{
    const output=resident.data.items[rule.result.id],object=objectFor(resident,output);
    const normalized={grid:trimGrid(grid),result:{id:rule.result.id,count:rule.result.count},requiresTable:!!recipe.requiresTable};
    const previous=store.state.knowledge.find(k=>k.kind==='recipe'&&JSON.stringify(k.recipe)===JSON.stringify(normalized))||(knownMethod?.recipe.result.id===rule.result.id?knownMethod:null);
    const origins=(previous?.sources||[previous?.source]).filter(Boolean).filter(source=>source.eventId&&!source.alreadyKnown&&source.method!=='world-recipe-book');
    const worldOrigins=(previous?.sources||[previous?.source]).filter(s=>s?.method==='world-recipe-book'&&s.eventId);
    const learned=store.addRecipe(normalized,'verified',{method:'personal-experiment'});
    const recorded=event(resident,origins.length?'knowledge_applied':previous?.sources?.some(s=>s.method==='world-recipe-book')?'world_recipe_applied':previous?'known_method_used':'discovery',{knowledge:learned.id,resultType:output.id,count:rule.result.count,sourceEvents:[...origins,...worldOrigins].map(source=>source.eventId),operationId:operation.id});
    store.remember(previous?'use_outcome':'discovery',`实际组合成功，得到${rule.result.count}个${object.appearance}。`,{knowledge:learned.id,result:object.token,grid:tokenGrid,eventId:recorded?.id,sourceEvents:origins.map(s=>s.eventId)});
    return `组合成功，得到${rule.result.count}个${object.appearance}（${object.token}）；方法编号${learned.id}。`;
  });
}
async function craftByName(resident,action,operation){
  if(!sidEnabled(resident.config))throw new Error('当前模式需要通过个人试验或已知方法合成。');
  const {bot,store,data}=resident,name=String(action.item||'').trim();
  const item=data.itemsByName[name]||Object.values(data.items).find(i=>i.displayName?.toLowerCase()===name.toLowerCase());
  if(!item)throw new Error('没有这个物品名称，请使用观察到的英文物品名或标准显示名称。');
  const table=resident.visibleTable&&bot.blockAt(resident.visibleTable);
  const available=table?.name==='crafting_table'&&table.position.distanceTo(bot.entity.position)<=4&&bot.canSeeBlock(table)?table:null;
  const recipe=bot.recipesFor(item.id,null,1,available)[0];
  if(!recipe){
    const rules=bot.recipesAll(item.id,null,true).slice(0,3).map(r=>({
      requiresTable:!!r.requiresTable,grid:r.inShape?.map(row=>row.map(i=>{const id=typeof i==='object'?i?.id:i;return id===null||id===-1?null:data.items[id]?.name||null})),
      ingredients:r.ingredients?.map(i=>({item:data.items[typeof i==='object'?i.id:i]?.name,count:i.count||1})),resultCount:r.result.count}));
    return JSON.stringify({crafted:false,item:item.name,reason:'当前材料不足或缺少可接触工作台，请先准备材料或走近工作台。',knownRecipes:rules});
  }
  const total=()=>bot.inventory.items().filter(i=>i.type===item.id).reduce((sum,i)=>sum+i.count,0),before=total();
  await operation.wait(()=>bot.craft(recipe,1,available));operation.check();
  const delta=recipe.delta?.find(d=>d.id===item.id)?.count??recipe.result.count;
  if(total()<before+delta)throw new Error('没有确认实际合成产物，不能记为制作成功。');
  return operation.commit(()=>{
    let grid=recipe.inShape?trimGrid(recipe.inShape):[recipe.ingredients.map(i=>typeof i==='object'?i.id:i)];
    if(!recipe.inShape&&grid[0].length>2){const flat=grid[0],width=flat.length>4?3:2;grid=Array.from({length:Math.ceil(flat.length/width)},(_,y)=>Array.from({length:width},(_,x)=>flat[y*width+x]??null))}
    for(const id of [...grid.flat(),item.id].filter(id=>id!==null&&id!==-1))objectFor(resident,data.items[id]);
    const known=store.addRecipe({grid:trimGrid(grid),result:{id:item.id,count:recipe.result.count},requiresTable:!!recipe.requiresTable},'verified',{method:'applied-prior-survival-knowledge'});
    const recorded=event(resident,'known_method_used',{knowledge:known.id,resultType:item.id,count:recipe.result.count,source:'survival-prior',operationId:operation.id});
    store.remember('use_outcome',`实际合成${item.name}，确认本次产出${recipe.result.count}个。`,{knowledge:known.id,eventId:recorded?.id});
    return `合成成功：${item.name} × ${recipe.result.count}。方法${known.id}已亲自验证。`;
  });
}
async function gather(resident,action,operation){
  const {bot,store}=resident,initial=visibleTarget(resident,action.target,'block');
  const position=initial.position.clone(),type=initial.type;
  const counts=()=>{const result={};for(const item of bot.inventory.items())result[item.type]=(result[item.type]||0)+item.count;return result};
  const before=counts(),gained=()=>Object.entries(counts()).some(([id,n])=>n>(before[id]||0));
  const skill={id:randomUUID(),kind:'gather',phase:'approach',started:new Date().toISOString(),intentionId:store.state.cognition?.intention?.id,target:action.target};
  store.state.motorSkill=skill;store.save();
  const update=phase=>{operation.check();skill.phase=phase;store.save()};
  const refresh=()=>{
    operation.check();resident.lastObservation=observe(resident);
    const found=[...resident.targets].find(([,target])=>target.kind==='block'&&target.type===type&&target.position.equals(position));
    if(!found)throw new Error('采集目标现在被遮挡或已经变化，需要重新选择。');
    return found[0];
  };
  try{
    let token=action.target;
    for(let step=0;step<6&&position.distanceTo(bot.entity.position)>4.5;step++){
      const previous=bot.entity.position.clone();
      await executeAction(resident,{type:'approach',target:token},operation);
      if(previous.distanceTo(bot.entity.position)<.5)throw new Error('接近目标没有实际进展，需要改变路线。');
      token=refresh();
    }
    update('break');token=refresh();
    await executeAction(resident,{type:'break',target:token},operation);
    update('pickup');
    await operation.sleep(600);
    for(let attempt=0;attempt<3&&!gained();attempt++){
      resident.lastObservation=observe(resident);
      const candidate=[...resident.targets].filter(([,t])=>t.kind==='entity').map(([token,t])=>({token,entity:bot.entities[t.id]}))
        .filter(x=>x.entity?.name==='item'&&x.entity.position.distanceTo(position)<=4&&x.entity.position.distanceTo(bot.entity.position)<=6)
        .sort((a,b)=>a.entity.position.distanceTo(bot.entity.position)-b.entity.position.distanceTo(bot.entity.position))[0];
      if(!candidate){await operation.sleep(400);continue}
      await executeAction(resident,{type:'pickup',target:candidate.token},operation);await operation.sleep(250);
    }
    update(gained()?'confirmed':'broken-no-inventory-gain');
    return gained()?'完成接近、破坏与拾取，背包实际增加了物件；用途与配方仍需自己发现。':'表面确实被破坏，但没有确认背包增加物件；不能把采集记为获得资源。';
  }catch(error){if(!operation.signal?.aborted){skill.phase='failed';skill.error=error.message;store.save()}throw error}
  finally{if(operation.signal?.aborted)skill.phase='cancelled';skill.ended=new Date().toISOString();store.save()}
}
async function containerAction(resident,action,operation){
  const {bot}=resident,target=visibleTarget(resident,action.target,'block');
  if(target.position.distanceTo(bot.entity.position)>4)throw new Error('接触容器前需要先接近。');
  const window=await operation.wait(()=>bot.openContainer(bot.blockAt(target.position)));
  try{
    operation.check();
    if(action.type==='inspect_container'){
      const items=window.containerItems().map(item=>({object:objectFor(resident,item).token,appearance:appearance(item.name,true),count:item.count}));
      return JSON.stringify({seen_contents:items});
    }
    const object=resident.store.resolveObject(action.object);if(!object)throw new Error('你还没有接触这个物件。');
    const amount=count(action.count);
    await operation.wait(()=>action.type==='store_in'?window.deposit(object.type,null,amount):window.withdraw(object.type,null,amount));
    operation.check();event(resident,'container_transfer',{direction:action.type,itemType:object.type,count:amount,position:target.position,operationId:operation.id});
    return '容器与背包之间的这次转移已执行；物件的归属仍由居民自行理解。';
  }finally{closeWindow(bot,window)}
}
async function heatExperiment(resident,action,operation){
  const {bot,store}=resident,target=visibleTarget(resident,action.target,'block');
  if(target.position.distanceTo(bot.entity.position)>4)throw new Error('需要先接近这个表面。');
  const input=carried(resident,action.object),fuel=carried(resident,action.fuel);
  const furnace=await operation.wait(()=>bot.openFurnace(bot.blockAt(target.position)));
  try{
    if(furnace.inputItem()||furnace.outputItem())throw new Error('设备已有材料或产物，不能把它们误当作自己的试验结果。');
    await operation.wait(()=>furnace.putInput(input.type,null,1));
    await operation.wait(()=>furnace.putFuel(fuel.type,null,1));
    const deadline=Date.now()+13000;
    while(!furnace.outputItem()&&Date.now()<deadline)await operation.sleep(250);
    const output=furnace.outputItem();if(!output)throw new Error('没有在这次等待中观察到产物；已投入材料可能仍在设备中。');
    await operation.wait(()=>furnace.takeOutput());
    return operation.commit(()=>{
      const item=objectFor(resident,output);
      const key=`heat:${input.type}:${fuel.type}:${output.type}`;
      const fact=store.fact(key,`曾把${action.object}和${action.fuel}放入这个加热设备，实际取出了${item.token}。`,{input:action.object,fuel:action.fuel,output:item.token});
      const recorded=event(resident,'process_observed',{inputType:input.type,fuelType:fuel.type,resultType:output.type,operationId:operation.id});
      store.remember('discovery','一次加热试验实际取出了产物。',{knowledge:fact.id,result:item.token,eventId:recorded?.id});
      return `取出了${item.appearance}（${item.token}），实际过程已作为经验记下。`;
    });
  }finally{closeWindow(bot,furnace)}
}

export async function executeAction(resident,action,operation=immediateOperation) {
  const {bot,store,world}=resident;operation.check();
  if(!action||typeof action!=='object')throw new Error('动作格式无效。');
  switch(action.type){
    case 'craft':return craftByName(resident,action,operation);
    case 'go_landmark':{
      if(!sidEnabled(resident.config))throw new Error('当前模式没有预置公共地点。');
      const landmark=resident.world.community?.landmarks.find(p=>p.id===action.landmark);
      if(!landmark||landmark.dimension!==(bot.game?.dimension||'overworld'))throw new Error('没有当前维度中已提供的这个公共地点。');
      const p=bot.entity.position,dx=landmark.x-p.x,dz=landmark.z-p.z,distance=Math.hypot(dx,dz),step=Math.min(10,distance);
      if(distance<=3)return '已经接近公共集合点，观察附近同伴与设施后再决定行动。';
      await operation.wait(()=>bot.pathfinder.goto(new goals.GoalNearXZ(p.x+dx/distance*step,p.z+dz/distance*step,2)));return '朝已知集合点前进了一段，需重新观察后继续。';
    }
    case 'gather':return gather(resident,action,operation);
    case 'observe':return '你重新观察了周围。';
    case 'explore':{
      const frontier=chooseFrontier(resident);
      if(!frontier){explorationState(resident).nextAttemptAt=Date.now()+12000;store.save();throw new Error('当前没有看到安全可走的新落脚点，需要自行观察、处理障碍或选择方向。')}
      await operation.wait(()=>bot.pathfinder.goto(new goals.GoalNear(frontier.point.x,frontier.point.y,frontier.point.z,.75)));
      return '沿当时可见的地面移动了一段；现在需要重新看周围。';
    }
    case 'recall':{const query=String(action.query||'').slice(0,100);if(!query)throw new Error('请提供回忆关键词。');return JSON.stringify(store.recall(query))}
    case 'plan':{
      const status=action.status||'active';if(!['active','completed','abandoned'].includes(status))throw new Error('计划状态无效。');
      let plan=store.state.projects.find(p=>p.id===action.id);
      if(!plan){if(action.id)throw new Error('没有这个个人计划。');plan={id:randomUUID(),created:new Date().toISOString()};store.state.projects.push(plan)}
      Object.assign(plan,{text:String(action.text||plan.text||'').slice(0,700),status,updated:new Date().toISOString()});store.save();return '你自己提出的计划已保留，可自行完成、修改或放弃。';
    }
    case 'remember_place':{
      const p=bot.entity.position,point={id:randomUUID(),x:p.x,y:p.y,z:p.z,dimension:bot.game.dimension,time:Date.now()};
      store.state.trail.push(point);
      const place={id:randomUUID(),label:String(action.label||'记住的地点').slice(0,100),point:point.id,position:{x:p.x,y:p.y,z:p.z},dimension:bot.game.dimension,source:'personal-visit',verified:true};
      store.state.places[place.id]=place;store.remember('place_shared','你把当前亲自到过的地点记为：'+place.label,{place:place.id});return `地点编号${place.id}，没有获得其他地方的地图。`;
    }
    case 'go_place':{
      const place=store.state.places[action.place];if(!place||place.dimension!==bot.game.dimension)throw new Error('没有当前维度中可返回的个人地点。');
      const trail=store.state.trail.filter(p=>p.dimension===bot.game.dimension);
      const targetIndex=trail.findIndex(p=>p.id===place.point);if(targetIndex<0)throw new Error('到该地点的个人路线已不完整。');
      let nearest=-1,distance=Infinity;
      trail.forEach((p,i)=>{const d=bot.entity.position.distanceTo(new Vec3(p.x,p.y,p.z));if(d<distance){nearest=i;distance=d}});
      if(distance>4)throw new Error('目前离自己记录过的路线太远，需要先自行探索。');
      const route=nearest<=targetIndex?trail.slice(nearest,targetIndex+1):trail.slice(targetIndex,nearest+1).reverse();
      for(const p of route){operation.check();await operation.wait(()=>bot.pathfinder.goto(new goals.GoalNear(p.x,p.y,p.z,1.5)))}
      return '你沿自己曾走过的路线返回了记住的地点。';
    }
    case 'rest':await operation.sleep(1500);return '你停留了一会儿。';
    case 'move':{
      if(![-1,0,1].includes(action.dx)||![-1,0,1].includes(action.dz)||(!action.dx&&!action.dz))throw new Error('只能选择一个短距离方向。');
      const p=bot.entity.position.offset(action.dx*3,0,action.dz*3);
      await operation.wait(()=>bot.pathfinder.goto(new goals.GoalNearXZ(p.x,p.z,1)));return '你沿所选方向移动了一小段。';
    }
    case 'approach':case 'pickup':{
      const t=visibleTarget(resident,action.target,action.type==='pickup'?'entity':null);
      if(action.type==='pickup'&&bot.entities[t.id]?.name!=='item')throw new Error('这不是可拾取的掉落物。');
      const origin=bot.entity.position,distance=origin.distanceTo(t.position);
      if(distance>12){
        const horizontal=Math.hypot(t.position.x-origin.x,t.position.z-origin.z);
        if(horizontal<1)throw new Error('目标位于高处或低处，需要先自行寻找可行路线。');
        const step=Math.min(10,horizontal);
        await operation.wait(()=>bot.pathfinder.goto(new goals.GoalNearXZ(origin.x+(t.position.x-origin.x)/horizontal*step,origin.z+(t.position.z-origin.z)/horizontal*step,1)));
        return '你朝远处看见的目标走了一段；请重新观察，再决定是否继续接近。';
      }
      await operation.wait(()=>bot.pathfinder.goto(new goals.GoalNear(t.position.x,t.position.y,t.position.z,action.type==='pickup'?0.4:2)));return '你接近了观察到的目标。';
    }
    case 'break':{
      const t=visibleTarget(resident,action.target,'block'),block=bot.blockAt(t.position);
      if(t.position.distanceTo(bot.entity.position)>4.5||!block||block.type!==t.type||!bot.canDigBlock(block))throw new Error('现在够不到或无法破坏这个表面。');
      const tool=bot.heldItem?objectFor(resident,bot.heldItem).token:'hand';
      const material=store.surface(block.type,block.name).token;
      const started=Date.now();await operation.wait(()=>bot.dig(block));operation.check();
      const elapsed=Date.now()-started;
      operation.commit(()=>{
        const fact=store.fact(`dig:${material}:${tool}`,`拿着${tool}破坏${material}的一次观察耗时${elapsed}毫秒；这不是排除网络与环境影响后的固定效率。`,{tool,material,elapsedMs:elapsed});
        const recorded=event(resident,'tool_observation',{tool,material,elapsedMs:elapsed,knowledge:fact.id,operationId:operation.id});
        store.remember('use_outcome',fact.text,{knowledge:fact.id,eventId:recorded?.id});
      });return '表面被破坏了；耗时已成为你的个人经验，掉落物需继续观察。';
    }
    case 'equip':await operation.wait(()=>bot.equip(carried(resident,action.object),'hand'));return '你把物件拿在手里。';
    case 'eat':{
      const item=carried(resident,action.object),before={hunger:bot.food,life:bot.health};
      const source=store.state.resourceSources.find(l=>l.itemType===item.type&&l.remaining>0);
      await operation.wait(()=>bot.equip(item,'hand'));await operation.wait(()=>bot.consume());operation.check();
      return operation.commit(()=>{
        const hungerChange=bot.food-before.hunger,lifeChange=bot.health-before.life;
        if(source)source.remaining=Math.max(0,source.remaining-1);
        const recorded=event(resident,'food_observation',{itemType:item.type,hungerChange,lifeChange,sourceEvent:source?.eventId||null,operationId:operation.id});
        const text=`食用${action.object}后观察到饥饿值变化${hungerChange}、生命变化${lifeChange}；上限、自然恢复和环境也可能影响结果。`;
        store.fact(`food:${item.type}`,text,{hungerChange,lifeChange,sourceEvent:source?.eventId||null});
        store.remember('use_outcome',text,{eventId:recorded?.id,sourceEvent:source?.eventId||null});return text;
      });
    }
    case 'place':{
      const t=visibleTarget(resident,action.target,'block');if(t.position.distanceTo(bot.entity.position)>4)throw new Error('距离太远。');
      if(!Array.isArray(action.face)||action.face.length!==3||action.face.some(n=>![-1,0,1].includes(n))||action.face.reduce((sum,n)=>sum+Math.abs(n),0)!==1)throw new Error('放置方向无效。');
      await operation.wait(()=>bot.equip(carried(resident,action.object),'hand'));await operation.wait(()=>bot.placeBlock(bot.blockAt(t.position),new Vec3(...action.face)));return '你执行了放置，结果需要观察。';
    }
    case 'use_surface':{
      const t=visibleTarget(resident,action.target,'block');if(t.position.distanceTo(bot.entity.position)>4)throw new Error('需要先接近。');
      await operation.wait(()=>bot.activateBlock(bot.blockAt(t.position)));return '你用手中物件与表面交互，结果需要继续观察。';
    }
    case 'sleep':{
      const t=visibleTarget(resident,action.target,'block');if(t.position.distanceTo(bot.entity.position)>4)throw new Error('需要先接近。');
      await operation.wait(()=>bot.sleep(bot.blockAt(t.position)));return '你尝试在这个表面休息。';
    }
    case 'inspect_container':case 'store_in':case 'take_from':return containerAction(resident,action,operation);
    case 'heat_experiment':return heatExperiment(resident,action,operation);
    case 'experiment':return experiment(resident,action.grid,operation);
    case 'craft_known':{
      const k=store.state.knowledge.find(k=>k.id===action.knowledge&&k.kind==='recipe');if(!k)throw new Error('你的知识库没有这个方法。');
      const size=k.recipe.requiresTable?3:2,grid=Array.from({length:size},()=>Array(size).fill(null));
      if(k.worldChoices){
        const stock=new Map();for(const item of bot.inventory.items())stock.set(item.type,(stock.get(item.type)||0)+item.count);
        for(let i=0;i<k.worldChoices.length;i++){
          const choices=k.worldChoices[i],type=choices.includes(null)?null:choices.find(id=>(stock.get(id)||0)>0);
          if(type===undefined)throw new Error('配方书所示材料不足，请先自行寻找材料。');
          if(type!==null){stock.set(type,stock.get(type)-1);grid[Math.floor(i/k.worldWidth)][i%k.worldWidth]=store.state.objects[type]?.token}
        }
      }else k.recipe.grid.forEach((row,y)=>row.forEach((type,x)=>{if(type!==null)grid[y][x]=store.state.objects[type]?.token}));
      return experiment(resident,grid,operation,k);
    }
    case 'speak':return world.speak(resident,action.text,action.to);
    case 'relate':{
      if(!resident.knownPeers.has(action.to))throw new Error('你还没有遇到这个同类。');
      store.state.relationships[action.to]={stance:String(action.stance||'未定').slice(0,60),note:String(action.note||'').slice(0,300),evidence:store.state.importantEvents.filter(m=>m.from===action.to||m.to===action.to||(Array.isArray(m.to)&&m.to.includes(action.to))).slice(-10).map(m=>m.id),updated:new Date().toISOString()};
      store.save();return '你记下自己的判断，并保留相关个人事件，不会替对方形成相同看法。';
    }
    case 'teach':return world.teach(resident,action.to,action.knowledge,operation);
    case 'offer':return world.offer(resident,action.to,action.knowledge,action.want,count(action.count),action.description);
    case 'offer_items':return world.offerItems(resident,action.to,action.object,count(action.giveCount),action.want,count(action.count),action.description);
    case 'counter_offer':return world.counter(resident,action.offer,count(action.count),action.text);
    case 'reject_offer':return world.reject(resident,action.offer,action.reason);
    case 'accept_offer':return world.accept(resident,action.offer,operation);
    case 'fulfill_offer':return world.fulfill(resident,action.offer,operation);
    case 'propose_activity':return world.proposeActivity(resident,action.goal,action.peers);
    case 'respond_activity':return world.respondActivity(resident,action.activity,action.response,action.to);
    case 'promise':return world.promise(resident,action.to,action.text,action.dueSeconds);
    case 'assess_promise':return world.assessPromise(resident,action.promise,action.outcome,action.note);
    case 'give':{
      const recipient=world.nearby(resident,action.to),item=carried(resident,action.object);
      await operation.wait(()=>world.deliver(resident,recipient,item.type,count(action.count),operation,{method:'gift'}));operation.check();return '对方已实际收取物品；双方后续如何回应由自己决定。';
    }
    case 'attack':{
      const t=visibleTarget(resident,action.target,'entity');if(t.position.distanceTo(bot.entity.position)>3)throw new Error('攻击目标太远。');
      bot.attack(bot.entities[t.id]);return '你攻击了一次可见实体，结果需继续观察。';
    }
    case 'remember':store.remember('interpretation',String(action.text||'').slice(0,700));return '想法记为个人解释，不是验证知识。';
    default:throw new Error('没有这种动作；你只能操作自己感知到的世界。');
  }
}
