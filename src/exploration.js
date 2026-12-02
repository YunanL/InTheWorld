import { Vec3 } from 'vec3';

export function explorationState(resident) {
  const state=resident.store.state;
  state.exploration ||= {bootstrapMoves:0,stationaryActions:0,lastMovedAt:Date.now(),distance:0};
  return state.exploration;
}
export function noteMovement(resident,before,after,action) {
  const state=explorationState(resident);
  if(!before||!after)return;
  const distance=Math.hypot(after.x-before.x,after.y-before.y,after.z-before.z);
  if(!Number.isFinite(distance))return;
  if(distance>=0.8){state.lastMovedAt=Date.now();state.stationaryActions=0;state.distance+=distance;if(action==='explore')state.bootstrapMoves++}
  else state.stationaryActions++;
  resident.store.save();
}
export function shouldExplore(resident) {
  if(resident.pendingInformation)return false;
  if(resident.config.cognition?.enabled!==false&&(resident.store.state.cognition?.intention?.status==='active'||resident.store.state.importantEvents?.some(m=>m.kind==='heard'&&m.conversationId&&Date.now()-Date.parse(m.time)<30000)))return false;
  const config=resident.config.exploration;
  if(!config?.enabled||!resident.bot?.entity||resident.bot.health<10||resident.bot.food<8)return false;
  if(resident.store.state.pendingDeaths.length)return false;
  if(resident.world.offersFor(resident).some(o=>['paying','fulfilling','awaiting-voluntary-fulfillment'].includes(o.status)))return false;
  const recentSpeech=resident.store.state.memories.some(m=>m.kind==='heard'&&Date.now()-Date.parse(m.time)<8000);
  if(recentSpeech)return false;
  const state=explorationState(resident);
  if(state.nextAttemptAt>Date.now())return false;
  return state.bootstrapMoves<(config.initialMoves??6)||
    (state.stationaryActions>=(config.stationaryActions??3)&&Date.now()-state.lastMovedAt>=(config.idleMs??20000));
}
function clearSpace(block) {
  return block&&block.boundingBox==='empty'&&!['water','lava','fire','soul_fire','powder_snow'].includes(block.name);
}
// Choose only a currently visible, walkable surface; do not search hidden terrain.
export function chooseFrontier(resident) {
  const {bot,targets}=resident,origin=bot.entity.position;
  const visited=new Map();
  for(const point of resident.store.state.trail||[]){const key=`${Math.floor(point.x/3)},${Math.floor(point.z/3)}`;visited.set(key,(visited.get(key)||0)+1)}
  const candidates=[];
  for(const [token,target] of targets){
    if(target.kind!=='block')continue;
    const floor=bot.blockAt(target.position);
    if(!floor||floor.boundingBox!=='block'||['magma_block','cactus','campfire','soul_campfire'].includes(floor.name))continue;
    const top=floor.position.y+Math.max(...(floor.shapes?.map(s=>s[4])||[1]));
    if(!Number.isFinite(top))continue;
    const point=new Vec3(floor.position.x+.5,top,floor.position.z+.5);
    const distance=Math.hypot(point.x-origin.x,point.z-origin.z),height=point.y-origin.y;
    if(distance<2.5||distance>6||height>1.25||height< -2)continue;
    const feet=point.floored(),head=feet.offset(0,1,0);
    if(!clearSpace(bot.blockAt(feet))||!clearSpace(bot.blockAt(head)))continue;
    const key=`${Math.floor(point.x/3)},${Math.floor(point.z/3)}`;
    const last=resident.store.state.trail.at(-2);
    const away=last?Math.hypot(point.x-last.x,point.z-last.z):distance;
    candidates.push({token,point,score:8/(1+(visited.get(key)||0))+Math.min(away,8)*.3+Math.random()*.5});
  }
  return candidates.sort((a,b)=>b.score-a.score)[0]||null;
}
