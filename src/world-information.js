import {trimGrid} from './recipes.js';
import {appearance} from './perception.js';

// Decode only displays actually delivered to this player's recipe book. Never scan the recipe registry.
function options(slot, resident) {
  if(!slot||slot.type==='empty')return [null];
  if(slot.type==='item')return [slot.data];
  if(slot.type==='item_stack')return slot.data?.itemCount>0?[slot.data.itemId]:[];
  if(slot.type==='with_remainder')return options(slot.data.input,resident);
  if(slot.type==='composite')return [...new Set(slot.data.flatMap(s=>options(s,resident)))];
  return []; // Unresolved tags and special displays remain informational, never guessed.
}
function object(resident,id){
  const item=resident.bot.registry?.items[id]||resident.data?.items[id];
  if(!item)return null;
  const entry=resident.store.object(id,item.name,appearance(item.name,true));
  entry.worldLabel=item.displayName||item.name;return entry;
}
export function receiveBroadcast(resident,username,message){
  const allowed=resident.config.observerBroadcast?.players||['newphillip'];
  if(resident.config.observerBroadcast?.enabled===false||!allowed.some(n=>n.toLowerCase()===username.toLowerCase()))return false;
  const text=String(message).slice(0,2000);
  const event=resident.world.event?.('god_broadcast',[resident.name],{by:username,recipient:resident.name,text});
  const memory=resident.store.remember('god_broadcast',text,{from:username,source:'observer-broadcast',eventId:event?.id});
  resident.store.state.knowledge.push({id:memory.id,kind:'instruction',status:'heard',text,source:{method:'observer-broadcast',speaker:username,eventId:event?.id},time:memory.time});
  resident.store.save();resident.informationRevision=(resident.informationRevision||0)+1;resident.pendingInformation=true;resident.wake('收到上帝广播');return true;
}
export function receiveRecipeBook(resident,packet){
  let changed=false;
  for(const entry of packet.entries||[]){
    const display=entry.recipe?.display;if(!display)continue;
    const key=JSON.stringify(display);
    resident.store.state.worldRecipeDisplays ||= [];
    if(resident.store.state.worldRecipeDisplays.some(r=>r.key===key))continue;
    const event=resident.world.event?.('recipe_unlocked',[resident.name],{by:resident.name,displayId:entry.recipe.displayId,displayType:display.type});
    const data=display.data,inputs=data.ingredients||[data.ingredient,data.template,data.base,data.addition].filter(Boolean);
    const choices=inputs.map(slot=>options(slot,resident));
    const results=options(data.result,resident).filter(Number.isInteger);
    for(const id of [...choices.flat(),...results].filter(Number.isInteger))object(resident,id);
    const names=ids=>ids.map(id=>id===null?'空格':((o)=>o?`${o.worldLabel}（${o.appearance}，${o.token}）`:'未知物件')(object(resident,id))).join(' 或 ');
    const source={method:'world-recipe-book',eventId:event?.id,displayId:entry.recipe.displayId};
    const text=`世界配方书解锁：${display.type}；材料：${choices.map(c=>c.length?names(c):'当前接口尚未解析的材料显示').join('，')}；产物：${names(results)}。这只是世界显示的方法，尚未亲手验证。`;
    const memory=resident.store.remember('recipe_unlocked',text,{source,eventId:event?.id});
    resident.store.state.worldRecipeDisplays.push({key,display:structuredClone(display),time:memory.time});
    // Keep alternative ingredients, rather than silently choosing an unavailable wood type.
    const craftable=['crafting_shaped','crafting_shapeless'].includes(display.type);
    if(craftable&&choices.every(c=>c.length)&&results.length===1){
      const width=display.type==='crafting_shaped'?data.width:choices.length<=4?2:3;
      const height=display.type==='crafting_shaped'?data.height:Math.ceil(choices.length/width);
      if(width>=1&&width<=3&&height>=1&&height<=3){
        const stock=new Map(resident.bot.inventory.items().map(i=>[i.type,i.count]));
        const chosen=choices.map(c=>c.find(id=>stock.get(id)>0)??c[0]);
        const grid=Array.from({length:height},(_,y)=>Array.from({length:width},(_,x)=>chosen[y*width+x]??null));
        const recipe={grid:trimGrid(grid),result:{id:results[0],count:data.result.type==='item_stack'?data.result.data.itemCount:1},requiresTable:width>2||height>2};
        const knowledge=resident.store.addRecipe(recipe,'unlocked',source);
        knowledge.worldChoices=choices;knowledge.worldWidth=width;knowledge.worldHeight=height;knowledge.text=text;
      }
    }else{
      resident.store.state.knowledge.push({id:memory.id,kind:'world_recipe_hint',status:'unlocked',text,source});
    }
    changed=true;
  }
  if(changed){resident.store.save();resident.informationRevision=(resident.informationRevision||0)+1;resident.pendingInformation=true;resident.wake('世界提示有配方解锁')}
}
