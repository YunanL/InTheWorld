// Newer minecraft-protocol versions decode velocity as {velocity:{x,y,z}},
// whereas Mineflayer 4.33 expects velocityX/Y/Z. Preserve genuine knockback.
export function normalizeVelocityPacket(packet) {
  if(!packet||typeof packet!=='object')return false;
  if ([packet.velocityX,packet.velocityY,packet.velocityZ].every(Number.isFinite)) return true;
  if (packet.velocity && [packet.velocity.x,packet.velocity.y,packet.velocity.z].every(Number.isFinite)) {
    packet.velocityX=packet.velocity.x;packet.velocityY=packet.velocity.y;packet.velocityZ=packet.velocity.z;
    return true;
  }
  return false;
}

export function installProtocolCompatibility(bot,onFault=()=>{}) {
  const client=bot._client,emit=client.emit.bind(client),write=client.write.bind(client);
  let lastPosition=null,lastYaw=0,lastPitch=0,lastFault=0;
  const fault=(kind,details)=>{if(Date.now()-lastFault>1000){lastFault=Date.now();onFault(kind,details)}};
  client.emit=function(name,...args){
    if(name==='entity_velocity'&&!normalizeVelocityPacket(args[0])) {
      fault('invalid-velocity',{entityId:args[0]?.entityId});return false;
    }
    return emit(name,...args);
  };
  client.write=function(name,data,...rest){
    const fields=name==='position'?['x','y','z']:name==='position_look'?['x','y','z','yaw','pitch']:name==='look'?['yaw','pitch']:null;
    if(fields) {
      if(!fields.every(key=>Number.isFinite(data?.[key]))) {
        fault('invalid-motion',{packet:name,fields:fields.filter(key=>!Number.isFinite(data?.[key]))});
        bot.clearControlStates?.();
        if(bot.entity) {
          if(![bot.entity.position.x,bot.entity.position.y,bot.entity.position.z].every(Number.isFinite)&&lastPosition)bot.entity.position.set(...lastPosition);
          bot.entity.velocity?.set(0,0,0);bot.entity.yaw=lastYaw;bot.entity.pitch=lastPitch;
          if(!Number.isFinite(bot.entity.eyeHeight))bot.entity.eyeHeight=1.62;
          Promise.resolve(bot.look?.(lastYaw,lastPitch,true)).catch(()=>{});
        }
        return;
      }
      if('x' in data)lastPosition=[data.x,data.y,data.z];
      if('yaw' in data&&Number.isFinite(bot.entity?.yaw)&&Number.isFinite(bot.entity?.pitch)){lastYaw=bot.entity.yaw;lastPitch=bot.entity.pitch}
    }
    return write(name,data,...rest);
  };
}
