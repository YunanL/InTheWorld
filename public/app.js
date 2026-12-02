const $=id=>document.getElementById(id);
let selected='ITW01', data=null, filter='all', settings=null, socialFilter='social';
const labels={connection:'连接与重连',activity:'共同活动',intention:'持续意图',daily_reflection:'日常反思',module_error:'后台模块暂缓',dialogue_deferred:'对话待重新确认',god_broadcast:'上帝广播',recipe_unlocked:'世界配方解锁',born_or_returned:'醒来',exploration_policy:'探索设置引导',encounter:'相遇',observation:'观察',hurt:'受伤',death:'死亡',reflection:'反思',decision:'决定',action_result:'行动结果',action_failed:'尝试失败',discovery:'发现',heard:'听到',said:'说出',interpretation:'个人想法',learned_claim:'获知说法',shared_knowledge:'分享知识',offer_received:'收到条件',offer_made:'提出条件',trade_started:'开始交换',trade_completed:'交换完成',trade_unconfirmed:'交换未确认',received:'收到物品',delivery:'实物交付',promise:'承诺',promise_assessed:'承诺判断',use_outcome:'实际用途观察',place_shared:'记住地点'};
const actionNames={craft:'按生存常识合成',go_landmark:'返回公共集合点',propose_activity:'提议共同活动',respond_activity:'回应共同活动',gather:'接近、采集与拾取',observe:'观察',explore:'探索新落脚点',move:'移动',approach:'接近',break:'破坏',pickup:'拾取',equip:'拿取',eat:'尝试食用',place:'放置',experiment:'组合实验',craft_known:'尝试已知方法',speak:'对话',relate:'形成看法',teach:'传授',offer:'提出交换',accept_offer:'接受交换',give:'赠与',attack:'攻击',remember:'记住想法',rest:'停留',plan:'自己制定计划',remember_place:'记住地点',go_place:'沿个人路线返回',offer_items:'物物交换',counter_offer:'还价',reject_offer:'拒绝报价',fulfill_offer:'自行履约',promise:'作出承诺',assess_promise:'判断承诺',inspect_container:'观察容器',store_in:'存入',take_from:'取出',heat_experiment:'加热试验',use_surface:'接触表面',sleep:'尝试睡眠'};
const names={oak_log:'橡木原木',oak_planks:'橡木板',spruce_log:'云杉原木',spruce_planks:'云杉木板',birch_log:'白桦原木',birch_planks:'白桦木板',stick:'木棍',crafting_table:'工作台',wooden_pickaxe:'木镐',stone_pickaxe:'石镐',iron_pickaxe:'铁镐',wooden_axe:'木斧',stone_axe:'石斧',iron_axe:'铁斧',cobblestone:'圆石',stone:'石头',dirt:'泥土',coal:'煤',charcoal:'木炭',iron_ingot:'铁锭',diamond:'钻石',torch:'火把',furnace:'熔炉',apple:'苹果',wheat:'小麦',bread:'面包',beef:'生牛肉',cooked_beef:'牛排'};
function node(tag,text,className){const element=document.createElement(tag);if(text!==undefined)element.textContent=text;if(className)element.className=className;return element}
function empty(text){return node('p',text,'empty-state')}
function time(value){return new Date(value).toLocaleTimeString('zh-CN',{hour12:false})}
function objectName(state,type){const object=state.objects[type];return object?(names[object.actualName]||object.actualName.replaceAll('_',' ')):'未知物件'}
function notice(text,error=false){$('notice').textContent=text;$('notice').classList.toggle('error',error)}
function render(){
  if(!data)return;
  $('community-goal').textContent=data.experiment?.mode==='sid'?'共同目标：'+data.experiment.communityGoal+' · 历史数据库持续保留。':'';
  const ready=data.residents.filter(r=>r.ready).length;
  $('connection').textContent=ready?`${ready} 位居民在世界中`:'观察室已连接 · 居民尚未进入';
  $('budget').textContent=`并行在途 ${data.budget.inFlight||0} · 本次总调用 ${data.budget.used} / ${data.budget.limit}`;
  $('population-count').textContent=`${ready} / ${data.residents.length} 在线`;
  $('updated').textContent='最近同步 '+time(data.time);
  $('residents').replaceChildren(...data.residents.map(resident=>{
    const button=node('button',undefined,'resident-button'+(resident.name===selected?' active':''));button.type='button';button.setAttribute('aria-pressed',String(resident.name===selected));
    button.append(node('strong',resident.name),node('span',resident.state.knowledge.filter(k=>k.status==='verified').length+' 项发现','count'),node('small',resident.paused&&resident.ready?'已暂停决策':resident.api?.inFlight?'API独立请求中':resident.status));
    button.addEventListener('click',()=>{selected=resident.name;render()});return button;
  }));
  const resident=data.residents.find(r=>r.name===selected)||data.residents[0];if(!resident)return;
  const state=resident.state,obs=resident.observation;
  $('resident-name').textContent=resident.name;
  $('resident-status').textContent=resident.paused&&resident.ready?'已暂停决策':resident.status;
  $('thought').textContent=resident.thought||'还没有发生第一次思考。';
  $('action').textContent=resident.action?`最近选择：${actionNames[resident.action.type]||resident.action.type}`:'';
  $('api-runtime').textContent=`${resident.api?.inFlight?'并行请求 '+resident.api.inFlightCount+' 个':'API空闲'} · 本居民调用 ${resident.api?.calls||0} / ${resident.api?.limit||'—'}${resident.api?.lastLatencyMs!==null&&resident.api?.lastLatencyMs!==undefined?' · 最近耗时 '+(resident.api.lastLatencyMs/1000).toFixed(1)+'秒':''}`;
  if(resident.modules)$('api-runtime').textContent+=' · '+Object.entries(resident.modules).map(([key,busy])=>({controller:'认知',reflection:'反思',dialogue:'对话',motor:'行动'})[key]+(busy?'运行':'空闲')).join(' / ');
  $('vitals').replaceChildren(...[['生命',resident.vitals?.life??obs?.life??'—','/ 20'],['饥饿',resident.vitals?.hunger??obs?.hunger??'—','/ 20'],['死亡',state.deaths,'次'],['验证发现',state.knowledge.filter(k=>k.status==='verified').length,'项']].map(([title,value,unit])=>{
    const item=node('div',undefined,'vital');item.append(node('span',title));const v=node('strong',String(value));v.append(node('small',unit));item.append(v);return item;
  }));
  const social=['activity','heard','said','learned_claim','shared_knowledge','offer_received','offer_made','trade_started','trade_completed','trade_unconfirmed','received','delivery','promise','promise_assessed'];
  const matches=memory=>filter==='all'||(filter==='social'&&social.includes(memory.kind))||(filter==='discovery'&&['god_broadcast','recipe_unlocked','discovery','action_failed','interpretation','use_outcome'].includes(memory.kind))||(filter==='reflection'&&['death','reflection','daily_reflection'].includes(memory.kind));
  const memories=state.memories.filter(matches).slice(-100).reverse();
  const scroll=$('memories').scrollTop;
  const openMemories=new Set([...$('memories').querySelectorAll('article')].filter(entry=>entry.querySelector('details')?.open).map(entry=>entry.dataset.id));
  $('memories').replaceChildren(...(memories.length?memories.map(memory=>{
    const entry=node('article',undefined,'memory '+memory.kind);entry.dataset.id=memory.id;const meta=node('div',undefined,'memory-meta');meta.append(node('time',time(memory.time)),node('span',labels[memory.kind]||memory.kind));
    if(memory.from)meta.append(node('span','来自 '+memory.from));if(memory.private)meta.append(node('span','私下交流'));
    entry.append(meta,node('p',memory.text));
    if(memory.action||memory.grid){const detail=node('details');detail.open=openMemories.has(memory.id);detail.append(node('summary','查看这次尝试'),node('pre',JSON.stringify(memory.action||memory.grid,null,2)));entry.append(detail)}
    return entry;
  }):[empty('个人经历还是空白。进入世界后，这里会留下观察、选择与结果。')]));
  $('memories').scrollTop=scroll;
  renderKnowledge(state,obs);renderRelations(state);renderSenses(resident);renderPlans(state);renderSociety();
  if(resident.error)notice(`${resident.name}：${resident.error}`,true);
}
function renderKnowledge(state,observation){
  const knowledge=state.knowledge;
  $('knowledge').replaceChildren(node('p','这里显示的是观察者视图。仅观察者查看不会传给居民；世界配方书实际显示的物品名会传给收到提示的居民。','empty-state'),...knowledge.map(k=>{
    const item=node('article',undefined,'knowledge-entry');
    const status={heard:'上帝提供 · 尚未验证',unlocked:'世界配方书 · 尚未验证',manual:'出生说明书',verified:'亲自验证',communicated:'他人传授 · 尚未验证',observed:'个人观察 · 保留测量证据'}[k.status]||k.status;
    item.append(node('span',status,'provenance '+k.status));
    if(k.kind!=='recipe'){item.append(node('p',k.text));if(k.samples?.length)item.append(node('p',`${k.samples.length}次保存的观察；并非固定的世界规律。`));return item}
    item.append(node('h3',objectName(state,k.recipe.result.id)+' × '+k.recipe.result.count));
    const grid=node('div',undefined,'craft-grid'+(k.recipe.requiresTable?'':' two'));const size=k.recipe.requiresTable?3:2;
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){const type=k.recipe.grid[y]?.[x]??null;grid.append(node('span',type===null?'':objectName(state,type),'slot'+(type===null?' empty':'')))}
    item.append(grid,node('p',k.status==='verified'?'来源：实际制作成功':`来源：${k.source?.method==='world-recipe-book'?'本居民收到的世界配方解锁提示':k.source?.speaker||'另一位居民'}；尚待实际制作验证`));
    const teachers=[...new Set((k.sources||[]).filter(source=>source.speaker).map(source=>source.speaker))];if(teachers.length)item.append(node('p','曾由 '+teachers.join('、')+' 传授；后续验证仍属于本人。'));
    return item;
  }));
  if(observation?.community){const prior=node('article',undefined,'knowledge-entry');prior.append(node('h3','实验提供的生存常识'),node('p','这是模式设定，不是居民亲自发现的经历。'));for(const text of observation.community.startingKnowledge)prior.append(node('p',text));$('knowledge').prepend(prior)}
  const objects=Object.values(state.objects);
  if(objects.length){$('knowledge').append(node('h3','接触或听说过的物件','panel-title'));const catalog=node('div',undefined,'catalog');for(const object of objects)catalog.append(node('div',`${objectName(state,object.type)} · ${object.appearance}`));$('knowledge').append(catalog)}
}
function renderRelations(state){
 const entries=Object.entries(state.relationships),archive=[...(state.importantEvents||[]),...state.memories];
 $('relations').replaceChildren(...(entries.length?entries.map(([name,value])=>{
  const item=node('article',undefined,'relation');item.append(node('h3',name+' · '+value.stance),node('p',value.note),node('p','这是该居民的个人判断，不代表对方的态度。'));
  const evidence=(value.evidence||[]).map(id=>archive.find(m=>m.id===id)).filter(Boolean).slice(-5);
  for(const memory of evidence)item.append(node('p',time(memory.time)+' · '+memory.text,'relation-evidence'));
  return item;
 }):[empty('还没有形成关系判断。见面不会自动成为朋友。')]));
 for(const peer of Object.values(state.cognition?.peerModels||{}))if(!state.relationships[peer.peer])$('relations').append(node('p',`${peer.peer}：有 ${peer.evidence.length} 条个人交往证据，尚未形成判断。`));
}
function renderSenses(resident){
  const obs=resident.observation;
  if(!obs){$('senses').replaceChildren(empty('还没有观察。居民进入世界后，能感知视线内近处和远处的事物。'));return}
  const panel=node('div',undefined,'sense-list');panel.append(node('p',`视野 ${obs.vision?.radius??7} 格 · 近处细节 ${obs.vision?.nearDetailRadius??7} 格 · 远处需走近操作`));panel.append(node('h3','目前携带','panel-title'));
  for(const item of obs.inventory)panel.append(node('div',`${item.displayName||item.appearance} × ${item.count}${item.equipped?' · 手中':''}`));
  if(!obs.inventory.length)panel.append(empty('双手空空。'));
  if(obs.community){panel.append(node('h3','社区共同目标','panel-title'),node('p',obs.community.goal));for(const landmark of obs.community.landmarks)panel.append(node('p',`${landmark.label}：${Math.round(landmark.x)}, ${Math.round(landmark.y)}, ${Math.round(landmark.z)}（实验提供）`))}
  panel.append(node('h3','可见的同类和生命','panel-title'));
  for(const entity of obs.visible_life_and_objects)panel.append(node('div',`${entity.peer||entity.appearance} · ${entity.distance??Math.round(Math.hypot(entity.dx,entity.dy,entity.dz))} 格 · 相对位置 ${entity.dx}, ${entity.dy}, ${entity.dz}`));
  panel.append(node('h3','可见的表面','panel-title'));
  for(const surface of obs.visible_surfaces)panel.append(node('div',`${surface.displayName||surface.appearance} · ${surface.distance??Math.round(Math.hypot(surface.dx,surface.dy,surface.dz))} 格 · 相对位置 ${surface.dx}, ${surface.dy}, ${surface.dz} · ${surface.reachable?'够得到':'需要接近'}`));
  $('senses').replaceChildren(panel);
}
for(const tab of ['knowledge','relations','senses','plans'])$(`tab-${tab}`).addEventListener('click',()=>{
  for(const name of ['knowledge','relations','senses','plans']){$(name).hidden=name!==tab;$(`tab-${name}`).setAttribute('aria-selected',String(name===tab))}
});
$('memory-filter').addEventListener('change',event=>{filter=event.target.value;render()});
for(const command of ['start','pause','resume','disconnect'])$(command).addEventListener('click',async()=>{
  const button=$(command);button.disabled=true;
  try{const response=await fetch('/api/control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({command})});const result=await response.json();if(!response.ok)throw new Error(result.error);data=result;notice(command==='start'?'居民正在进入世界，模型调用开始计入本次用量。':command==='pause'?'决策已暂停，身体仍留在运行中的 Minecraft 世界里。':command==='disconnect'?'居民已请求离线，个人记录保留。':'居民继续自行决策。');render()}catch(error){notice(error.message,true)}finally{button.disabled=false}
});
async function refresh(){try{const response=await fetch('/api/world');if(!response.ok)throw new Error('读取观察窗口失败');data=await response.json();render()}catch{$('connection').textContent='观察室连接中断';notice('无法连接本地 InTheWorld，请检查启动窗口是否仍在运行。',true)}}
$('social-filter').addEventListener('change',event=>{socialFilter=event.target.value;renderSociety()});
$('settings-toggle').addEventListener('click',async()=>{
  $('settings-panel').hidden=!$('settings-panel').hidden;
  if(!$('settings-panel').hidden)await loadSettings();
});
$('resident-count').addEventListener('change',()=>renderApiRows(Number($('resident-count').value),true));
$('settings-form').addEventListener('submit',saveSettings);
await refresh();setInterval(refresh,2500);

function renderPlans(state){
 const panel=$('plans');panel.replaceChildren(node('h3','当前持续意图','panel-title'));
 const cognition=state.cognition||{},intent=cognition.intention;
 if(intent){panel.append(node('h3',intent.goal),node('p',intent.why),node('p',`状态：${intent.status} · 完成状态是居民自评，需要结合实际结果判断。`));for(const step of intent.steps||[])panel.append(node('p','· '+step))}else panel.append(empty('还没有形成持续意图。'));
 if(state.motorSkill)panel.append(node('p',`采集技能：${state.motorSkill.phase}`));
 panel.append(node('h3','最近行动反馈','panel-title'));
 for(const outcome of (cognition.outcomes||[]).slice(-4).reverse()){
  const entry=node('article',undefined,'knowledge-entry');entry.append(node('h3',(actionNames[outcome.action?.type]||outcome.action?.type)+' · '+outcome.status),node('p','预期：'+(outcome.expected||'未说明')),node('p',`实际移动 ${outcome.observed?.moved||0} 格；饥饿变化 ${outcome.observed?.hungerChange||0}；重复失败 ${outcome.repeatedFailures||0} 次`));
  if(outcome.error)entry.append(node('p',outcome.error));panel.append(entry);
 }
 panel.append(node('h3','自己的共同活动记录','panel-title'));
 for(const activity of Object.values(state.activities||{})){panel.append(node('h3',activity.goal),node('p',`自己的状态：${activity.status}；目前亲自获知的参与者：${activity.members.join('、')}`))}
 panel.append(node('h3','日常反思','panel-title'));
 for(const review of (cognition.reviews||[]).slice(-3).reverse())panel.append(node('p',review.text+'（个人推测，有事件依据）'));
 panel.append(node('h3','个人计划记录','panel-title'));
 const projects=state.projects||[];
 if(!projects.length)panel.append(empty('还没有自己写下的持久计划。'));
 for(const project of projects){const entry=node('article',undefined,'knowledge-entry');entry.append(node('h3',({active:'进行中',completed:'自己判断已完成',abandoned:'已放弃'})[project.status]||project.status),node('p',project.text));panel.append(entry)}
 panel.append(node('h3','个人地点记忆','panel-title'));
 const places=Object.values(state.places||{});
 if(!places.length)panel.append(empty('还没有命名的地点；不会从其他居民处直接继承地图。'));
 for(const place of places){const entry=node('article',undefined,'knowledge-entry');entry.append(node('h3',place.label),node('p','来源：亲自到访；返回需要自己的已走路线。'));panel.append(entry)}
 panel.append(node('p',`已保存 ${(state.trail||[]).length} 个个人路径点。`,'settings-help'));
}
const eventNames={connection:'连接变化',activity_proposed:'提议共同活动',activity_response:'当面回应活动',god_broadcast:'上帝广播送达',recipe_unlocked:'世界解锁配方',world_recipe_applied:'世界提示方法的实际应用',speech:'话语',offer_created:'提出交换',counter_offer:'还价',exchange_accepted:'接受交换',delivery_confirmed:'确认实物交付',delivery_uncertain:'交付未确认',knowledge_transferred:'传授方法',exchange_completed:'双方交付完成',offer_rejected:'拒绝交换',fulfillment_uncertain:'履约未确认',knowledge_applied:'传授方法的实际应用',known_method_used:'已知方法使用',food_observation:'食用后观察',tool_observation:'工具使用观察',process_observed:'加工过程',promise_made:'自愿承诺',promise_assessed:'个人履约判断',action_outcome:'执行结果',discovery:'独立发现',death:'死亡'};
function worldItem(type){for(const resident of data?.residents||[])if(resident.state.objects[type])return objectName(resident.state,type);return '物件 #'+type}
function renderSociety(){
 if(!data?.society)return;
 const totals=data.society.totals||{};
 $('society-metrics').replaceChildren(...[['共同活动（至少2人加入）',(data.society.activities||[]).filter(a=>a.members.length>=2).length],['确认实物交付',totals.deliveries||0],['双方完成交换',totals.exchanges||0],['方法传授',totals.knowledgeTransfers||0],['传授后实际验证',totals.knowledgeApplications||0],['结果待确认',totals.uncertain||0]].map(([label,value])=>{const block=node('div');block.append(node('strong',String(value)),node('span',label));return block}));
 const allowed=event=>socialFilter==='all'||(socialFilter==='social'&&['offer_created','counter_offer','exchange_accepted','delivery_confirmed','delivery_uncertain','knowledge_transferred','exchange_completed','offer_rejected','fulfillment_uncertain'].includes(event.type))||(socialFilter==='application'&&['world_recipe_applied','knowledge_applied','known_method_used','food_observation','tool_observation','process_observed'].includes(event.type))||(socialFilter==='promises'&&['activity_proposed','activity_response','promise_made','promise_assessed'].includes(event.type));
 const entries=data.society.events.filter(allowed).slice(-80).reverse();
 const scroll=$('social-events').scrollTop;
 const opened=new Set([...$('social-events').children].filter(row=>row.querySelector('details')?.open).map(row=>row.dataset.id));
 $('social-events').replaceChildren(...(entries.length?entries.map(event=>{
  const entry=node('article',undefined,'social-event');entry.dataset.id=event.id;entry.append(node('time',time(event.time)),node('span',eventNames[event.type]||event.type,'event-kind'));
  let description=event.participants.join('、');
  if(event.type==='delivery_confirmed')description=`${event.from} → ${event.to}：${worldItem(event.itemType)} × ${event.count}。已关联掉落实体、拾取及库存变化。`;
  if(event.type==='knowledge_transferred')description=`${event.from} → ${event.to}：${worldItem(event.recipe.result.id)}的方法。接收者尚未亲自验证。`;
  if(event.type==='knowledge_applied'){const teachers=[...new Set((event.sourceEvents||[]).map(id=>data.society.events.find(e=>e.id===id)?.from).filter(Boolean))];description=`${event.by} 亲自应用了${teachers.length?teachers.join('、')+'传授的':'此前收到的'}方法，实际获得 ${worldItem(event.resultType)} × ${event.count}；已关联传授事件。`;}
  if(event.type==='god_broadcast')description=`${event.by} → ${event.recipient}：${event.text}`;
  if(event.type==='recipe_unlocked')description=`${event.by} 收到自己的世界配方提示（${event.displayType}），尚未验证。`;
  if(event.type==='world_recipe_applied')description=`${event.by} 根据世界配方书实际制作了 ${worldItem(event.resultType)} × ${event.count}。`;
  if(event.type==='food_observation')description=`${event.by} 食用 ${worldItem(event.itemType)} 后，饥饿值变化 ${event.hungerChange}。${event.sourceEvent?'已关联此前收到物品的记录；堆叠物品来源按先入顺序估计。':'没有关联到他人的交付。'}`;
  if(event.type==='tool_observation')description=`${event.by} 的一次破坏耗时 ${event.elapsedMs} 毫秒；需多次比较才可判断效率。`;
  if(event.type==='offer_created')description=`${event.from} 向 ${event.to} 提出交换：想要 ${worldItem(event.wantType)} × ${event.count}，声称提供 ${worldItem(event.productType)}${event.kind==='knowledge'?'的方法':''}。${event.description||''}`;
  if(event.type==='offer_rejected')description=`${event.by} 拒绝了交换：${event.reason}${event.paymentEvent?'；此前已有确认付款，尚未补偿。':''}`;
  if(event.type==='promise_made')description=`${event.promise.from} 向 ${event.promise.to} 承诺：${event.promise.text}`;
  if(event.type==='promise_assessed')description=`${event.by} 自己判断承诺为 ${event.outcome}：${event.note}`;
  if(event.type==='activity_proposed')description=`${event.by} 提议：${event.goal}。邀请不等于已加入。`;
  if(event.type==='activity_response')description=`${event.by} 对共同活动 ${event.goal} 回应 ${event.response}；仅现场同类获知。`;
  if(event.type==='action_outcome')description=`${event.by}：${actionNames[event.action]||event.action} · ${event.status} · ${event.durationMs}毫秒`;
  entry.append(node('p',description));const details=node('details');details.open=opened.has(event.id);details.append(node('summary','查看关联证据'),node('pre',JSON.stringify(event,null,2)));entry.append(details);return entry;
 }):[empty('尚未发生这类交互。不发生交易也会如实保留，不人为安排交换。')]));
 $('social-events').scrollTop=scroll;
}
async function loadSettings(){
 try{const response=await fetch('/api/settings');if(!response.ok)throw new Error('无法读取配置');settings=await response.json();$('cognition-enabled').checked=settings.cognitionEnabled!==false;$('vision-radius').value=settings.perceptionRadius??48;$('exploration-enabled').checked=!!settings.explorationEnabled;$('resident-count').value=settings.residentCount;$('per-resident-limit').value=settings.maxCallsPerResident;$('exchange-policy').value=settings.exchangePolicy;renderApiRows(settings.residentCount)}catch(error){$('settings-status').textContent=error.message}
}
function input(label,value,type='text',field){const wrapper=node('label',label);const element=node('input');element.type=type;element.value=value||'';element.dataset.field=field;wrapper.append(element);return wrapper}
function renderApiRows(count,preserve=false){
 if(!settings||!Number.isInteger(count)||count<1||count>1000)return;
 const saved=new Map(settings.residents.map(api=>[api.id,api]));
 const entered=new Map();
 if(preserve)for(const row of $('api-rows').children)entered.set(row.dataset.id,readApiRow(row));
 const first=settings.residents[0];
 $('api-rows').replaceChildren(...Array.from({length:count},(_,i)=>{
  const id=settings.residents[i]?.id||`ITW${String(i+1).padStart(2,'0')}`,api=entered.get(id)||saved.get(id)||{id,apiUrl:first?.apiUrl||'https://api.deepseek.com/chat/completions',model:first?.model||'deepseek-flash',inheritKey:true};
  const row=node('div',undefined,'api-row');row.dataset.id=id;
  const identity=node('div',id,'api-id');identity.append(node('span',saved.get(id)?.dedicated?'独立密钥已配置':saved.get(id)?.configured?'使用公共密钥':'尚未配置','api-status'));row.append(identity);
  row.append(input('模型',api.model,'text','model'),input('API完整请求地址',api.apiUrl,'url','apiUrl'));
  const key=input('该居民的独立 API Key',api.apiKey||'','password','apiKey');key.querySelector('input').autocomplete='new-password';key.querySelector('input').placeholder='留空保留已有密钥';row.append(key);
  const fallback=node('label',undefined,'inherit-label'),checkbox=node('input');checkbox.type='checkbox';checkbox.checked=!!api.inheritKey;checkbox.dataset.field='inheritKey';fallback.append(checkbox,document.createTextNode('没有独立密钥时，使用原有 DeepSeek 公共密钥'));row.append(fallback);
  return row;
 }));
}
function readApiRow(row){return {id:row.dataset.id,model:row.querySelector('[data-field=model]').value.trim(),apiUrl:row.querySelector('[data-field=apiUrl]').value.trim(),apiKey:row.querySelector('[data-field=apiKey]').value.trim(),inheritKey:row.querySelector('[data-field=inheritKey]').checked}}
async function saveSettings(event){
 event.preventDefault();const button=$('save-settings');button.disabled=true;$('settings-status').textContent='正在保存本地配置…';
 try{
  const patch={cognitionEnabled:$('cognition-enabled').checked,perceptionRadius:Number($('vision-radius').value),explorationEnabled:$('exploration-enabled').checked,residentCount:Number($('resident-count').value),maxCallsPerResident:Number($('per-resident-limit').value),exchangePolicy:$('exchange-policy').value,residents:[...$('api-rows').children].map(readApiRow)};
  const response=await fetch('/api/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(patch)});const result=await response.json();if(!response.ok)throw new Error(result.error);
  for(const input of $('api-rows').querySelectorAll('input[type=password]'))input.value='';
  settings=result;renderApiRows(result.residentCount);$('settings-status').textContent=`已保存 ${result.residentCount} 位居民的配置；独立API将并行运行。`;
  await refresh();
 }catch(error){$('settings-status').textContent=error.message}finally{button.disabled=false}
}

