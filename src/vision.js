import {Vec3} from 'vec3';

// Scan nearby loaded blocks for detail, then cast a bounded panoramic set of rays.
// Every distant candidate is a first surface hit; no search of buried resource IDs.
export function surfaceCandidates(bot,radius) {
  const origin=bot.entity.position,points=new Map();
  const add=position=>{
    if(!position||position.distanceTo(origin)>radius)return;
    points.set(`${position.x},${position.y},${position.z}`,position);
  };
  for(const position of bot.findBlocks({matching:block=>!['air','cave_air','void_air'].includes(block.name),maxDistance:Math.min(radius,8),count:256}))add(position);
  if(radius>8&&bot.world?.raycast){
    const eye=origin.offset(0,bot.entity.eyeHeight??1.62,0);
    for(let yaw=0;yaw<72;yaw++)for(const pitch of [-.65,-.3,-.12,-.035,0,.15,.4]){
      const angle=yaw*Math.PI*2/72;
      const direction=new Vec3(Math.cos(angle)*Math.cos(pitch),Math.sin(pitch),Math.sin(angle)*Math.cos(pitch));
      const hit=bot.world.raycast(eye,direction,radius);
      if(hit?.position)add(hit.position);
    }
  }
  return [...points.values()].sort((a,b)=>a.distanceTo(origin)-b.distanceTo(origin));
}

// Preserve near detail plus far material/direction/distance diversity within a fixed prompt size.
export function selectSurfaces(views,targets) {
  const near=views.filter(v=>v.distance<=8),far=views.filter(v=>v.distance>8);
  function diverse(pool,limit){
    const selected=[],seen=new Set(),types=new Set(),regions=new Set();
    const take=view=>{if(selected.length>=limit||seen.has(view.target))return;selected.push(view);seen.add(view.target)};
    for(const view of pool){const type=targets.get(view.target).type;if(!types.has(type)){take(view);types.add(type)}}
    for(const view of pool){
      const key=`${targets.get(view.target).type}:${Math.round(Math.atan2(view.dz,view.dx)/(Math.PI/4))}:${Math.floor(view.distance/16)}`;
      if(!regions.has(key)){take(view);regions.add(key)}
    }
    for(const view of pool)take(view);
    return selected;
  }
  const chosen=[...diverse(near,28),...diverse(far,36)];
  // Reuse unused far capacity indoors, without letting near ground crowd out far sightings outdoors.
  const included=new Set(chosen.map(v=>v.target));
  for(const view of views){if(chosen.length>=64)break;if(!included.has(view.target)){chosen.push(view);included.add(view.target)}}
  return chosen;
}
