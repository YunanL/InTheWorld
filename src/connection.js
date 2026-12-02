export function stopPhysicalNow(bot){
 const attempt=fn=>{try{const result=fn();result?.catch?.(()=>{})}catch{}};
 // setGoal(null) emits goal_updated immediately, rejecting an active goto promise.
 attempt(()=>bot?.pathfinder?.stop());
 attempt(()=>bot?.pathfinder?.setGoal(null));
 attempt(()=>bot?.stopDigging?.());
 attempt(()=>bot?.clearControlStates?.());
 attempt(()=>{if(bot?.currentWindow)bot.closeWindow(bot.currentWindow)});
}
export function fatalDisconnect(reason){return /banned|whitelist|not.?allowed|outdated|incompatible|invalid.?session|authentication|duplicate.?login|already.?connected|invalid.?username/i.test(String(reason))}
export function reconnectDelay(attempt,config={},random=Math.random){
 return Math.min(config.maxDelayMs??30000,(config.initialDelayMs??2000)*2**Math.max(0,attempt-1))+Math.round(random()*500);
}
