import { randomUUID } from 'node:crypto';
import {sidEnabled,communityContext} from './sid-mode.js';
import {surfaceCandidates,selectSurfaces} from './vision.js';

export function appearance(name, item = false) {
  if (/lava/.test(name)) return '发光的流动液体';
  if (/water/.test(name)) return '流动的水';
  if (name==='grass_block') return '覆盖绿色植被的土质地面';
  if (/snow/.test(name)) return '白色覆盖层';
  if (/leaves|sapling|grass|flower|fern/.test(name)) return '植物状事物';
  if (/pickaxe/.test(name)) return '横向尖头的工具形物件';
  if (/(^|_)axe/.test(name)) return '单侧宽刃的工具形物件';
  if (/shovel/.test(name)) return '扁铲头的工具形物件';
  if (/sword/.test(name)) return '细长刃的工具形物件';
  if (/hoe/.test(name)) return '弯头的工具形物件';
  if (/apple/.test(name)) return '圆形红色物件';
  if (/beef|porkchop|mutton|rabbit|chicken/.test(name)) return /cooked/.test(name)?'棕褐色块状物件':'红色或浅色的柔软块状物件';
  if (/bread/.test(name)) return '棕色长条状物件';
  if (/carrot/.test(name)) return '橙色细长物件';
  if (/potato/.test(name)) return '棕色圆块状物件';
  if (/planks/.test(name)) return '平整的木质片';
  if (/stick/.test(name)) return '细长木质条';
  if (/log/.test(name)) return '带树皮纹理的木质段';
  if (/log|wood|planks|stick/.test(name)) return '木质事物';
  if (/stone|ore|deepslate|granite|diorite|andesite/.test(name)) return '岩石状事物';
  if (/dirt|sand|gravel|mud/.test(name)) return '松散的地面材料';
  if (/crafting_table/.test(name)) return '带格子的工作表面';
  return item ? '尚不认识的物件' : '尚不认识的表面';
}

export function seesPoint(bot, point) {
  if (!bot.entity?.position) return false;
  const eye = bot.entity.position.offset(0, 1.62, 0);
  const target = point.offset(0, 0.5, 0);
  const direction = target.minus(eye);
  const distance = direction.norm();
  if (distance < 0.01) return true;
  const hit = bot.world.raycast(eye, direction.scaled(1 / distance), distance);
  return !hit || hit.intersect.distanceTo(eye) >= distance - 0.8;
}

export function observe(resident) {
  const { bot, store, config } = resident;
  if (!bot.entity || !bot.inventory) return { connected: false };
  const origin = bot.entity.position;
  const itemViews = bot.inventory.items().map(item => {
    const object = store.object(item.type, item.name, appearance(item.name, true));
    return { object: object.token, appearance: object.appearance,...(sidEnabled(config)?{name:item.name,displayName:item.displayName||item.name}:{}), count: item.count,
      equipped: bot.heldItem?.slot === item.slot };
  });
  const targets = new Map();
  const describePosition = position => ({
    dx: Math.round((position.x - origin.x) * 10) / 10,
    dy: Math.round((position.y - origin.y) * 10) / 10,
    dz: Math.round((position.z - origin.z) * 10) / 10,
  });
  const visibleBlocks = surfaceCandidates(bot,config.perceptionRadius??48).flatMap(position => {
      const block = bot.blockAt(position);
      if (!block || !bot.canSeeBlock(block)) return [];
      resident.targetHandles ||= new Map();
      const handleKey=`${position.x},${position.y},${position.z}:${block.type}`;
      let token=resident.targetHandles.get(handleKey);
      if(!token){token='v_'+randomUUID().slice(0,8);resident.targetHandles.set(handleKey,token)}
      if(resident.targetHandles.size>4096)resident.targetHandles.delete(resident.targetHandles.keys().next().value);
      targets.set(token, { kind: 'block', position: position.clone(), type: block.type });
      return [{ target: token, material: store.surface(block.type,block.name).token, appearance: appearance(block.name),...(sidEnabled(config)?{name:block.name,displayName:block.displayName||block.name}:{}), ...describePosition(position), distance:Math.round(origin.distanceTo(position)*10)/10,detail:origin.distanceTo(position)<=8?'near':'distant', reachable: origin.distanceTo(position) <= 4.5 }];
    });
  const blocks = selectSurfaces(visibleBlocks,targets);
  const presented = new Set(blocks.map(view => view.target));
  for (const [token, target] of targets) if (target.kind === 'block' && !presented.has(token)) targets.delete(token);
  const entities = Object.values(bot.entities).filter(entity => entity !== bot.entity && entity.position.distanceTo(origin) <= (config.perceptionRadius??48) && seesPoint(bot, entity.position)).sort((a,b)=>a.position.distanceTo(origin)-b.position.distanceTo(origin)).slice(0, 24).map(entity => {
    const token = 'e_' + entity.id;
    targets.set(token, { kind: 'entity', id: entity.id });
    const managed=!!entity.username&&resident.world.residents?.has(entity.username);
    return { target:token,peer:managed?entity.username:null,canConverse:managed&&entity.position.distanceTo(origin)<=(config.interactionRadius??4),distance:Math.round(entity.position.distanceTo(origin)*10)/10,...(sidEnabled(config)?{name:entity.name||'player'}:{}),appearance:entity.type==='player'?(managed?'同类':'世界中的观察者'):entity.name==='item'?'掉落物':'活动的生命',...describePosition(entity.position) };
  });
  resident.targets = targets;
  const table = blocks.map(view => targets.get(view.target)).find(target => bot.blockAt(target.position)?.name === 'crafting_table' && target.position.distanceTo(origin) < config.interactionRadius);
  resident.visibleTable = table?.position || null;
  return {
    observedAt:new Date().toISOString(),connected: true, life: bot.health, hunger: bot.food, breath: bot.oxygenLevel, underwater: !!bot.entity.isInWater,
    hurt: bot.health < 10, hungry: bot.food < 14,
    daytime: bot.time?.timeOfDay, raining: !!bot.isRaining,
    vision:{radius:config.perceptionRadius??48,nearDetailRadius:8,mode:'panoramic-line-of-sight',note:'远处是当前可见的表面和轮廓，需接近才能采集或交谈；遮挡与未加载区域不可见。'},
    community:communityContext(config,resident.world),
    inventory: itemViews, visible_surfaces: blocks, visible_life_and_objects: entities,
    combination_surface: table ? '附近有可接触的3×3组合表面' : '手上可尝试2×2组合',
    activities:Object.values(store.state.activities||{}).slice(-20),
    offers: resident.world.offersFor(resident),
    promises: resident.world.promisesFor?.(resident)||[],
    exchange_policy: resident.world.config?.exchangePolicy||'protected',
  };
}
